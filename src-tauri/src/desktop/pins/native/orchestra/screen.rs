//! 每一帧怎么上屏：按钉图此刻的状态走一次 [`plan`]，交给平台层与渲染层。
//!
//! 每张钉图同一时刻最多一件事在路上：一次绘制（渲染线程上），或一次换窗（等合成器）。路上有事时
//! 来的更新先记下（`Live::dirty`），做完再按最新的状态走一次 [`plan`]：
//! - 换窗：备用槽 `stage` 之后画它，画完才 `swap`；`Swapped` 之前不往两个槽里画，画面不会倒退；
//! - 重画看得见的槽时不平移它：平移会先于还没 Present 的那一帧生效，露出一帧没提交过的画面。

use std::time::{Duration, Instant};

const SWAP_TIMEOUT: Duration = Duration::from_millis(250);

use kinshoko_core::desktop::frame::{Step, appear_ring, plan, veil_left, window_for};
use kinshoko_core::desktop::{DeskPin, ScreenRect, pin_area};
use pin_shell::{PinId, PinShell};

use super::super::caption::Caption;
use super::super::port::{DrawJob, RenderPort};
use super::{
    ANIM_FRAME, Effect, Live, Orchestra, Reveal, SETTLE_MS, SaveField, Screen, Submit, missing,
};

/// 淡到这么浅就当作没有了（不到 1/255 的一半）。
const FADED: f64 = 1e-3;

/// 路上的事。
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Pending {
    /// 渲染层在往某个槽画；画完之后 `then`。
    Draw {
        window: ScreenRect,
        content: ScreenRect,
        then: Then,
        frame: pin_shell::Presented,
    },
    /// 已 `swap`，等 `Swapped`。
    Swap {
        ticket: u64,
        deadline: Instant,
        window: ScreenRect,
        content: ScreenRect,
        lock: Option<ScreenRect>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Then {
    /// 第一次显示。
    Show,
    /// Re-enter without another appearance animation or opening receipt.
    Resume,
    /// 画的是备用槽：换上。
    Swap,
    /// 画的是看得见的槽：完了。
    Keep,
}

impl Live {
    pub(super) fn extend_gesture(&mut self, now: Instant, duration: u32) {
        let until = now + Duration::from_millis(u64::from(duration) + SETTLE_MS);
        self.gesture_until = Some(self.gesture_until.map_or(until, |t| t.max(until)));
    }

    fn veil(&self, at: f64) -> f64 {
        match self.reveal {
            _ if self.look.veiled => 1.0,
            Reveal::Waiting => 1.0,
            Reveal::Fading(start) => veil_left(at - start),
            Reveal::Idle => 0.0,
        }
    }

    fn animating(&self, moving: bool, veil: f64) -> bool {
        moving
            || (matches!(self.reveal, Reveal::Fading(_)) && veil > 0.0)
            || self.appeared.is_some()
    }

    fn caption(&self) -> Caption {
        Caption {
            lock: self.look.veiled,
            reason: self
                .look
                .unavailable
                .clone()
                .or_else(|| self.placeholder.then(missing)),
            notice: self.notice.as_ref().map(|(text, _)| text.clone()),
        }
    }
}

impl<S: PinShell, R: RenderPort> Orchestra<S, R> {
    /// 输入或应用壳改了钉图：静止位置跟着改（收起着的除外），内容用 `duration_ms` 从此刻看到的位置
    /// 过渡过去（0 为直接到；静止位置没变时不打断正在走的动画），手势延长到动画结束后
    /// [`SETTLE_MS`]，上屏，把这次交互改的字段写进桌面上的参考组。
    pub(super) fn changed(&mut self, pin: PinId, duration_ms: u32, save: SaveField) {
        let (now, at) = (self.now, self.ms(self.now));
        let live = self.pins.get_mut(&pin).expect("调用方已找到");
        if !live.tucked {
            live.target = live.pin.rect();
        }
        live.motion
            .retarget(live.target.into(), at, duration_ms.into());
        live.extend_gesture(now, duration_ms);
        let update = match save {
            SaveField::Opacity => super::PinSave::opacity(&live.key, live.pin.opacity),
            SaveField::Drag | SaveField::Placement | SaveField::Turn(_) => {
                // A drag back to the same target is still a new placement.
                live.layout_offer = None;
                let mut update = super::PinSave::placement(&live.key, live.pin.placement);
                update.dragged = matches!(save, SaveField::Drag);
                if let SaveField::Turn(trace) = save {
                    update.trace = trace;
                }
                update
            }
        };
        self.effects.push(Effect::Saved(update));
        self.update(pin, true);
    }

    /// 按钉图现在的状态走一次 [`plan`]。路上有事时先记下。
    pub(super) fn update(&mut self, pin: PinId, gesture: bool) {
        self.invalidate(pin);
        let (now, at) = (self.now, self.ms(self.now));
        let Some(live) = self.pins.get_mut(&pin).filter(|l| !l.closing) else {
            return;
        };
        if let Some(Pending::Swap {
            deadline,
            ticket,
            content,
            ..
        }) = live.pending
        {
            if now >= deadline {
                // The clock message and even the application wake can be lost independently.
                let replay = live.dirty.take().is_some()
                    || !live.fresh
                    || live.motion.at(at).snap() != content
                    || live.animating(!live.motion.done(at), live.veil(at));
                if self.shell.swap_committed(pin, ticket) {
                    self.swapped(pin);
                } else {
                    self.shell.cancel_swap(pin);
                    live.pending = None;
                    live.fresh = false;
                    self.effects.push(Effect::Warn(
                        "pin swap",
                        format!("unconfirmed ticket {ticket}"),
                    ));
                }
                if replay {
                    self.update(pin, gesture);
                }
                return;
            }
            // Gesture settlement or an animation tick may have consumed frame_due.
            live.frame_due = Some(live.frame_due.map_or(deadline, |t| t.min(deadline)));
        }
        if live.pending.is_some() {
            // 只留最新的：停手之后的更新要盖掉路上记下的“手势中”。
            live.dirty = Some(gesture);
            return;
        }
        if !live.loaded {
            return;
        }
        let content = live.motion.at(at).snap();
        let veil = live.veil(at);
        let moving = !live.motion.done(at);
        live.frame_due = live.animating(moving, veil).then(|| now + ANIM_FRAME);
        let home = live.pin.rect();
        if live.tucked && !live.click_through && !live.peeking && live.target == home && !moving {
            live.tucked = false;
        }
        // A sliding pin stays on its home display even when its centre crosses the seam.
        let screen = screen_at(&self.screens, if live.tucked { home } else { content });
        let monitors: Vec<_> = if live.tucked {
            screen.into_iter().map(|s| s.rect).collect()
        } else {
            self.screens.iter().map(|s| s.rect).collect()
        };
        let profile = screen.and_then(|s| s.profile.clone());
        let display_scale = screen.map_or(1.0, |s| s.scale);
        if profile != live.profile || display_scale != live.display_scale {
            live.fresh = false;
        }
        let returning = live.window.is_none() && self.shell.offscreen(pin);
        let first = live.window.is_none() && live.restoring.is_none() && !returning;
        let ring = live.appeared.map_or(0.0, |start| appear_ring(at - start));
        let [veil, ring] = [veil, ring].map(|alpha| if alpha < FADED { 0.0 } else { alpha });
        // Draw the last transparent frame before retiring each fade.
        if matches!(live.reveal, Reveal::Fading(_)) || live.appeared.is_some() {
            live.fresh = false;
            if veil == 0.0 {
                live.reveal = Reveal::Idle;
            }
            if ring == 0.0 {
                live.appeared = None;
            }
        }
        let appear = if first || live.outlined { 1.0 } else { ring };
        let visible = self.shell.visible_slot(pin);
        let (slot, window, then) = match live.window {
            None => match window_for(content, &monitors) {
                Some(w) if returning => (visible, w, Then::Resume),
                Some(w) => (visible, w, Then::Show),
                None => return,
            },
            Some(window) => match plan(window, live.drawn, content, &monitors, gesture) {
                Step::Hidden => {
                    self.shell.hide_preserving_order(pin);
                    live.window = None;
                    live.drawn_lock = None;
                    live.fresh = false;
                    return;
                }
                Step::Redraw if live.fresh && live.drawn == content => {
                    self.shell
                        .set_key_area(pin, visible, Some(pin_area(content)));
                    return;
                }
                Step::Redraw => (visible, window, Then::Keep),
                Step::Move(to) => {
                    let submit = submit(pin, live, content, to);
                    live.window = Some(to);
                    live.drawn = content;
                    self.submit(&submit);
                    self.shell
                        .translate_with_area(pin, to, Some(pin_area(content)));
                    // 同时还有别的变化（透明度）：平移之后在新位置重画。
                    let live = self.pins.get_mut(&pin).expect("上面找到");
                    if live.fresh {
                        return;
                    }
                    (visible, to, Then::Keep)
                }
                Step::Swap(to) => {
                    let submit = submit(pin, live, content, to);
                    self.submit(&submit);
                    self.shell.stage(pin, to);
                    (1 - visible, to, Then::Swap)
                }
            },
        };
        let live = self.pins.get_mut(&pin).expect("上面找到");
        if then == Then::Keep && live.drawn != content {
            // Present can precede its receipt. Only the overlap is certain meanwhile.
            let overlap = pin_area(live.drawn).intersect(&pin_area(content));
            self.shell.set_key_area(pin, slot, overlap);
        }
        live.fresh = true;
        live.profile.clone_from(&profile);
        live.display_scale = display_scale;
        let placement = live.pin.placement;
        live.pending = Some(Pending::Draw {
            frame: pin_shell::Presented {
                generation: super::Look::next_version(),
                flip_h: placement.flip_h,
                flip_v: placement.flip_v,
                rotation: placement.rotation,
            },
            window,
            content,
            then,
        });
        let job = DrawJob {
            pin,
            slot,
            window,
            content,
            state: live.pin.clone(),
            display: profile,
            display_scale,
            veil: veil as f32,
            ring: live.look.edge_contrast,
            appear: appear as f32,
            dark: live.look.dark,
            placeholder: live.placeholder,
            caption_only: false,
            caption: live.caption(),
        };
        if then != Then::Swap {
            let submit = submit(pin, live, content, window);
            self.submit(&submit);
        }
        self.render.draw(job);
    }

    fn submit(&mut self, s: &Submit) {
        if let Some(f) = &mut self.on_submit {
            f(s);
        }
    }

    pub(super) fn drawn(&mut self, pin: PinId, result: Result<Option<ScreenRect>, String>) {
        self.invalidate(pin);
        let (now, self_ms) = (self.now, self.ms(self.now));
        let Some(live) = self.pins.get_mut(&pin) else {
            return;
        };
        if std::mem::take(&mut live.stale_draw) {
            return;
        }
        let Some(Pending::Draw {
            frame,
            window,
            content,
            then,
        }) = live.pending
        else {
            return;
        };
        live.pending = None;
        let lock = match result {
            Ok(lock) => lock,
            Err(e) => {
                // 没画上：窗口不动，下一次更新重来。
                live.fresh = false;
                self.effects.push(Effect::Warn("原生钉图画不上", e));
                if then == Then::Swap && !live.closing {
                    self.shell.cancel_swap(pin);
                }
                if then == Then::Keep && !live.closing {
                    let slot = self.shell.visible_slot(pin);
                    self.shell
                        .set_key_area(pin, slot, Some(pin_area(live.drawn)));
                }
                if matches!(then, Then::Show) {
                    self.give_up_unshown(pin);
                } else {
                    self.replay(pin);
                }
                return;
            }
        };
        if live.closing {
            return;
        }
        // Never expose a superseded first frame (especially after a veil change).
        if matches!(then, Then::Show | Then::Resume)
            && live.dirty.is_some()
            && (!live.fresh || live.motion.at(self_ms).snap() != content)
        {
            self.replay(pin);
            return;
        }
        let visible = self.shell.visible_slot(pin);
        let slot = match then {
            Then::Swap => 1 - visible,
            Then::Show | Then::Resume | Then::Keep => visible,
        };
        self.shell.record_frame(pin, slot, frame);
        self.shell.set_key_area(pin, slot, Some(pin_area(content)));
        match then {
            Then::Show | Then::Resume => {
                if !self.shell.show(pin, window) {
                    live.fresh = false;
                    self.give_up_unshown(pin);
                    return;
                }
                live.window = Some(window);
                live.drawn = content;
                live.drawn_lock = lock;
                if then == Then::Resume {
                    self.replay(pin);
                    return;
                }
                // 出现提示框从显示出来的这一刻起渐隐（第一帧按 1 画好了）。
                if let Some(lost) = live.restoring.take() {
                    let ms = now.saturating_duration_since(lost).as_millis();
                    self.effects.push(Effect::Warn(
                        "原生钉图设备丢失后重新显示",
                        format!("{ms} ms"),
                    ));
                } else {
                    live.appeared = Some(self_ms);
                    live.frame_due = Some(now + ANIM_FRAME);
                }
                let key = live.key.clone();
                self.effects.push(Effect::Shown(key));
            }
            Then::Swap => {
                let ticket = self.shell.swap(pin);
                let deadline = now + SWAP_TIMEOUT;
                live.frame_due = Some(live.frame_due.map_or(deadline, |t| t.min(deadline)));
                live.pending = Some(Pending::Swap {
                    ticket,
                    deadline,
                    window,
                    content,
                    lock,
                });
                return;
            }
            Then::Keep => {
                live.drawn = content;
                live.drawn_lock = lock;
            }
        }
        self.replay(pin);
    }

    /// 还没显示过的钉图出错了：不会自己好，收掉，免得留下一张看不见、等不到显示的钉图。
    pub(super) fn give_up_unshown(&mut self, pin: PinId) {
        let Some(live) = self.pins.get_mut(&pin) else {
            return;
        };
        if live.window.is_some() || std::mem::replace(&mut live.closing, true) {
            return;
        }
        self.effects.push(Effect::Failed(live.key.clone()));
        self.shell.withdraw(pin);
        self.request_detach(pin);
    }

    pub(super) fn swapped(&mut self, pin: PinId) {
        self.invalidate(pin);
        let Some(live) = self.pins.get_mut(&pin) else {
            return;
        };
        if let Some(Pending::Swap {
            ticket,
            deadline,
            window,
            content,
            lock,
        }) = live.pending
            && self.shell.swap_committed(pin, ticket)
        {
            if live.frame_due == Some(deadline) {
                live.frame_due = None;
            }
            live.pending = None;
            live.window = Some(window);
            live.drawn = content;
            live.drawn_lock = lock;
            self.replay(pin);
        }
    }

    fn replay(&mut self, pin: PinId) {
        if let Some(gesture) = self.pins.get_mut(&pin).and_then(|l| l.dirty.take()) {
            self.update(pin, gesture);
        }
    }
}

/// 这一帧显示的缩放比例：动画中途按内容与静止尺寸之比折算。
fn submit(pin: PinId, live: &Live, content: ScreenRect, window: ScreenRect) -> Submit {
    let ratio = f64::from(content.width) / f64::from(live.target.width.max(1));
    Submit {
        pin,
        content,
        window,
        scale: live.pin.placement.scale * ratio,
        opacity: live.pin.opacity,
    }
}

fn screen_at(screens: &[Screen], content: ScreenRect) -> Option<&Screen> {
    let owner = DeskPin::monitor_for(content, screens.iter().map(|s| s.rect))?;
    screens.iter().find(|s| s.rect == owner)
}

/// 测试用：内容此刻的位置。
#[cfg(test)]
impl<S: PinShell, R: RenderPort> Orchestra<S, R> {
    pub(super) fn shown(&self, pin: PinId, now: std::time::Instant) -> ScreenRect {
        self.pins[&pin].motion.at(self.ms(now)).snap()
    }
}

#[cfg(test)]
mod tests {
    use super::super::super::render::LoadReceipts;
    use super::super::{Frame, Look, RenderEvent};
    use super::*;
    use kinshoko_core::desktop::frame::SourceSize;
    use kinshoko_core::desktop::{Placement, SavedPin, Turn};
    use pin_shell::{Display, fake::FakeShell};

    struct Renderer;
    impl RenderPort for Renderer {
        fn attach(&mut self, _: PinId, _: [wgpu::SurfaceTargetUnsafe; 2]) {}
        fn load(&mut self, _: PinId, _: &SavedPin, _: SourceSize) {}
        fn draw(&mut self, _: DrawJob) {}
        fn detach(&mut self, _: PinId) -> bool {
            true
        }
    }
    impl LoadReceipts for Renderer {
        fn forget_source(&mut self, _: PinId) {}
        fn accept_load(&mut self, _: PinId) -> bool {
            true
        }
    }

    const ID: PinId = PinId(1);
    fn shown() -> (Orchestra<FakeShell, Renderer>, SavedPin, Instant) {
        let pin = SavedPin::reference(
            "pin",
            "lib",
            &kinshoko_core::library::ReferenceImage {
                id: "image".into(),
                width: 400,
                height: 200,
                sealed: false,
            },
            None,
            Placement {
                x: 300,
                y: 300,
                ..Default::default()
            },
        )
        .unwrap();
        let mut o = Orchestra::new(
            FakeShell::new(vec![Display {
                id: "display".into(),
                rect: ScreenRect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                scale: 1.0,
                profile: None,
            }]),
            Renderer,
        );
        let now = Instant::now();
        o.open(Frame::at_home(pin.clone(), Look::default()), now)
            .unwrap();
        let size = o.pins[&ID].requested;
        o.render_event(RenderEvent::Loaded { pin: ID, size }, now);
        o.drawn(ID, Ok(None));
        let now = now + Duration::from_secs(1);
        o.tick(now);
        o.drawn(ID, Ok(None));
        (o, pin, now)
    }

    #[test]
    fn staggered_screens_use_visible_area_when_centre_and_origin_are_in_gaps() {
        let content = ScreenRect {
            x: 100,
            y: 100,
            width: 500,
            height: 750,
        };
        let mut screens = [
            Screen {
                rect: ScreenRect {
                    x: 0,
                    y: 200,
                    width: 200,
                    height: 900,
                },
                scale: 1.0,
                profile: Some(vec![1].into()),
            },
            Screen {
                rect: ScreenRect {
                    x: 200,
                    y: 500,
                    width: 1000,
                    height: 1000,
                },
                scale: 1.5,
                profile: Some(vec![2].into()),
            },
        ];
        for _ in 0..2 {
            let screen = screen_at(&screens, content).unwrap();
            assert_eq!(screen.profile.as_deref(), Some(&[2][..]));
            assert_eq!(screen.scale, 1.5);
            screens.reverse();
        }
    }

    #[test]
    fn failed_draw_or_commit_withdraws_standby_and_next_frame_can_swap() {
        for draw_failed in [true, false] {
            let (mut o, mut pin, now) = shown();
            let old = o.shell.window(ID);
            pin.turn(Turn::RotateClockwise);
            o.frame(Frame::at_home(pin.clone(), Look::default()), now);
            if draw_failed {
                o.drawn(ID, Err("draw".into()));
            } else {
                o.shell.fail_commit = true;
                o.drawn(ID, Ok(None));
                o.pump(now);
            }
            assert_eq!(o.shell.window(ID), old);
            assert_eq!(o.shell.slot_rect(ID, 1), None);
            assert_eq!(o.shell.pointer_target(500, 220), None);
            o.tick(now + SWAP_TIMEOUT);
            let view = &o.views(now + SWAP_TIMEOUT)[0];
            assert!(view.presented.is_none());
            assert!(!view.layout_ready);
            o.shell.fail_commit = false;
            o.frame(Frame::at_home(pin, Look::default()), now + SWAP_TIMEOUT);
            o.drawn(ID, Ok(None));
            o.pump(now + SWAP_TIMEOUT);
            assert_eq!(o.shell.visible_slot(ID), 1);
        }
    }

    #[test]
    fn lost_wake_reconciles_commit_and_late_wake_cannot_complete_next_ticket() {
        let (mut o, mut pin, now) = shown();
        pin.turn(Turn::RotateClockwise);
        o.frame(Frame::at_home(pin.clone(), Look::default()), now);
        o.drawn(ID, Ok(None));
        let wake = o.shell.pump().pop().unwrap();
        o.tick(now + SWAP_TIMEOUT);
        assert_eq!(o.pins[&ID].window, o.shell.window(ID));
        pin.turn(Turn::RotateClockwise);
        pin.placement.x += 900; // outside the previous gesture envelope
        o.frame(
            Frame::at_home(pin.clone(), Look::default()),
            now + SWAP_TIMEOUT,
        );
        o.drawn(ID, Ok(None));
        o.input(wake, now + SWAP_TIMEOUT);
        assert!(o.shell.swap_pending(ID));
        o.frame(Frame::at_home(pin, Look::default()), now + SWAP_TIMEOUT);
        o.tick(now + SWAP_TIMEOUT * 2);
        assert!(matches!(o.pins[&ID].pending, Some(Pending::Draw { .. })));
        o.drawn(ID, Ok(None));
        o.pump(now + SWAP_TIMEOUT * 2);
        assert_eq!(o.shell.visible_slot(ID), 0);
    }

    #[test]
    fn queued_layout_rejects_a_failed_redraw_until_the_next_success() {
        let (mut o, pin, now) = shown();
        let mut target = pin.clone();
        target.placement.x += 100;
        let token = uuid::Uuid::from_u128(1);
        let before = std::slice::from_ref(&pin);
        let next = std::slice::from_ref(&target);
        let mut refresh = Frame::at_home(pin.clone(), Look::default());
        refresh.geometry = false;
        refresh.look.dark = true;

        // 已有排版预览，执行前收到只改外观的帧。
        assert!(o.views(now)[0].layout_ready);
        let window = o.shell.window(ID);
        o.frame(refresh.clone(), now);
        o.drawn(ID, Err("draw".into()));
        assert_eq!(o.shell.window(ID), window);
        assert!(o.views(now)[0].presented.is_none());
        assert!(!o.place_layout(token, before, next, now));
        assert_eq!(o.shown(ID, now), pin.rect());

        o.frame(refresh, now);
        o.drawn(ID, Ok(None));
        assert!(o.place_layout(token, before, next, now));
        assert_eq!(o.shown(ID, now), target.rect());
    }

    #[test]
    fn left_half_uses_the_presented_flip_while_writeback_is_blocked() {
        let (mut o, saved, now) = shown();
        let shown = saved.rect();
        let left = ScreenRect {
            width: shown.width / 2,
            ..shown
        };
        let mut flipped = saved.clone();
        flipped.turn(Turn::FlipHorizontal);
        o.frame(Frame::at_home(flipped, Look::default()), now);
        assert!(o.views(now)[0].presented.is_none());
        o.drawn(ID, Ok(None));
        let view = &o.views(now)[0];
        let (_, presented) = view.presented.as_ref().unwrap();
        assert_eq!(saved.reference_region(shown, left).unwrap().x, 0);
        assert_eq!(
            presented.reference_region(view.content, left).unwrap().x,
            200
        );
        o.frame(Frame::at_home(saved, Look::default()), now);
        o.drawn(ID, Err("draw".into()));
        assert!(o.views(now)[0].presented.is_none());
    }
}
