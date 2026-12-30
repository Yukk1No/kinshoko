//! 编排对假平台层（`FakeShell`）与只记录的假渲染层的序列测试。

use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::{SourceSize, ZOOM_MS, window_for};
use kinshoko_core::desktop::{PinContent, PinMotion, Placement, SavedPin, ScreenRect};
use pin_shell::fake::{Call, FakeShell};
use pin_shell::{
    Display, Key, PinId, PinInput, PinKeys, Pointer, PointerButton, PointerEvent, PointerKind,
};

use super::*;
use crate::desktop::pins::native::caption::Painter;
use crate::desktop::pins::native::port::{DrawJob, RenderEvent, RenderPort};

mod caption;
mod device_loss;
mod failures;
mod frames;
mod group;
mod motion;
mod pointer;

/// 渲染层的一次调用。
#[derive(Debug, Clone, PartialEq)]
enum RCall {
    Attach(PinId),
    Load(PinId, SourceSize),
    Draw(Box<DrawJob>),
    Detach(PinId),
}

#[derive(Default)]
struct FakeRender {
    reject_detach: bool,
    calls: Vec<RCall>,
    /// 还没回报的调用。
    open: Vec<RCall>,
}

impl crate::desktop::pins::native::render::LoadReceipts for FakeRender {
    fn forget_source(&mut self, _: PinId) {}
    fn accept_load(&mut self, _: PinId) -> bool {
        true
    }
}

impl RenderPort for FakeRender {
    fn attach(&mut self, pin: PinId, _: [wgpu::SurfaceTargetUnsafe; 2]) {
        self.calls.push(RCall::Attach(pin));
    }
    fn load(&mut self, pin: PinId, _: &SavedPin, size: SourceSize) {
        self.calls.push(RCall::Load(pin, size));
        self.open.push(RCall::Load(pin, size));
    }
    fn draw(&mut self, job: DrawJob) {
        self.calls.push(RCall::Draw(Box::new(job.clone())));
        self.open.push(RCall::Draw(Box::new(job)));
    }
    fn detach(&mut self, pin: PinId) -> bool {
        self.calls.push(RCall::Detach(pin));
        if self.reject_detach {
            return false;
        }
        self.open.push(RCall::Detach(pin));
        true
    }
}

const SCREEN: ScreenRect = ScreenRect {
    x: 0,
    y: 0,
    width: 2560,
    height: 1440,
};
const A: PinId = PinId(1);

type O = Orchestra<FakeShell, FakeRender>;

struct Rig {
    o: O,
    now: Instant,
}

fn marker() -> SavedPin {
    SavedPin {
        id: "marker".into(),
        content: PinContent::Reference {
            library_id: "lib".into(),
            image_id: "img".into(),
            source_width: 2000,
            source_height: 3000,
        },
        crop: None,
        width: 2000,
        height: 3000,
        placement: Placement {
            x: 100,
            y: 100,
            scale: 0.25,
            ..Placement::default()
        },
        opacity: 1.0,
        locked: false,
        member: None,
    }
}

impl Rig {
    /// 开一张钉图，渲染层把读图、绘制都做完，钉图显示出来；调用记录清空。
    fn shown() -> Rig {
        Rig::shown_on(vec![Display {
            id: "A".into(),
            rect: SCREEN,
            scale: 1.0,
            profile: None,
        }])
    }

    fn shown_on(displays: Vec<Display>) -> Rig {
        let shell = FakeShell::new(displays);
        let mut r = Rig {
            o: Orchestra::new(shell, FakeRender::default()),
            now: Instant::now(),
        };
        r.o.open(Frame::at_home(marker(), Look::default()), r.now)
            .unwrap();
        r.finish_render();
        // 出现提示框渐隐完，之后的测试从静止开始。
        r.animate(u64::from(kinshoko_core::desktop::frame::APPEAR_MS));
        r.o.take_effects();
        r.o.shell().take_calls();
        r.o.render().calls.clear();
        r
    }

    /// 渲染层把排着的事都做完并回报。
    fn finish_render(&mut self) {
        let mut painter = Painter::default();
        loop {
            let open = std::mem::take(&mut self.o.render().open);
            if open.is_empty() {
                break;
            }
            for call in open {
                let event = match call {
                    RCall::Load(pin, size) => RenderEvent::Loaded { pin, size },
                    RCall::Draw(job) => RenderEvent::Drawn {
                        pin: job.pin,
                        result: Ok(if job.caption.lock {
                            painter
                                .paint(
                                    &job.caption,
                                    (job.content.width, job.content.height),
                                    job.display_scale,
                                    job.dark,
                                )
                                .and_then(|caption| caption.lock)
                        } else {
                            None
                        }),
                    },
                    RCall::Detach(pin) => RenderEvent::Detached { pin },
                    RCall::Attach(_) => continue,
                };
                self.o.render_event(event, self.now);
            }
        }
    }

    /// 平台层排着的输入（含换窗完成）处理掉，渲染层也做完，直到都停下。
    fn run(&mut self) {
        for _ in 0..16 {
            self.o.pump(self.now);
            self.finish_render();
        }
    }

    fn input(&mut self, input: PinInput) {
        self.o.shell().push(input);
        self.run();
    }

    fn wheel(&mut self, notches: f64, ctrl: bool) {
        self.input(PinInput::Wheel {
            pin: A,
            at: (200, 300),
            notches,
            ctrl,
            alt: false,
        });
    }

    fn key(&mut self, key: Key, shift: bool) {
        self.input(PinInput::Key {
            pin: A,
            key,
            shift,
            repeat: false,
            stamp: self.o.menu_keys.stamp(self.now),
            trace: Default::default(),
        });
    }

    fn pointer(&mut self, at: (i32, i32), event: PointerEvent) {
        self.input(PinInput::Pointer(Pointer {
            pin: A,
            kind: PointerKind::Mouse,
            at,
            event,
            alt: false,
        }));
    }

    fn wait(&mut self, ms: u64) {
        self.now += Duration::from_millis(ms);
        self.o.tick(self.now);
        self.run();
    }

    /// 一帧一帧地往前走 `ms` 毫秒（动画中每 [`ANIM_FRAME`] 上屏一次）。
    fn animate(&mut self, ms: u64) {
        let step = ANIM_FRAME.as_millis() as u64;
        let mut left = ms;
        while left > 0 {
            let d = left.min(step);
            self.wait(d);
            left -= d;
        }
    }

    /// 应用壳推来一帧。
    fn frame(&mut self, f: Frame) {
        self.o.frame(f, self.now);
        self.run();
    }

    /// 钉图此刻的状态，按 `motion` 推回来的一帧。
    fn home_frame(&self, motion: PinMotion) -> Frame {
        Frame {
            motion,
            ..Frame::at_home(self.o.pins[&A].pin.clone(), Look::default())
        }
    }

    fn shell_calls(&mut self) -> Vec<Call> {
        self.o.shell().take_calls()
    }

    fn draws(&mut self) -> Vec<DrawJob> {
        std::mem::take(&mut self.o.render().calls)
            .into_iter()
            .filter_map(|c| match c {
                RCall::Draw(j) => Some(*j),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn a_new_pin_is_drawn_once_its_image_arrives_then_shown() {
    let shell = FakeShell::new(vec![Display {
        id: "A".into(),
        rect: SCREEN,
        scale: 1.0,
        profile: None,
    }]);
    let game = GameInFront::default();
    let render = FakeRender::default();
    let mut o: O = Orchestra::with_gates(shell, render, MenuKeyGate::default(), game.clone());
    let pin = marker();
    o.open(Frame::at_home(pin.clone(), Look::default()), Instant::now())
        .unwrap();
    let window = window_for(pin.rect(), &[SCREEN]).unwrap();
    assert_eq!(
        o.render().calls,
        [RCall::Attach(A), RCall::Load(A, SourceSize::Width(500))]
    );
    let keys = PinKeys::new(KEYS)
        .with_menu_gate(o.menu_keys.clone())
        .yielding_to(game);
    assert_eq!(o.shell().take_calls(), [Call::Keys(keys), Call::Create(A)]);

    o.render_event(
        RenderEvent::Loaded {
            pin: A,
            size: SourceSize::Width(500),
        },
        Instant::now(),
    );
    let RCall::Draw(job) = o.render().calls.last().cloned().unwrap() else {
        panic!("应当画第一帧");
    };
    assert_eq!((job.slot, job.window, job.content), (0, window, pin.rect()));
    assert!(o.shell().calls().is_empty(), "画好之前不显示");

    o.render_event(
        RenderEvent::Drawn {
            pin: A,
            result: Ok(None),
        },
        Instant::now(),
    );
    assert_eq!(o.shell().take_calls(), [Call::Show(A, window)]);
    assert_eq!(o.take_effects(), [Effect::Shown("marker".into())]);
}

#[test]
fn one_wheel_notch_swaps_once_then_only_redraws_until_settled() {
    let mut r = Rig::shown();
    r.wheel(1.0, false);
    r.animate(u64::from(ZOOM_MS));
    let calls = r.shell_calls();
    assert!(
        matches!(calls.as_slice(), [Call::Stage(A, _), Call::Swap(A)]),
        "{calls:?}"
    );
    let draws = r.draws();
    assert!(draws.len() > 20, "动画中每帧重画：{}", draws.len());
    assert_eq!(draws.last().unwrap().content, r.o.pins[&A].pin.rect());

    for _ in 0..3 {
        r.wheel(1.0, false);
        r.animate(u64::from(ZOOM_MS));
        assert_eq!(r.shell_calls(), [], "包络里只重画");
        let visible = r.o.shell().visible_slot(A);
        assert!(r.draws().iter().all(|d| d.slot == visible));
    }
}

#[test]
fn settling_swaps_the_window_back_to_fit_the_pin() {
    let mut r = Rig::shown();
    for _ in 0..3 {
        r.wheel(1.0, false);
    }
    r.animate(u64::from(ZOOM_MS));
    r.shell_calls();
    r.wait(SETTLE_MS - 1);
    assert_eq!(r.shell_calls(), [], "还没停手");
    r.wait(1);
    let fit = window_for(r.o.pins[&A].pin.rect(), &[SCREEN]).unwrap();
    assert_eq!(r.shell_calls(), [Call::Stage(A, fit), Call::Swap(A)]);
    assert_eq!(r.o.shell().window(A), Some(fit));
    assert_eq!(r.o.next_deadline(), None);
}

#[test]
fn the_wheel_zooms_about_the_cursor() {
    let mut r = Rig::shown();
    let before = r.o.pins[&A].pin.clone();
    r.wheel(1.0, false);
    let after = &r.o.pins[&A].pin;
    assert!(after.placement.scale > before.placement.scale);
    let fraction = |at: f64, x: i32, w: f64| (at - f64::from(x)) / w;
    let (bw, _) = before.exact_size();
    let (aw, _) = after.exact_size();
    let f0 = fraction(200.0, before.placement.x, bw);
    let f1 = fraction(200.0, after.placement.x, aw);
    assert!((f0 - f1).abs() * aw < 1.0, "光标下的点不漂移");
}

#[test]
fn dragging_only_translates() {
    let mut r = Rig::shown();
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    assert_eq!(r.shell_calls(), [Call::Raise(A)]);
    for k in 1..=5 {
        r.pointer((150 + 10 * k, 150 + 3 * k), PointerEvent::Move);
    }
    r.pointer((200, 165), PointerEvent::Up(PointerButton::Primary));
    r.wait(SETTLE_MS);
    let calls = r.shell_calls();
    assert_eq!(calls.len(), 5, "{calls:?}");
    assert!(calls.iter().all(|c| matches!(c, Call::Translate(A, _))));
    assert_eq!(r.draws(), [], "拖动不重画");
    assert_eq!(r.o.pins[&A].pin.placement.x, 150);
    assert_eq!(r.o.pins[&A].pin.placement.y, 115);
}

#[test]
fn a_locked_pin_does_not_move_or_zoom() {
    let mut r = Rig::shown();
    r.o.pins.get_mut(&A).unwrap().pin.locked = true;
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((190, 150), PointerEvent::Move);
    r.wheel(1.0, false);
    assert_eq!(r.shell_calls(), [Call::Raise(A)]);
    assert_eq!(r.draws(), []);
    assert_eq!(r.o.take_effects(), []);
}

#[test]
fn updates_during_a_swap_wait_for_it_and_never_draw_the_outgoing_slot() {
    let mut r = Rig::shown();
    r.o.shell().hold_swaps(true);
    r.key(Key::Letter('R'), false);
    assert!(r.o.shell().swap_pending(A));
    r.draws();
    r.wheel(1.0, false);
    r.wheel(1.0, false);
    r.pointer((300, 400), PointerEvent::Down(PointerButton::Primary));
    r.pointer((320, 400), PointerEvent::Move);
    assert_eq!(r.draws(), [], "换窗完成前不画");
    r.shell_calls();

    r.o.shell().finish_swaps();
    r.run();
    let draws = r.draws();
    assert_eq!(draws.len(), 1, "攒下的更新合成一次");
    assert_eq!(draws[0].slot, r.o.shell().visible_slot(A));
    assert_eq!(draws[0].content, r.o.pins[&A].pin.rect());
}

#[test]
fn a_move_waits_for_a_redraw_still_in_flight() {
    let mut r = Rig::shown();
    // 重画（透明度），渲染层还没画完时又拖动。
    r.o.shell().push(PinInput::Wheel {
        pin: A,
        at: (200, 300),
        notches: -1.0,
        ctrl: true,
        alt: false,
    });
    r.o.pump(r.now);
    assert_eq!(r.o.render().open.len(), 1);
    r.o.input(
        PinInput::Pointer(Pointer {
            pin: A,
            kind: PointerKind::Mouse,
            at: (150, 150),
            event: PointerEvent::Down(PointerButton::Primary),
            alt: false,
        }),
        r.now,
    );
    r.o.input(
        PinInput::Pointer(Pointer {
            pin: A,
            kind: PointerKind::Mouse,
            at: (160, 150),
            event: PointerEvent::Move,
            alt: false,
        }),
        r.now,
    );
    assert_eq!(r.shell_calls(), [Call::Raise(A)], "重画还在路上：不平移");
    r.run();
    assert_eq!(r.draws().len(), 1);
    assert!(matches!(
        r.shell_calls().as_slice(),
        [Call::Translate(A, _)]
    ));
}

#[test]
fn ctrl_wheel_changes_opacity_and_only_redraws() {
    let mut r = Rig::shown();
    r.wheel(-1.0, true);
    assert_eq!(r.shell_calls(), []);
    let draws = r.draws();
    assert_eq!(draws.len(), 1);
    assert!((draws[0].state.opacity - 0.9).abs() < 1e-9);
    let effects = r.o.take_effects();
    assert!(
        matches!(effects.as_slice(), [Effect::Saved(p)] if p.opacity.is_some_and(|o| (o - 0.9).abs() < 1e-9) && p.placement.is_none())
    );
    r.wheel(1.0, true);
    r.wheel(1.0, true);
    assert_eq!(r.draws().len(), 1, "已到 100% 的那一格不重画");
}

#[test]
fn every_change_is_saved() {
    let mut r = Rig::shown();
    r.wheel(1.0, false);
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((160, 150), PointerEvent::Move);
    let effects = r.o.take_effects();
    assert_eq!(effects.len(), 2);
    let Effect::Saved(last) = &effects[1] else {
        panic!("{effects:?}")
    };
    assert_eq!(last.placement, Some(r.o.pins[&A].pin.placement));
    assert_eq!(last.opacity, None);
}

#[test]
fn settling_after_zooming_out_asks_for_the_exact_size_derivative() {
    let mut r = Rig::shown();
    r.wheel(-1.0, false);
    r.animate(u64::from(ZOOM_MS));
    r.o.render().calls.clear();
    r.wait(SETTLE_MS);
    let scale = r.o.pins[&A].pin.placement.scale;
    let want = SourceSize::Width((2000.0 * scale).round() as u32);
    let calls = std::mem::take(&mut r.o.render().calls);
    assert_eq!(calls[0], RCall::Load(A, want));
    // 图到了以后重画一次。
    assert!(matches!(calls.last(), Some(RCall::Draw(_))), "{calls:?}");
}

#[test]
fn a_stale_load_is_ignored() {
    let mut r = Rig::shown();
    r.o.render_event(
        RenderEvent::Loaded {
            pin: A,
            size: SourceSize::Full,
        },
        Instant::now(),
    );
    assert_eq!(r.draws(), []);
}

#[test]
fn escape_asks_the_app_to_close_and_close_tears_down_after_the_renderer() {
    let mut r = Rig::shown();
    let esc = r.shortcut(Key::Escape);
    r.o.shell().push(esc);
    r.o.pump(r.now);
    let stamp = r.o.menu_keys.stamp(r.now);
    assert_eq!(
        r.o.take_effects(),
        [Effect::CloseRequested(
            "marker".into(),
            Trace::default(),
            stamp
        )]
    );
    r.o.close("marker", Default::default());
    assert_eq!(r.o.render().calls, [RCall::Detach(A)]);
    assert_eq!(r.shell_calls(), [], "Surface 丢掉之前不关窗口");
    r.finish_render();
    assert_eq!(r.shell_calls(), [Call::Close(A)]);
    assert_eq!(r.o.take_effects(), [Effect::Closed("marker".into())]);
    assert!(r.o.is_empty());
}

#[test]
fn input_for_a_closing_pin_is_ignored() {
    let mut r = Rig::shown();
    r.o.close("marker", Default::default());
    r.o.render().calls.clear();
    r.o.input(
        PinInput::Wheel {
            pin: A,
            at: (200, 300),
            notches: 1.0,
            ctrl: false,
            alt: false,
        },
        r.now,
    );
    assert_eq!(r.o.render().calls, []);
    assert_eq!(r.shell_calls(), []);
}

#[test]
fn the_draw_carries_the_profile_of_the_display_under_the_pin() {
    let shell = FakeShell::new(vec![
        Display {
            id: "A".into(),
            rect: SCREEN,
            scale: 1.0,
            profile: Some(vec![1, 2, 3]),
        },
        Display {
            id: "B".into(),
            rect: ScreenRect { x: 2560, ..SCREEN },
            scale: 1.0,
            profile: Some(vec![4, 5]),
        },
    ]);
    let mut o: O = Orchestra::new(shell, FakeRender::default());
    let mut pin = marker();
    pin.placement.x = 2700;
    o.open(Frame::at_home(pin, Look::default()), Instant::now())
        .unwrap();
    o.render_event(
        RenderEvent::Loaded {
            pin: A,
            size: SourceSize::Width(500),
        },
        Instant::now(),
    );
    let RCall::Draw(job) = o.render().calls.last().cloned().unwrap() else {
        panic!()
    };
    assert_eq!(job.display.as_deref(), Some(&[4u8, 5][..]));
}

#[test]
fn submissions_are_reported_before_the_shell_is_told() {
    use std::cell::RefCell;
    use std::rc::Rc;
    let mut r = Rig::shown();
    let seen = Rc::new(RefCell::new(Vec::new()));
    let log = seen.clone();
    r.o.on_submit(move |s| log.borrow_mut().push(*s));
    r.wheel(1.0, false);
    r.animate(u64::from(ZOOM_MS));
    let zoomed = seen.borrow().len();
    assert!(zoomed > 20, "动画的每一帧都登记：{zoomed}");
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((160, 150), PointerEvent::Move);
    let seen = seen.borrow();
    assert_eq!(seen.len(), zoomed + 1);
    assert_eq!(seen[zoomed].content, r.o.pins[&A].pin.rect());
    assert_eq!(Some(seen[zoomed].window), r.o.shell().window(A));
}

#[test]
fn missing_detach_and_partial_destroy_keep_the_last_host_alive() {
    let mut r = Rig::shown();
    r.o.render_event(RenderEvent::Detached { pin: A }, r.now);
    assert!(!r.o.is_empty());
    r.o.shell().hold_swaps(true);
    r.o.shell().stage(A, SCREEN);
    r.o.shell().swap(A);
    assert!(r.o.shell().swap_pending(A));
    r.o.shell().fail_next_slot(1);
    r.o.close("marker", Default::default());
    r.o.close("marker", Default::default());
    assert!(r.o.views(r.now).is_empty());
    assert!(r.o.shell().window(A).is_none());
    assert!(!r.o.shell().swap_pending(A));
    r.o.shell().finish_swaps();
    assert!(r.o.shell().pump().is_empty());
    assert_eq!(r.o.render().calls, [RCall::Detach(A)]);
    r.o.render().open.clear();
    r.o.retry_close("marker");
    assert_eq!(r.o.render().calls, [RCall::Detach(A), RCall::Detach(A)]);
    r.finish_render();
    assert!(!r.o.is_empty());
    assert!(r.o.take_effects().is_empty());
    assert_eq!(r.o.shell().destroy_attempts(), [1, 1]);
    r.o.render_event(RenderEvent::Detached { pin: A }, r.now);
    assert_eq!(r.o.shell().destroy_attempts(), [1, 1]);
    r.o.retry_close("marker");
    assert_eq!(r.o.shell().destroy_attempts(), [1, 2]);
    assert_eq!(r.o.take_effects(), [Effect::Closed("marker".into())]);
    assert!(r.o.is_empty());
    let mut fresh = Rig::shown();
    fresh.o.retry_close("marker");
    assert!(fresh.o.render().calls.is_empty());
    assert!(!fresh.o.is_empty());
}

#[test]
fn a_live_old_ticket_cannot_close_the_same_key_on_a_new_host() {
    let old = Arc::new(AtomicBool::new(false));
    let fresh = Arc::new(AtomicBool::new(false));
    let mut first = Orchestra::new(FakeShell::default(), FakeRender::default());
    let mut second = Orchestra::new(FakeShell::default(), FakeRender::default());
    for (host, ticket) in [(&mut first, &old), (&mut second, &fresh)] {
        host.open_owned(
            Frame::at_home(marker(), Look::default()),
            Instant::now(),
            Arc::downgrade(ticket),
            &BTreeSet::new(),
        )
        .unwrap();
        assert_eq!(host.id_of("marker"), Some(A));
    }
    old.store(true, Ordering::Release);
    for retry in [false, true] {
        second.close_owned("marker", &Arc::downgrade(&old), Trace::default(), retry);
    }
    assert!(!second.is_closing("marker"));
    assert!(second.take_effects().is_empty());
    first.close_owned("marker", &Arc::downgrade(&old), Trace::default(), false);
    assert!(first.is_closing("marker"));
    assert!(!second.is_closing("marker"));
    first.render_event(RenderEvent::Detached { pin: A }, Instant::now());
    let late = first.take_effects().pop().unwrap();
    let retired = first.effect_owner(&late).unwrap();
    assert!(retired.ptr_eq(&Arc::downgrade(&old)));
    assert!(!retired.ptr_eq(&Arc::downgrade(&fresh)));
    assert!(first.effect_owner(&late).is_none());
}

#[test]
fn cancelled_open_never_allocates_a_surface() {
    let owner = Arc::new(AtomicBool::new(true));
    let mut o = Orchestra::new(FakeShell::default(), FakeRender::default());
    o.open_owned(
        Frame::at_home(marker(), Look::default()),
        Instant::now(),
        Arc::downgrade(&owner),
        &BTreeSet::new(),
    )
    .unwrap();
    assert!(o.is_empty());
    let calls = o.shell().calls();
    assert!(calls.iter().all(|c| matches!(c, Call::Keys(_))));
    assert!(o.render().calls.is_empty());
    assert_eq!(o.take_effects(), [Effect::Cancelled("marker".into())]);
}

#[test]
fn rejected_detach_and_device_loss_do_not_authorize_destruction() {
    let mut r = Rig::shown();
    r.o.render().reject_detach = true;
    r.o.close("marker", Trace::default());
    r.o.render_event(RenderEvent::DeviceLost, r.now);
    r.o.render_event(RenderEvent::Detached { pin: A }, r.now);
    assert!(r.o.render().open.is_empty());
    assert!(r.shell_calls().is_empty());
    assert!(!r.o.is_empty());
    assert!(!r.o.pins[&A].detach_sent);
    r.o.render().reject_detach = false;
    r.o.retry_close("marker");
    assert!(r.o.pins[&A].detach_sent);
    r.finish_render();
    r.o.render_event(RenderEvent::Detached { pin: A }, r.now);
    assert!(r.o.is_empty());
    assert_eq!(r.shell_calls(), [Call::Close(A)]);
}

#[test]
fn partial_creation_retries_only_the_allocated_slot_without_detach() {
    let mut shell = FakeShell::default();
    shell.fail_second_creation();
    let mut o = Orchestra::new(shell, FakeRender::default());
    o.open(Frame::at_home(marker(), Look::default()), Instant::now())
        .unwrap();
    assert!(!o.is_empty());
    o.take_effects();
    o.shell().fail_next_slot(0);
    o.close("marker", Trace::default());
    assert!(o.take_effects().is_empty());
    assert!(!o.is_empty());
    o.close("marker", Trace::default());
    assert!(o.is_empty());
    assert_eq!(o.shell().destroy_attempts(), [2, 0]);
    assert!(o.render().calls.is_empty());
    assert_eq!(o.take_effects(), [Effect::Closed("marker".into())]);
}

impl Rig {
    fn shortcut(&self, key: Key) -> PinInput {
        PinInput::Key {
            pin: A,
            key,
            shift: false,
            repeat: false,
            trace: Trace::default(),
            stamp: self.o.menu_keys.stamp(self.now),
        }
    }
}

#[test]
fn a_menu_cycle_click_through_and_a_new_instance_invalidate_shortcuts() {
    let mut r = Rig::shown();
    let old = r.shortcut(Key::Escape);
    let menu = r.o.menu_keys.open();
    assert!(menu.activate());
    drop(menu);
    r.input(old);
    r.o.pins.get_mut(&A).unwrap().click_through = true;
    r.key(Key::Escape, false);
    r.o.pins.get_mut(&A).unwrap().click_through = false;
    let old = r.shortcut(Key::Escape);
    r.o.close("marker", Trace::default());
    r.finish_render();
    r.o.open(Frame::at_home(marker(), Look::default()), r.now)
        .unwrap();
    r.input(old);
    let effects = r.o.take_effects();
    assert!(
        !effects
            .iter()
            .any(|e| matches!(e, Effect::CloseRequested(..)))
    );
}

#[test]
fn incremental_publication_matches_full_frames_and_preserves_effects() {
    let (mut r, mut reference) = (Rig::shown(), Rig::shown());
    let mut frames = super::super::PublishedFrames::default();
    let mut batch = |step: fn(&mut Rig)| {
        step(&mut r);
        step(&mut reference);
        let mut count = 0;
        let update = r.o.publication(r.now, |_, id| {
            count += 1;
            Some(id.0 as isize)
        });
        frames.publish(update);
        // Receipt generations are process-global, so sample both views from this shell.
        let expected =
            r.o.views(r.now)
                .into_iter()
                .map(|v| (v.key.clone(), v))
                .collect();
        assert_eq!(frames.views, expected);
        assert_eq!(r.o.take_effects(), reference.o.take_effects());
        count
    };
    let opened = batch(|r| {
        for i in 1..100 {
            let mut pin = marker();
            pin.id = i.to_string();
            r.o.open(Frame::at_home(pin, Look::default()), r.now)
                .unwrap();
        }
        r.run();
        r.animate(1000);
    });
    assert_eq!(opened, 100);
    assert_eq!(batch(|_| {}), 0);
    assert_eq!(batch(|r| r.pointer((200, 300), PointerEvent::Move)), 0);
    assert_eq!(batch(|r| r.wheel(1.0, false)), 1);
    assert_eq!(batch(|r| r.now += Duration::from_millis(10)), 1);
    assert_eq!(batch(|r| r.animate(1000)), 100);
    batch(|r| {
        r.o.shell().fail_commit = true;
        let mut pin = r.o.pins[&A].pin.clone();
        pin.turn(kinshoko_core::desktop::Turn::RotateClockwise);
        r.frame(Frame::at_home(pin, Look::default()));
    });
    batch(|r| r.wait(300));
    batch(|r| {
        r.o.shell().fail_commit = false;
        let mut frame = Frame::at_home(marker(), Look::default());
        frame.look.veiled = true;
        r.frame(frame);
    });
    assert_eq!(batch(|r| r.o.close("marker", Default::default())), 1);
    batch(Rig::run);
    batch(|r| {
        r.o.open(Frame::at_home(marker(), Look::default()), r.now)
            .unwrap();
        r.run();
    });
    batch(|r| {
        r.o.input(
            PinInput::Swapped {
                pin: A,
                waited_ms: 1.0,
            },
            r.now,
        )
    });
    batch(|r| {
        r.o.shell().set_displays(vec![Display {
            id: "B".into(),
            rect: SCREEN,
            scale: 1.5,
            profile: None,
        }]);
        r.run();
    });
    batch(|r| r.o.render_event(RenderEvent::DeviceLost, r.now));
    batch(Rig::run);
}
