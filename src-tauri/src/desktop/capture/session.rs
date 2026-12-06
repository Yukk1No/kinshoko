//! 截图会话的阶段与令牌规则（#327）。
//!
//! 转换方法是纯的：只改 `&mut Session`，不碰 `AppHandle` 和窗口，用返回值告诉调用方该做什么。
//! 状态锁只在这里取：[`transition_in`] / [`read_in`] 返回时锁已放开，调用方再操作窗口。

use std::sync::{Arc, Mutex};

use kinshoko_core::desktop::Screenshot;
use kinshoko_core::session::Grant;
use tauri::AppHandle;

use super::super::state;
use super::ReferenceSurface;
use crate::sync::lock;

/// 冻结屏幕与截取时的来源，等画师框选或确认后交给收尾。
pub(in crate::desktop) struct Pending {
    pub(super) screen: Arc<Screenshot>,
    /// 抓屏线程预先编好的冻结屏幕（BMP，见 `Screenshot::to_bmp`）。页面来取时直接交出（`take`），
    /// 字节随协议响应发出后释放；会话结束、取消、作废或确认时随 `Pending` 一起丢掉，不留给下一次。
    pub(super) frozen: Mutex<Option<Vec<u8>>>,
    /// 显示器左上角，物理像素。
    pub(super) origin: (i32, i32),
    /// 冻结屏幕的一次性标记，防止页面拿到上一次的图。
    pub(super) token: String,
    pub(super) references: Vec<ReferenceSurface>,
    pub(super) grant: Grant,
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
}

/// F1 的去向。
#[derive(Debug, PartialEq, Eq)]
pub(super) enum StartEffect {
    /// 空闲：已占下会话（`Preparing`），去抓屏。
    Grab,
    /// 正在框选：把框选窗口叫到前面。
    Focus,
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
    Encode(Arc<Screenshot>),
}

impl Session {
    /// F1 或主窗口的“截图”按钮：空闲时占下会话。
    pub(super) fn start(&mut self, token: &str) -> StartEffect {
        match self {
            Session::Idle => {
                *self = Session::Preparing {
                    token: token.to_owned(),
                };
                StartEffect::Grab
            }
            Session::Selecting(_) => StartEffect::Focus,
            Session::Preparing { .. } | Session::Finishing { .. } => StartEffect::Nothing,
        }
    }

    /// 抓屏完成：仍是 `Preparing{token}` 且 `grant_current` 时转 `Selecting`，调用方随后摆窗口、通知页面。
    /// 否则 `Expired`，状态不变；调用方照旧走失败路径（`end`）。
    pub(super) fn frozen(&mut self, pending: Pending, grant_current: bool) -> Result<(), Expired> {
        match self {
            Session::Preparing { token } if *token == pending.token && grant_current => {
                *self = Session::Selecting(pending);
                Ok(())
            }
            _ => Err(Expired),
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
            Session::Idle | Session::Finishing { .. } => false,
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

    /// 安全模式整体刷新：任何阶段 → `Idle`（调用方销毁窗口）。
    pub(super) fn reset(&mut self) {
        *self = Session::Idle;
    }

    /// 读冻结屏幕：只在 `Selecting` 时给出；`token` 为 `None` 时不比令牌。
    pub(super) fn selecting(&self, token: Option<&str>) -> Option<&Pending> {
        match self {
            Session::Selecting(p) if token.is_none_or(|t| p.token == t) => Some(p),
            _ => None,
        }
    }

    /// 协议来取冻结屏幕：只在 `Selecting` 且令牌相同时给出。预先编好的字节只交出一次。
    pub(super) fn take_frozen(&self, token: &str) -> Option<FrozenImage> {
        let pending = self.selecting(Some(token))?;
        Some(match lock(&pending.frozen).take() {
            Some(bytes) => FrozenImage::Prepared(bytes),
            None => FrozenImage::Encode(pending.screen.clone()),
        })
    }

    fn token(&self) -> Option<&str> {
        match self {
            Session::Idle => None,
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
    transition_in(&state(app).capture, f)
}

/// 只读（冻结屏幕的缓存除外，它有自己的锁）。`frozen_image`、`frozen_screen`、`capture_readout` 用。
pub(super) fn read<T>(app: &AppHandle, f: impl FnOnce(&Session) -> T) -> T {
    read_in(&state(app).capture, f)
}

/// 给 `events.rs` 用：任何阶段都作废，调用方随后销毁窗口。
pub(crate) fn reset(app: &AppHandle) {
    transition(app, Session::reset);
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use kinshoko_core::WorkspaceSession;
    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::desktop::Screenshot;
    use kinshoko_core::library::{SafeMode, TagTranslations};
    use kinshoko_core::search::CatalogSearch;

    use super::*;

    struct Fixture {
        _dir: tempfile::TempDir,
        workspace: WorkspaceSession,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let app = dir.path().join("app");
            let search = CatalogSearch::new(
                app.clone(),
                TagTranslations::default(),
                BuiltinApproxTable::bundled(),
            );
            let workspace = WorkspaceSession::new(app, SafeMode::from(false), search);
            Self {
                _dir: dir,
                workspace,
            }
        }

        fn pending(&self, token: &str) -> Pending {
            Pending {
                screen: Arc::new(Screenshot {
                    image: image::RgbaImage::new(1, 1),
                    icc: None,
                }),
                frozen: Mutex::new(Some(vec![7; 4])),
                origin: (0, 0),
                token: token.to_owned(),
                references: Vec::new(),
                grant: self.workspace.grant(),
            }
        }

        fn selecting(&self, token: &str) -> Session {
            Session::Selecting(self.pending(token))
        }
    }

    fn preparing(token: &str) -> Session {
        Session::Preparing {
            token: token.to_owned(),
        }
    }

    fn finishing(token: &str) -> Session {
        Session::Finishing {
            token: token.to_owned(),
        }
    }

    fn is_preparing(session: &Session, token: &str) -> bool {
        matches!(session, Session::Preparing { token: t } if t == token)
    }

    fn is_selecting(session: &Session, token: &str) -> bool {
        matches!(session, Session::Selecting(p) if p.token == token)
    }

    fn is_finishing(session: &Session, token: &str) -> bool {
        matches!(session, Session::Finishing { token: t } if t == token)
    }

    // ---- F1（原 `claim` 的三个用例） ----

    /// F1 while selecting only brings the overlay forward, and does so with the state lock released (#925).
    #[test]
    fn f1_while_selecting_focuses_the_overlay_outside_the_lock() {
        let fx = Fixture::new();
        let capture = Mutex::new(fx.selecting("current"));
        let effect = transition_in(&capture, |s| s.start("next"));
        assert_eq!(
            effect,
            StartEffect::Focus,
            "an open selection must not start a second grab"
        );
        assert!(
            capture.try_lock().is_ok(),
            "window APIs must not run while the capture lock is held"
        );
        assert!(read_in(&capture, |s| is_selecting(s, "current")));
    }

    #[test]
    fn f1_when_idle_claims_the_session_without_touching_windows() {
        let capture = Mutex::new(Session::Idle);
        let effect = transition_in(&capture, |s| s.start("next"));
        assert_eq!(effect, StartEffect::Grab);
        assert!(capture.try_lock().is_ok());
        assert!(read_in(&capture, |s| is_preparing(s, "next")));
    }

    #[test]
    fn f1_while_preparing_or_finishing_does_nothing() {
        for (session, check) in [
            (
                preparing("current"),
                is_preparing as fn(&Session, &str) -> bool,
            ),
            (finishing("current"), is_finishing),
        ] {
            let capture = Mutex::new(session);
            let effect = transition_in(&capture, |s| s.start("next"));
            assert_eq!(effect, StartEffect::Nothing);
            assert!(read_in(&capture, |s| check(s, "current")));
        }
    }

    // ---- 抓屏完成 ----

    #[test]
    fn frozen_moves_the_current_preparation_to_selecting() {
        let fx = Fixture::new();
        let mut session = Session::Idle;
        assert_eq!(session.start("a"), StartEffect::Grab);
        session.frozen(fx.pending("a"), true).unwrap();
        assert!(is_selecting(&session, "a"));
    }

    #[test]
    fn frozen_with_a_stale_grant_expires_and_end_clears_the_session() {
        let fx = Fixture::new();
        let mut session = preparing("a");
        assert!(session.frozen(fx.pending("a"), false).is_err());
        assert!(
            is_preparing(&session, "a"),
            "frozen leaves the state alone; the caller ends the session"
        );
        assert!(session.end("a"));
        assert!(matches!(session, Session::Idle));
    }

    #[test]
    fn frozen_expires_outside_its_own_preparation() {
        let fx = Fixture::new();
        for (mut session, check) in [
            (
                Session::Idle,
                (|s: &Session, _: &str| matches!(s, Session::Idle)) as fn(&Session, &str) -> bool,
            ),
            (preparing("new"), is_preparing),
            (fx.selecting("new"), is_selecting),
            (finishing("new"), is_finishing),
        ] {
            assert!(session.frozen(fx.pending("old"), true).is_err());
            assert!(check(&session, "new"));
        }
        // Even with the right token, a second frozen result cannot replace an open selection.
        let mut session = fx.selecting("a");
        assert!(session.frozen(fx.pending("a"), true).is_err());
        assert!(is_selecting(&session, "a"));
    }

    // ---- 迟到的旧令牌 ----

    /// A session cancelled (or reset) and then restarted ignores every late call from the old one.
    #[test]
    fn late_calls_from_an_old_session_leave_the_new_one_alone() {
        let fx = Fixture::new();
        for retire in [
            (|s: &mut Session| assert!(s.cancel("old"))) as fn(&mut Session),
            Session::reset,
        ] {
            let mut session = Session::Idle;
            assert_eq!(session.start("old"), StartEffect::Grab);
            retire(&mut session);
            assert!(matches!(session, Session::Idle));
            assert_eq!(session.start("new"), StartEffect::Grab);

            assert!(session.frozen(fx.pending("old"), true).is_err());
            assert!(is_preparing(&session, "new"));
            session.frozen(fx.pending("new"), true).unwrap();

            assert!(!session.page_ready("old"));
            assert!(session.confirm("old").is_none());
            assert!(!session.cancel("old"));
            assert!(!session.end("old"));
            assert!(is_selecting(&session, "new"));

            assert!(session.confirm("new").is_some());
            assert!(!session.end("old"));
            assert!(is_finishing(&session, "new"));
        }
    }

    #[test]
    fn page_ready_only_for_the_current_selection() {
        let fx = Fixture::new();
        assert!(fx.selecting("a").page_ready("a"));
        assert!(!fx.selecting("a").page_ready("b"));
        assert!(!preparing("a").page_ready("a"));
        assert!(!finishing("a").page_ready("a"));
        assert!(!Session::Idle.page_ready("a"));
    }

    #[test]
    fn selecting_hands_out_the_frozen_screen_only_while_selecting() {
        let fx = Fixture::new();
        let capture = Mutex::new(fx.selecting("a"));
        assert!(read_in(&capture, |s| s.selecting(None).is_some()));
        assert!(read_in(&capture, |s| s.selecting(Some("a")).is_some()));
        assert!(read_in(&capture, |s| s.selecting(Some("b")).is_none()));
        for session in [Session::Idle, preparing("a"), finishing("a")] {
            assert!(session.selecting(None).is_none());
            assert!(session.selecting(Some("a")).is_none());
        }
    }

    // ---- 冻结屏幕的缓存 ----

    #[test]
    fn take_frozen_hands_out_the_prepared_bytes_once_then_reencodes() {
        let fx = Fixture::new();
        let session = fx.selecting("a");
        match session.take_frozen("a") {
            Some(FrozenImage::Prepared(bytes)) => assert_eq!(bytes, vec![7; 4]),
            _ => panic!("the first request gets the prepared bytes"),
        }
        let Some(FrozenImage::Encode(screen)) = session.take_frozen("a") else {
            panic!("a reload re-encodes from the screenshot instead of keeping a copy");
        };
        let Session::Selecting(pending) = &session else {
            unreachable!()
        };
        assert!(Arc::ptr_eq(&screen, &pending.screen));
        assert!(lock(&pending.frozen).is_none(), "the cache is not refilled");
    }

    #[test]
    fn take_frozen_only_for_the_current_selection() {
        let fx = Fixture::new();
        let session = fx.selecting("a");
        assert!(session.take_frozen("b").is_none());
        let Session::Selecting(pending) = &session else {
            unreachable!()
        };
        assert!(
            lock(&pending.frozen).is_some(),
            "an old token must not drain the current cache"
        );
        for session in [Session::Idle, preparing("a"), finishing("a")] {
            assert!(session.take_frozen("a").is_none());
        }
    }

    #[test]
    fn confirm_does_not_carry_the_frozen_bytes_into_finishing() {
        let fx = Fixture::new();
        let mut session = fx.selecting("a");
        let pending = session.confirm("a").unwrap();
        assert!(lock(&pending.frozen).is_none());
    }

    /// Cancel, end and reset drop the whole `Pending`: the screenshot and its prepared bytes go with it.
    #[test]
    fn leaving_the_selection_releases_the_frozen_screen() {
        let fx = Fixture::new();
        for leave in [
            (|s: &mut Session| assert!(s.cancel("a"))) as fn(&mut Session),
            |s: &mut Session| assert!(s.end("a")),
            Session::reset,
        ] {
            let pending = fx.pending("a");
            let screen = Arc::downgrade(&pending.screen);
            let mut session = Session::Idle;
            assert_eq!(session.start("a"), StartEffect::Grab);
            session.frozen(pending, true).unwrap();
            leave(&mut session);
            assert!(matches!(session, Session::Idle));
            assert!(
                screen.upgrade().is_none(),
                "nothing keeps the frozen screen"
            );
        }
    }

    // ---- 确认与收尾 ----

    #[test]
    fn confirm_hands_over_the_pending_once_and_enters_finishing() {
        let fx = Fixture::new();
        let mut session = fx.selecting("a");
        let pending = session.confirm("a").expect("current selection confirms");
        assert_eq!(pending.token, "a");
        assert!(is_finishing(&session, "a"));
        assert!(
            session.confirm("a").is_none(),
            "a second confirm must not run the side effects again"
        );
        assert!(is_finishing(&session, "a"));
    }

    #[test]
    fn confirm_with_another_token_or_phase_changes_nothing() {
        let fx = Fixture::new();
        let mut session = fx.selecting("a");
        assert!(session.confirm("b").is_none());
        assert!(is_selecting(&session, "a"));

        let mut session = preparing("a");
        assert!(session.confirm("a").is_none());
        assert!(is_preparing(&session, "a"));

        let mut session = Session::Idle;
        assert!(session.confirm("a").is_none());
        assert!(matches!(session, Session::Idle));
    }

    #[test]
    fn finishing_cannot_be_cancelled_and_only_its_own_end_clears_it() {
        let mut session = finishing("a");
        assert!(!session.cancel("a"), "finishing cannot be cancelled");
        assert!(is_finishing(&session, "a"));
        assert!(!session.end("b"));
        assert!(is_finishing(&session, "a"));
        assert!(session.end("a"));
        assert!(matches!(session, Session::Idle));
        assert!(!session.end("a"), "ending twice does nothing");
    }

    // ---- 取消 ----

    #[test]
    fn cancel_ends_only_its_own_preparation_or_selection() {
        let fx = Fixture::new();
        for mut session in [preparing("a"), fx.selecting("a")] {
            assert!(!session.cancel("b"));
            assert!(session.token() == Some("a"));
            assert!(session.cancel("a"));
            assert!(matches!(session, Session::Idle));
        }
        assert!(!Session::Idle.cancel("a"));
    }

    // ---- 结束与重置 ----

    #[test]
    fn end_clears_any_phase_with_the_same_token() {
        let fx = Fixture::new();
        for mut session in [preparing("a"), fx.selecting("a"), finishing("a")] {
            assert!(!session.end("b"));
            assert!(session.token() == Some("a"));
            assert!(session.end("a"));
            assert!(matches!(session, Session::Idle));
        }
        assert!(!Session::Idle.end("a"));
    }

    #[test]
    fn reset_clears_every_phase() {
        let fx = Fixture::new();
        for session in [
            Session::Idle,
            preparing("a"),
            fx.selecting("a"),
            finishing("a"),
        ] {
            let capture = Mutex::new(session);
            transition_in(&capture, Session::reset);
            assert!(read_in(&capture, |s| matches!(s, Session::Idle)));
        }
    }
}
