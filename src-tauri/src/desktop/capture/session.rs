//! 截图会话的阶段与令牌规则（#327）。
//!
//! 转换方法是纯的：只改 `&mut Session`，不碰 `AppHandle` 和窗口，用返回值告诉调用方该做什么。
//! 状态锁只在这里取：[`transition_in`] / [`read_in`] 返回时锁已放开，调用方再操作窗口。

use std::sync::{Arc, Mutex};

use kinshoko_core::desktop::{CaptureSelection, CaptureSurface, Region, ScreenRect, Screenshot};
use kinshoko_core::session::Grant;
use tauri::AppHandle;

use super::super::state;
use super::ReferenceSurface;
use crate::sync::lock;

/// 读数和收尾共用同一帧。来源只拆一次，遮挡区域与钉图直接移入连续切片，窗口身份按相同顺序保留。
pub(super) struct Frame {
    pub(super) screen: Screenshot,
    pub(super) origin: (i32, i32),
    references: Vec<CaptureSurface>,
    windows: Vec<(String, Option<isize>)>,
}

impl Frame {
    pub(super) fn new(
        screen: Screenshot,
        origin: (i32, i32),
        sources: Vec<ReferenceSurface>,
    ) -> Self {
        let (references, windows) = sources
            .into_iter()
            .map(|s| (s.selection, (s.window, s.hwnd)))
            .unzip();
        Self {
            screen,
            origin,
            references,
            windows,
        }
    }

    pub(super) fn selection(&self, region: Region) -> CaptureSelection<'_> {
        CaptureSelection {
            screen: &self.screen,
            origin: self.origin,
            region,
            references: &self.references,
        }
    }

    /// 与核心的判定一致：只有唯一命中才是参考图，其余按屏幕像素处理。
    pub(super) fn source(
        &self,
        rect: ScreenRect,
    ) -> Option<(&CaptureSurface, &str, Option<isize>)> {
        let mut candidates = self
            .references
            .iter()
            .zip(&self.windows)
            .filter(|(surface, _)| surface.reference_region(rect).is_some());
        let (surface, (window, hwnd)) = candidates.next()?;
        candidates
            .next()
            .is_none()
            .then_some((surface, window, *hwnd))
    }
}

/// 冻结屏幕与截取时的来源，等画师框选或确认后交给收尾。
pub(in crate::desktop) struct Pending {
    pub(super) frame: Arc<Frame>,
    /// 抓屏线程预先编好的冻结屏幕（BMP，见 `Screenshot::to_bmp`）。页面来取时直接交出（`take`），
    /// 字节随协议响应发出后释放；会话结束、取消、作废或确认时随 `Pending` 一起丢掉，不留给下一次。
    pub(super) frozen: Mutex<Option<Vec<u8>>>,
    /// 冻结屏幕的一次性标记，防止页面拿到上一次的图。
    pub(super) token: String,
    pub(super) grant: Grant,
    pub(super) display: super::overlay::Display,
}

/// 一次截图的阶段。同一时间只有一次。只有当前令牌能推进或结束会话：
/// 旧会话迟到的抓屏结果、ready、取消、收尾结束，都不影响新会话。
pub enum Session {
    Idle,
    /// 正在抓屏、摆窗口。
    Preparing {
        token: String,
    },
    /// 冻结屏幕已就绪，等画师框选。F1 只把框选窗口叫到前面。
    Selecting(Pending),
    /// 已确认，在后台解码、提交、钉住或复制；框选窗口留到结果可用才隐藏（#127）。
    /// 不能取消，F1 也不开新工作。
    Finishing {
        token: String,
    },
    // None waits for destruction during settings restore instead of a reusable hide.
    Hiding {
        owner: Option<Hide>,
        next: Option<String>,
    },
}

#[derive(Clone, PartialEq, Eq)]
pub struct Hide {
    token: String,
    instance: uuid::Uuid,
}

/// F1 的去向。
#[derive(Debug, PartialEq, Eq)]
pub(super) enum StartEffect {
    /// 空闲：已占下会话（`Preparing`），去抓屏。
    Grab,
    /// 正在框选：把框选窗口叫到前面。
    Focus(String),
    /// 正在准备或收尾：什么也不做。
    Nothing,
}

/// 会话已不是这个令牌的，或授权已失效。
#[derive(Debug)]
pub(super) struct Expired;

/// 页面来取冻结屏幕时交出的东西。
pub(super) enum FrozenImage {
    /// 预先编好的字节，交出后会话里不再留一份。
    Prepared(Vec<u8>),
    /// 已经交过（页面重新载入）或预编失败：调用方在锁外从截图重编。
    Encode(Arc<Frame>),
}

impl Session {
    pub(in crate::desktop) fn guide_allowed(&self) -> bool {
        matches!(self, Self::Idle)
    }

    /// F1 或主窗口的“截图”按钮：空闲时占下会话。
    pub(super) fn start(&mut self, token: &str) -> StartEffect {
        match self {
            Session::Idle => {
                *self = Session::Preparing {
                    token: token.to_owned(),
                };
                StartEffect::Grab
            }
            Session::Hiding { next, .. } => {
                next.get_or_insert_with(|| token.to_owned());
                StartEffect::Nothing
            }
            Session::Selecting(p) => StartEffect::Focus(p.token.clone()),
            Session::Preparing { .. } | Session::Finishing { .. } => StartEffect::Nothing,
        }
    }

    pub(super) fn preparing(&self, token: &str) -> bool {
        matches!(self, Self::Preparing { token: owner } if owner == token)
    }

    /// Publish only after the owner has positioned the shared window.
    /// 否则 `Expired`，状态不变；调用方照旧走失败路径（`end`）。
    pub(super) fn frozen(&mut self, pending: Pending, grant_current: bool) -> Result<(), Expired> {
        if self.preparing(&pending.token) && grant_current {
            *self = Session::Selecting(pending);
            Ok(())
        } else {
            Err(Expired)
        }
    }

    /// 页面画好冻结屏幕：`Selecting` 且令牌相同 → `true`，调用方显示并聚焦窗口。
    pub(super) fn page_ready(&self, token: &str) -> bool {
        self.selecting(Some(token)).is_some()
    }

    /// 画师确认：`Selecting{token}` → `Finishing{token}` 并交出 `Pending`；其余 → `None`，状态不变。
    pub(super) fn confirm(&mut self, token: &str) -> Option<Pending> {
        if !self.page_ready(token) {
            return None;
        }
        let finishing = Session::Finishing {
            token: token.to_owned(),
        };
        match std::mem::replace(self, finishing) {
            Session::Selecting(mut pending) => {
                // 页面早已显示冻结屏幕；收尾只裁像素，不带着这份编码过的整屏。
                *pending.frozen.get_mut().unwrap_or_else(|e| e.into_inner()) = None;
                Some(pending)
            }
            _ => unreachable!("checked to be selecting with this token"),
        }
    }

    /// 画师取消：`Preparing` / `Selecting` 且令牌相同 → `Idle`，返回 `true`（调用方隐藏窗口）。
    /// `Finishing` 不接受。
    pub(super) fn cancel(&mut self, token: &str) -> bool {
        let owns = match self {
            Session::Preparing { token: t } => t == token,
            Session::Selecting(p) => p.token == token,
            Session::Idle | Session::Finishing { .. } | Session::Hiding { .. } => false,
        };
        if owns {
            *self = Session::Idle;
        }
        owns
    }

    /// 这次会话结束（抓屏失败、摆窗口失败、收尾的结果可用、出错或 panic）：
    /// 任何阶段令牌相同 → `Idle`，返回 `true`（调用方隐藏窗口）。
    pub(super) fn end(&mut self, token: &str) -> bool {
        if self.token() != Some(token) {
            return false;
        }
        *self = Session::Idle;
        true
    }

    // Run cancel/end and reserve the window under one session lock. No caller can
    // observe the intermediate Idle, even if the UI thread is stalled.
    pub(super) fn begin_hide(
        &mut self,
        instance: Option<uuid::Uuid>,
        close: impl FnOnce(&mut Self) -> bool,
    ) -> Option<Hide> {
        let token = self.token()?.to_owned();
        if !close(self) {
            return None;
        }
        let owner = Hide {
            token,
            instance: instance?,
        };
        *self = Self::Hiding {
            owner: Some(owner.clone()),
            next: None,
        };
        Some(owner)
    }

    pub(super) fn revoke(&mut self, instance: Option<uuid::Uuid>) -> Option<Hide> {
        if let Self::Hiding { next, .. } = self {
            *next = None;
            return None;
        }
        self.begin_hide(instance, |s| {
            s.reset();
            true
        })
    }

    fn destroying(&mut self, instance: Option<uuid::Uuid>) {
        *self = if instance.is_some() {
            Self::Hiding {
                owner: None,
                next: None,
            }
        } else {
            Self::Idle
        };
    }

    pub(super) fn owns_hide(&self, hide: &Hide, instance: Option<uuid::Uuid>) -> bool {
        instance == Some(hide.instance)
            && matches!(self, Self::Hiding { owner: Some(owner), .. } if owner == hide)
    }

    pub(super) fn hidden(&mut self, hide: &Hide) -> Option<String> {
        if !self.owns_hide(hide, Some(hide.instance)) {
            return None;
        }
        self.release_window()
    }

    pub(super) fn release_window(&mut self) -> Option<String> {
        let Self::Hiding { next, .. } = self else {
            self.window_destroyed();
            return None;
        };
        let next = next.take();
        self.reset();
        if let Some(token) = &next {
            self.start(token);
        }
        next
    }

    /// 安全模式整体刷新：任何阶段 → `Idle`（调用方销毁窗口）。
    pub(super) fn reset(&mut self) {
        *self = Session::Idle;
    }

    pub(super) fn window_destroyed(&mut self) {
        if matches!(self, Self::Selecting(_)) {
            self.reset();
        }
    }

    /// 读冻结屏幕：只在 `Selecting` 时给出；`token` 为 `None` 时不比令牌。
    pub(super) fn selecting(&self, token: Option<&str>) -> Option<&Pending> {
        match self {
            Session::Selecting(p) if token.is_none_or(|t| p.token == t) => Some(p),
            _ => None,
        }
    }

    /// 只在锁内核对令牌、取得共享帧。读数的命中与遮挡判断在锁外做。
    pub(super) fn frame(&self, token: &str) -> Option<Arc<Frame>> {
        Some(Arc::clone(&self.selecting(Some(token))?.frame))
    }

    /// 协议来取冻结屏幕：只在 `Selecting` 且令牌相同时给出。预先编好的字节只交出一次。
    pub(super) fn take_frozen(&self, token: &str) -> Option<FrozenImage> {
        let pending = self.selecting(Some(token))?;
        Some(match lock(&pending.frozen).take() {
            Some(bytes) => FrozenImage::Prepared(bytes),
            None => FrozenImage::Encode(Arc::clone(&pending.frame)),
        })
    }

    fn token(&self) -> Option<&str> {
        match self {
            Session::Idle | Session::Hiding { .. } => None,
            Session::Preparing { token } | Session::Finishing { token } => Some(token),
            Session::Selecting(p) => Some(&p.token),
        }
    }
}

/// 在会话锁内做一次转换并返回结果；返回时锁已放开，调用方再操作窗口。
/// 闭包里只调用 `Session` 的方法和授权复核，不调用窗口 API。
pub(super) fn transition_in<T>(capture: &Mutex<Session>, f: impl FnOnce(&mut Session) -> T) -> T {
    f(&mut lock(capture))
}

/// 在会话锁内只读一次；返回时锁已放开。
pub(super) fn read_in<T>(capture: &Mutex<Session>, f: impl FnOnce(&Session) -> T) -> T {
    f(&lock(capture))
}

/// `transition_in(&state(app).capture, f)`。
pub(super) fn transition<T>(app: &AppHandle, f: impl FnOnce(&mut Session) -> T) -> T {
    let (result, restore) = transition_in(&state(app).capture, |session| {
        let busy = !session.guide_allowed();
        let result = f(session);
        (result, busy && session.guide_allowed())
    });
    if restore {
        #[cfg(windows)]
        crate::shell::guide::restore(app);
    }
    result
}

/// 只读（冻结屏幕的缓存除外，它有自己的锁）。`frozen_image`、`frozen_screen`、`capture_readout` 用。
pub(super) fn read<R: tauri::Runtime, T>(app: &AppHandle<R>, f: impl FnOnce(&Session) -> T) -> T {
    read_in(&state(app).capture, f)
}

/// 给 `events.rs` 用：任何阶段都作废，调用方随后销毁窗口。
pub(crate) fn reset(app: &AppHandle) {
    transition(app, |s| s.destroying(state(app).capture_overlay.instance()));
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod hide_tests {
    use super::*;

    #[test]
    fn cancel_queues_one_repress_until_the_matching_hide_completes() {
        let mut s = Session::Idle;
        let instance = uuid::Uuid::new_v4();
        assert_eq!(s.start("old"), StartEffect::Grab);
        let old = s.begin_hide(Some(instance), |s| s.cancel("old")).unwrap();
        assert!(!s.page_ready("old"));
        assert!(!s.cancel("old"));
        assert!(!s.end("old"));
        assert_eq!(s.start("new"), StartEffect::Nothing);
        assert_eq!(s.start("repeat"), StartEffect::Nothing);
        assert!(!s.owns_hide(&old, Some(uuid::Uuid::new_v4())));
        assert!(s.owns_hide(&old, Some(instance)));
        assert_eq!(s.hidden(&old).as_deref(), Some("new"));
        assert!(s.preparing("new"));
        let new = s.begin_hide(Some(instance), |s| s.end("new")).unwrap();
        assert!(!s.owns_hide(&old, Some(instance)));
        assert!(s.hidden(&old).is_none());
        assert!(s.owns_hide(&new, Some(instance)));
        assert!(s.hidden(&new).is_none());
        assert_eq!(s.start("third"), StartEffect::Grab);
    }

    #[test]
    fn safe_mode_drops_queued_grabs_but_keeps_the_hide_barrier() {
        let mut s = Session::Finishing {
            token: "old".into(),
        };
        let instance = Some(uuid::Uuid::new_v4());
        let hide = s.begin_hide(instance, |s| s.end("old")).unwrap();
        assert_eq!(s.start("revoked"), StartEffect::Nothing);
        assert!(s.revoke(instance).is_none());
        assert!(s.owns_hide(&hide, instance));
        assert_eq!(s.start("fresh"), StartEffect::Nothing);
        assert_eq!(s.hidden(&hide).as_deref(), Some("fresh"));
        let hide = s.revoke(instance).unwrap();
        s.destroying(instance);
        assert!(!s.owns_hide(&hide, instance));
        assert_eq!(s.start("after-reset"), StartEffect::Nothing);
        assert!(s.hidden(&hide).is_none());
        assert_eq!(s.release_window().as_deref(), Some("after-reset"));
        assert!(s.preparing("after-reset"));
    }
}
