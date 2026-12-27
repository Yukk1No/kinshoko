//! 应用壳推来的帧：钉图此刻的状态、内容要到哪与外观。菜单动作（翻转、旋转、原始大小、
//! 透明度、锁定）、贴边隐藏（收起、滑出、回到原位，点击穿透）、遮蔽与“增强钉图边缘”设置、
//! 参考组改引用，都由应用壳改好钉图状态再推一帧过来。
//!
//! 几何的规则：帧里的 `content` 是内容静止时要到的位置；`motion` 决定怎么过去（缩放、滑动带动画）。
//! 只刷新外观的帧（`geometry` 为假：遮蔽、设置、改引用）不碰几何：应用壳那边的保存（这边拖动、
//! 缩放、按键之后）可能还没落地，几何以这边为准。

use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::{RectF, SLIDE_MS, ZOOM_MS, source_size};
use kinshoko_core::desktop::{PinMotion, SavedPin, ScreenRect};
use pin_shell::PinShell;

use super::super::render::LoadReceipts;
use super::{Orchestra, Reveal, SETTLE_MS};

/// 应用壳推来的一帧。
#[derive(Debug, Clone, PartialEq)]
pub struct Frame {
    pub pin: SavedPin,
    /// 内容静止时要到的位置：一般是原位，贴边收起、滑出时是那里。
    pub content: ScreenRect,
    pub motion: PinMotion,
    /// 收起且没滑出：点击穿过它落到下面的程序。
    pub click_through: bool,
    /// 悬停滑出时仍归贴边隐藏管理，滑出位置可能正好是原位。
    pub peeking: bool,
    /// 应用壳改了几何（菜单的翻转旋转、原始大小，贴边隐藏）；为假时只刷新外观。
    pub geometry: bool,
    pub look: Look,
}

/// 钉图的外观（遮蔽、不能显示的原因、增强边缘、深色主题）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Look {
    pub version: u64,
    /// 原位遮蔽（安全模式）：只取 64 px 派生图，模糊并盖墨色。
    pub veiled: bool,
    /// 暂时不能显示的原因（#66）。
    pub unavailable: Option<String>,
    /// 增强钉图边缘（设置，#239）。
    pub edge_contrast: bool,
    /// 深色主题（跟随系统，与页面的 `prefers-color-scheme` 相同）。
    pub dark: bool,
}

impl Look {
    // Reserve before any state or library read, never at delivery time.
    pub fn next_version() -> u64 {
        use std::sync::atomic::{AtomicU64, Ordering};
        static NEXT: AtomicU64 = AtomicU64::new(1);
        NEXT.fetch_add(1, Ordering::Relaxed)
    }
}

impl Frame {
    /// 静止在原位、不穿透、按 `look` 显示的一帧（新钉的、恢复的钉图）。
    pub fn at_home(pin: SavedPin, look: Look) -> Frame {
        Frame {
            content: pin.rect(),
            pin,
            motion: PinMotion::Jump,
            click_through: false,
            peeking: false,
            geometry: true,
            look,
        }
    }
}

impl<S: PinShell, R: LoadReceipts> Orchestra<S, R> {
    /// 应用壳改了钉图（或它的外观）：照着帧显示。钉图不在时什么都不做。
    pub fn frame(&mut self, mut f: Frame, now: Instant) {
        let Some(id) = self.id_of(&f.pin.id) else {
            return;
        };
        let live = &self.pins[&id];
        let version = f.look.version;
        if version < live.look.version {
            // An appearance-only refresh cannot acknowledge a pending move.
            // Only take geometry newer than the last move in this same open.
            if !f.geometry
                || version <= live.geometry_version
                || f.pin.content != live.pin.content
                || f.pin.crop != live.pin.crop
            {
                return;
            }
            let placement = f.pin.placement;
            f.pin = live.pin.clone();
            f.pin.placement = placement;
            f.look = live.look.clone();
        }
        self.now = now;
        let at = self.ms(now);
        self.group.forget_wheel();
        let Some(live) = self.live(id) else { return };
        if f.geometry {
            live.anchor = None;
            live.geometry_version = version;
        } else {
            f.pin.placement = live.pin.placement;
            f.content = live.target;
            f.click_through = live.click_through;
        }
        // 换了图（收藏后改引用），或资料库回来了、占位可以换成图。
        let source_changed = f.pin.content != live.pin.content
            || f.pin.crop != live.pin.crop
            || (live.placeholder && f.look.unavailable.is_none() && !live.loading);
        let veil_changed = f.look.veiled != live.look.veiled;
        if live.look.veiled && !f.look.veiled {
            // 确认显示：清晰的源图到了才淡出（不必换图时马上淡出）。
            live.reveal = Reveal::Waiting;
        } else if f.look.veiled {
            live.reveal = Reveal::Idle;
        }
        if f.geometry {
            // Only edge moves slide. A desk switch tucks with a click-through
            // jump, while ordinary jumps may freely cross displays.
            live.peeking = f.peeking;
            live.tucked = f.click_through || f.peeking || f.motion == PinMotion::Slide;
        }
        live.target = f.content;
        live.pin = f.pin;
        live.look = f.look;
        live.fresh = false;
        if std::mem::replace(&mut live.click_through, f.click_through) != f.click_through {
            self.shell.set_click_through(id, f.click_through);
        }
        let live = self.pins.get_mut(&id).expect("上面找到");
        let duration = match f.motion {
            PinMotion::Zoom => ZOOM_MS,
            PinMotion::Slide => SLIDE_MS,
            PinMotion::Jump => 0,
        };
        let target = RectF::from(live.target);
        if live.motion.target() != target {
            live.motion.retarget(target, at, f64::from(duration));
            let until = now + Duration::from_millis(u64::from(duration) + SETTLE_MS);
            live.gesture_until = Some(live.gesture_until.map_or(until, |t| t.max(until)));
        }
        // 换了图（收藏后改引用）、遮蔽开关时马上换源图；缩放的源图等手势收尾再换。
        let size = source_size(&live.pin, live.look.veiled);
        let unavailable = live.look.unavailable.is_some();
        if unavailable {
            live.loaded = true;
            live.loading = false;
            live.placeholder = true;
            live.reveal = Reveal::Idle;
        } else if source_changed || (veil_changed && size != live.requested) {
            live.requested = size;
            live.loading = true;
            self.render.load(id, &live.pin, size);
        } else if live.reveal == Reveal::Waiting && !live.loading {
            live.reveal = Reveal::Fading(at);
        }
        let gesture = live.gesture_until.is_some();
        if unavailable {
            self.render.forget_source(id);
        }
        self.update(id, gesture);
    }
}

/// 应用壳看得到的一张钉图此刻的样子（F1 截图冻结时按它把选区映射回原图）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct View {
    pub key: String,
    pub id: pin_shell::PinId,
    /// 内容此刻在屏幕上的位置。
    pub content: ScreenRect,
    /// 看得见的窗口：内容盖满一台显示器时让出一行，那一行露出的是桌面。
    pub window: ScreenRect,
    /// 静止：显示出来了、画的是原图（不是占位），不在动画、手势中。
    pub still: bool,
    pub click_through: bool,
}

impl<S: PinShell, R: LoadReceipts> Orchestra<S, R> {
    #[cfg(windows)]
    pub fn layout_owner(
        &self,
        id: &str,
        owner: &std::sync::Weak<std::sync::atomic::AtomicBool>,
    ) -> bool {
        self.owners.get(id).is_some_and(|live| live.ptr_eq(owner))
            && owner
                .upgrade()
                .is_some_and(|cancel| !cancel.load(std::sync::atomic::Ordering::Acquire))
    }

    /// Only a settled, visible frame can take part in desk placement. The target
    /// alone is insufficient: the renderer or a slot swap may still be in flight.
    pub fn layout_ready(&self, id: pin_shell::PinId) -> bool {
        self.pins.get(&id).is_some_and(|live| {
            live.window.is_some()
                && !live.closing
                && !live.tucked
                && !live.click_through
                && !live.placeholder
                && !live.pin.locked
                && !live.look.veiled
                && live.look.unavailable.is_none()
                && live.reveal == Reveal::Idle
                && live.gesture.is_none()
                && live.gesture_until.is_none()
                && live.pending.is_none()
                && live.dirty.is_none()
                && live.restoring.is_none()
                && live.drawn == live.pin.rect()
                && live.target == live.drawn
        })
    }

    /// Check the entire batch before moving any window. A queued gesture can
    /// have changed the native pin before its writeback reaches the desk.
    pub fn place_layout(&mut self, before: &[SavedPin], next: &[SavedPin], now: Instant) -> bool {
        if before.len() != next.len()
            || !before.iter().zip(next).all(|(from, to)| {
                from.id == to.id
                    && self
                        .id_of(&from.id)
                        .is_some_and(|id| self.layout_ready(id) && self.pins[&id].pin == *from)
            })
        {
            return false;
        }
        self.recover_layout(before, next, now);
        true
    }

    /// Roll back each still-owned target independently. A manual change, a
    /// disappearing window or an in-progress drag always wins. Keep the current
    /// appearance, including any veil added since this operation began.
    pub fn recover_layout(&mut self, from: &[SavedPin], to: &[SavedPin], now: Instant) {
        for (expected, dest) in from.iter().zip(to) {
            let Some(id) = self.id_of(&expected.id) else {
                continue;
            };
            let Some(live) = self.live(id) else { continue };
            if live.pin != *expected
                || live.gesture.is_some()
                || live.gesture_until.is_some()
                || live.tucked
                || live.click_through
                || live.pin.locked
                || dest.id != expected.id
            {
                continue;
            }
            let mut pin = live.pin.clone();
            pin.placement = dest.placement;
            let frame = Frame::at_home(pin, live.look.clone());
            self.frame(frame, now);
        }
    }

    /// Use the draw receipt's orientation, including while desk writeback is blocked.
    /// Never pair old pixels with a newer source, an unfinished draw or a failed swap.
    pub fn presented_pin(&self, id: pin_shell::PinId) -> Option<(u64, SavedPin)> {
        let live = self.pins.get(&id)?;
        if !live.fresh
            || live.pending.is_some()
            || live.dirty.is_some()
            || live.loading
            || live.placeholder
            || live.look.veiled
            || live.reveal != Reveal::Idle
        {
            return None;
        }
        let frame = self.shell.presented(id)?;
        let mut pin = live.pin.clone();
        pin.placement.flip_h = frame.flip_h;
        pin.placement.flip_v = frame.flip_v;
        pin.placement.rotation = frame.rotation;
        Some((frame.generation, pin))
    }

    /// 各钉图此刻的样子（还没显示、正在关的不算）。
    pub fn views(&self, now: Instant) -> Vec<View> {
        let at = self.ms(now);
        self.pins
            .iter()
            .filter_map(|(id, l)| Some((id, l, l.window?)))
            .filter(|(_, l, _)| !l.closing)
            .map(|(id, l, window)| View {
                key: l.key.clone(),
                id: *id,
                content: l.motion.at(at).snap(),
                window,
                still: !l.placeholder
                    && l.fresh
                    && l.dirty.is_none()
                    && l.drawn == l.motion.at(at).snap()
                    && l.motion.done(at)
                    && l.gesture.is_none()
                    && l.gesture_until.is_none()
                    && l.pending.is_none(),
                click_through: l.click_through,
            })
            .collect()
    }
}
