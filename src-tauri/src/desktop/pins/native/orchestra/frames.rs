//! 应用壳推来的帧：钉图此刻的状态、内容要到哪与外观。菜单动作（翻转、旋转、原始大小、
//! 透明度、锁定）、贴边隐藏（收起、滑出、回到原位，点击穿透）、遮蔽与“增强钉图边缘”设置、
//! 参考组改引用，都由应用壳改好钉图状态再推一帧过来。
//!
//! 几何的规则：帧里的 `content` 是内容静止时要到的位置；`motion` 决定怎么过去（缩放、滑动带动画）。
//! 只刷新外观的帧（`geometry` 为假：遮蔽、设置、改引用）不碰几何：应用壳那边的保存（这边拖动、
//! 缩放、按键之后）可能还没落地，几何以这边为准。

use std::sync::Weak;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use super::super::{Publication, Seen};
use kinshoko_core::desktop::frame::{SLIDE_MS, ZOOM_MS, source_size};
use kinshoko_core::desktop::{PinMotion, SavedPin, ScreenRect};
use pin_shell::{PinId, PinShell};

use super::super::render::LoadReceipts;
use super::{Live, Orchestra, Reveal};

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
        let Some(live) = self.pins.get_mut(&id).filter(|l| !l.closing) else {
            return;
        };
        if f.geometry {
            live.anchor = None;
            live.geometry_version = version;
            // Only edge moves slide. A desk switch tucks with a click-through
            // jump, while ordinary jumps may freely cross displays.
            live.peeking = f.peeking;
            live.tucked = f.click_through || f.peeking || f.motion == PinMotion::Slide;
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
        if veil_changed {
            self.pending_views = None;
        }
        if live.look.veiled && !f.look.veiled {
            // 确认显示：清晰的源图到了才淡出（不必换图时马上淡出）。
            live.reveal = Reveal::Waiting;
        } else if f.look.veiled {
            live.reveal = Reveal::Idle;
        }
        live.target = f.content;
        live.pin = f.pin;
        live.look = f.look;
        live.fresh = false;
        if std::mem::replace(&mut live.click_through, f.click_through) != f.click_through {
            self.shell.set_click_through(id, f.click_through);
        }
        let duration = match f.motion {
            PinMotion::Zoom => ZOOM_MS,
            PinMotion::Slide => SLIDE_MS,
            PinMotion::Jump => 0,
        };
        if live.motion.retarget(f.content.into(), at, duration.into()) {
            live.extend_gesture(now, duration);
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

/// 本次读取可用的钉图。排版执行时重新取，不能沿用排队前的预览。
struct VisibleFrame<'a> {
    content: ScreenRect,
    window: ScreenRect,
    capture: Option<&'a SavedPin>,
    layout: Option<&'a SavedPin>,
}

impl Live {
    fn layout_frame(&self, dest: &SavedPin) -> Frame {
        let mut pin = self.pin.clone();
        pin.placement = dest.placement;
        Frame::at_home(pin, self.look.clone())
    }

    fn visible_frame(&self, at: f64) -> Option<VisibleFrame<'_>> {
        let window = self.window?;
        if self.closing {
            return None;
        }
        let content = self.motion.at(at).snap();
        // 同尺寸重画失败时，窗口与目标仍然吻合，但画面已经失效。
        let settled = self.fresh
            && self.pending.is_none()
            && self.dirty.is_none()
            && !self.placeholder
            && !self.look.veiled
            && self.reveal == Reveal::Idle
            && self.gesture.is_none()
            && self.gesture_until.is_none()
            && self.motion.done(at)
            && self.drawn == content;
        // 裁切要等源图；排版只用已落稳的几何，但不能移动锁定或贴边的钉图。
        let movable = settled
            && !self.tucked
            && !self.click_through
            && !self.pin.locked
            && self.look.unavailable.is_none()
            && self.restoring.is_none()
            && self.drawn == self.pin.rect()
            && self.target == self.drawn;
        Some(VisibleFrame {
            content,
            window,
            capture: (settled && !self.loading).then_some(&self.pin),
            layout: movable.then_some(&self.pin),
        })
    }
}

impl<S: PinShell, R: LoadReceipts> Orchestra<S, R> {
    pub fn layout_owner(&self, id: &str, owner: &Weak<AtomicBool>) -> bool {
        self.owners.get(id).is_some_and(|live| live.ptr_eq(owner))
            && owner
                .upgrade()
                .is_some_and(|cancel| !cancel.load(Ordering::Acquire))
    }

    /// Check the entire batch before moving any window. A queued gesture can
    /// have changed the native pin before its writeback reaches the desk.
    pub fn place_layout(
        &mut self,
        token: uuid::Uuid,
        before: &[SavedPin],
        next: &[SavedPin],
        now: Instant,
    ) -> bool {
        let at = self.ms(now);
        if before.len() != next.len()
            || !before.iter().zip(next).all(|(from, to)| {
                from.id == to.id
                    && self
                        .id_of(&from.id)
                        .and_then(|id| self.pins[&id].visible_frame(at)?.layout)
                        == Some(from)
            })
        {
            return false;
        }
        for target in next {
            let live = self
                .id_of(&target.id)
                .and_then(|id| self.live(id))
                .expect("checked the entire batch above");
            live.layout_offer = Some(token);
            let frame = live.layout_frame(target);
            self.frame(frame, now);
        }
        true
    }

    /// A failed redraw still needs compensation. Only the matching offer may
    /// consume it, even when a later layout chose the very same target.
    pub fn recover_layout(
        &mut self,
        token: uuid::Uuid,
        before: &[SavedPin],
        next: &[SavedPin],
        owners: &[Weak<AtomicBool>],
        now: Instant,
    ) {
        for ((original, target), owner) in before.iter().zip(next).zip(owners) {
            if !self.layout_owner(&target.id, owner) {
                continue;
            }
            let Some(id) = self.id_of(&target.id) else {
                continue;
            };
            let Some(live) = self.live(id) else { continue };
            if live.layout_offer != Some(token) {
                continue;
            }
            live.layout_offer = None;
            if live.pin != *target
                || live.gesture.is_some()
                || live.gesture_until.is_some()
                || live.tucked
                || live.click_through
                || live.pin.locked
                || original.id != target.id
            {
                continue;
            }
            let frame = live.layout_frame(original);
            self.frame(frame, now);
        }
    }

    fn view(&self, id: PinId, live: &Live, at: f64, hwnd: isize) -> Option<Seen> {
        let frame = live.visible_frame(at)?;
        let presented = frame.capture.and_then(|source| {
            // 桌面写回可能还在等，方向和代次只认可见槽的绘制回执。
            let receipt = self.shell.presented(id)?;
            let mut pin = source.clone();
            pin.placement.flip_h = receipt.flip_h;
            pin.placement.flip_v = receipt.flip_v;
            pin.placement.rotation = receipt.rotation;
            Some((receipt.generation, pin))
        });
        Some(Seen {
            hwnd,
            #[cfg(test)]
            key: live.key.clone(),
            id,
            content: frame.content,
            window: frame.window,
            presented,
            layout_ready: frame.layout.is_some(),
            click_through: live.click_through,
        })
    }

    pub(in super::super) fn publication(
        &mut self,
        now: Instant,
        mut handle: impl FnMut(&S, PinId) -> Option<isize>,
    ) -> Publication {
        let at = self.ms(now);
        let pending = self.pending_views.take();
        let mut sample = |id, live: &Live| {
            handle(&self.shell, id).and_then(|hwnd| self.view(id, live, at, hwnd))
        };
        // Motion advances even on a batch for another pin.
        let moving = |live: &Live| !live.closing && !live.motion.done(at);
        let reset = pending.is_none();
        let mut ids = pending.unwrap_or_default();
        let batch = if reset {
            let mut views = std::collections::BTreeMap::new();
            for (&id, live) in &self.pins {
                if moving(live) {
                    ids.insert(id);
                }
                if let Some(view) = sample(id, live) {
                    views.insert(live.key.clone(), view);
                }
            }
            Publication::Full(views)
        } else {
            let mut changes = Vec::with_capacity(ids.len());
            ids.retain(|&id| {
                let Some(live) = self.pins.get(&id) else {
                    return false;
                };
                changes.push((live.key.clone(), sample(id, live)));
                moving(live)
            });
            Publication::Delta(changes)
        };
        self.pending_views = Some(ids);
        batch
    }

    #[cfg(test)]
    pub fn views(&self, now: Instant) -> Vec<Seen> {
        self.pins
            .iter()
            .filter_map(|(&id, live)| self.view(id, live, self.ms(now), id.0 as isize))
            .collect()
    }
}
