//! 应用壳推来的帧（#285）：贴边隐藏、菜单动作、遮蔽与设置、改引用。

use std::time::Duration;

use kinshoko_core::desktop::frame::{REVEAL_MS, SLIDE_MS, VEILED_SOURCE_PX};
use kinshoko_core::reference_groups::Desk;

use super::*;

impl Rig {
    /// 收到屏幕左边、只露 6 像素（贴边隐藏）。
    fn tuck(&mut self) -> ScreenRect {
        let home = self.o.pins[&A].pin.rect();
        let tucked = ScreenRect {
            x: 6 - home.width as i32,
            ..home
        };
        let f = Frame {
            content: tucked,
            click_through: true,
            ..self.home_frame(PinMotion::Slide)
        };
        self.frame(f);
        tucked
    }
}

#[test]
fn edge_hide_slides_over_slide_ms_and_lets_clicks_through() {
    let mut r = Rig::shown();
    let home = r.o.pins[&A].pin.rect();
    let tucked = r.tuck();
    assert!(r.o.shell().click_through(A));
    assert_eq!(r.o.shown(A, r.now), home, "从原位滑走");
    r.animate(u64::from(SLIDE_MS) / 2);
    let mid = r.o.shown(A, r.now);
    assert!(mid.x < home.x && mid.x > tucked.x);
    r.animate(u64::from(SLIDE_MS) / 2);
    assert_eq!(r.o.shown(A, r.now), tucked);
    assert_eq!(r.o.pins[&A].pin.rect(), home, "原位不变");

    // 再按一次回到原位。
    let back = r.home_frame(PinMotion::Slide);
    r.frame(back);
    assert!(!r.o.shell().click_through(A));
    r.animate(u64::from(SLIDE_MS));
    assert_eq!(r.o.shown(A, r.now), home);
}

#[test]
fn dragging_after_a_peek_exactly_at_home_releases_once_before_saving() {
    let mut r = Rig::shown();
    let mut edge = r.home_frame(PinMotion::Jump);
    edge.pin.placement.x = 0;
    edge.content = edge.pin.rect();
    r.frame(edge);
    r.tuck();
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let mut peek = r.home_frame(PinMotion::Slide);
    peek.peeking = true;
    r.frame(peek);
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let mut refresh = r.home_frame(PinMotion::Jump);
    refresh.geometry = false;
    r.frame(refresh);
    r.o.take_effects();
    r.pointer((50, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((150, 160), PointerEvent::Move);
    r.pointer((200, 170), PointerEvent::Move);
    r.pointer((200, 170), PointerEvent::Up(PointerButton::Primary));
    let effects = r.o.take_effects();
    assert_eq!(effects[0], Effect::Released("marker".into()));
    assert_eq!(
        effects
            .iter()
            .filter(|e| matches!(e, Effect::Released(_)))
            .count(),
        1
    );
    assert!(matches!(&effects[1], Effect::Saved(save) if save.dragged));
    assert_eq!(r.o.pins[&A].pin.placement.x, 150);
    assert!(!r.o.pins[&A].tucked);
}

#[test]
fn dragging_a_peeking_pin_releases_it_from_where_it_is() {
    let mut r = Rig::shown();
    let tucked = r.tuck();
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    // 滑出（应用壳轮询光标）：不再穿透。
    let peek = ScreenRect { x: 0, ..tucked };
    let f = Frame {
        content: peek,
        peeking: true,
        ..r.home_frame(PinMotion::Slide)
    };
    r.frame(f);
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    r.o.take_effects();
    r.pointer(
        (20, peek.y + 20),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.pointer((50, peek.y + 30), PointerEvent::Move);
    let effects = r.o.take_effects();
    assert_eq!(effects[0], Effect::Released("marker".into()));
    let pin = &r.o.pins[&A].pin;
    assert_eq!((pin.placement.x, pin.placement.y), (30, peek.y + 10));
    assert!(
        matches!(&effects[1], Effect::Saved(p) if p.placement == Some(pin.placement) && p.opacity.is_none())
    );
    assert!(!r.o.pins[&A].tucked);
}

#[test]
fn ctrl_wheel_on_a_tucked_pin_keeps_it_tucked() {
    let mut r = Rig::shown();
    let tucked = r.tuck();
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    r.wheel(-1.0, true);
    assert!(r.o.pins[&A].tucked);
    assert_eq!(r.o.shown(A, r.now), tucked);
    assert!(
        !r.o.take_effects()
            .contains(&Effect::Released("marker".into()))
    );
}

#[test]
fn a_refresh_during_a_gesture_keeps_the_local_geometry() {
    let mut r = Rig::shown();
    let stale = r.home_frame(PinMotion::Jump);
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((190, 170), PointerEvent::Move);
    let moved = r.o.pins[&A].pin.placement;
    let mut f = stale;
    f.geometry = false;
    f.pin.opacity = 0.5;
    f.look.edge_contrast = true;
    r.frame(f);
    let live = &r.o.pins[&A];
    assert_eq!(live.pin.placement, moved, "应用壳那边的保存还没落地");
    assert_eq!(live.pin.opacity, 0.5);
    let last = r.draws().pop().expect("外观变了要重画");
    assert!(last.ring);
}

#[test]
fn a_menu_turn_swaps_the_window_at_once() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.pin.turn(kinshoko_core::desktop::Turn::RotateClockwise);
    f.content = f.pin.rect();
    r.frame(f.clone());
    assert_eq!(r.o.shown(A, r.now), f.content);
    let calls = r.shell_calls();
    assert!(
        matches!(calls.as_slice(), [Call::Stage(A, _), Call::Swap(A)]),
        "{calls:?}"
    );
    assert_eq!(r.draws().last().unwrap().state.placement.rotation, 1);
}

#[test]
fn a_veiled_pin_loads_the_64px_derivative_and_draws_veiled() {
    let shell = FakeShell::new(vec![Display {
        id: "A".into(),
        rect: SCREEN,
        scale: 1.5,
        profile: None,
    }]);
    let mut o: O = Orchestra::new(shell, FakeRender::default());
    let look = Look {
        veiled: true,
        ..Look::default()
    };
    o.open(Frame::at_home(marker(), look), Instant::now())
        .unwrap();
    let size = SourceSize::Width(VEILED_SOURCE_PX);
    assert_eq!(o.render().calls[1], RCall::Load(A, size));
    o.render_event(RenderEvent::Loaded { pin: A, size }, Instant::now());
    let RCall::Draw(job) = o.render().calls.last().cloned().unwrap() else {
        panic!("应当画第一帧")
    };
    assert_eq!((job.veil, job.display_scale), (1.0, 1.5));
}

#[test]
fn turning_safe_mode_on_veils_at_once_and_swaps_to_the_small_source() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.look.veiled = true;
    r.frame(f);
    let calls = std::mem::take(&mut r.o.render().calls);
    assert!(calls.contains(&RCall::Load(A, SourceSize::Width(VEILED_SOURCE_PX))));
    let RCall::Draw(job) = calls.last().unwrap() else {
        panic!("{calls:?}")
    };
    assert_eq!(job.veil, 1.0);
}

#[test]
fn revealing_waits_for_the_clear_source_then_fades_over_reveal_ms() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.look.veiled = true;
    r.frame(f.clone());
    r.draws();
    f.look.veiled = false;
    // 渲染层先不回报：清晰的源图还在路上。
    r.o.frame(f, r.now);
    let open = std::mem::take(&mut r.o.render().open);
    let draws: Vec<f32> = open
        .iter()
        .filter_map(|c| match c {
            RCall::Draw(j) => Some(j.veil),
            _ => None,
        })
        .collect();
    assert!(draws.iter().all(|v| *v == 1.0), "{draws:?}");
    assert!(open.contains(&RCall::Load(A, SourceSize::Width(500))));
    r.o.render().open = open;
    r.run();
    r.draws();
    r.animate(u64::from(REVEAL_MS) / 2);
    let mid = r.draws().last().unwrap().veil;
    assert!(mid > 0.0 && mid < 1.0, "{mid}");
    r.animate(u64::from(REVEAL_MS) / 2);
    assert_eq!(r.draws().last().unwrap().veil, 0.0);
    r.animate(40);
    assert_eq!(r.draws(), [], "淡出完了不再重画");
}

#[test]
fn collecting_a_capture_switches_the_source() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.pin.content = PinContent::Reference {
        library_id: "lib".into(),
        image_id: "other".into(),
        source_width: 2000,
        source_height: 3000,
    };
    r.o.frame(f.clone(), r.now);
    // 同尺寸重画先完成：排版可用这个位置，裁切还要等新源图。
    let load = r.o.render().open.remove(0);
    assert_eq!(load, RCall::Load(A, SourceSize::Width(500)));
    r.run();
    let waiting = &r.o.views(r.now)[0];
    assert!(waiting.layout_ready);
    assert!(waiting.presented.is_none());
    r.o.render().open.push(load);
    r.run();
    let view = &r.o.views(r.now)[0];
    let (_, presented) = view.presented.as_ref().unwrap();
    assert_eq!(presented.content, f.pin.content);
}

#[test]
fn frames_for_unknown_pins_are_ignored() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.pin.id = "gone".into();
    r.frame(f);
    assert_eq!(r.draws(), []);
    assert_eq!(r.shell_calls(), []);
}

#[test]
fn a_menu_turn_right_after_a_gesture_is_shown() {
    let mut r = Rig::shown();
    r.wheel(1.0, false);
    // 收尾之前从菜单旋转：应用壳改了几何的帧不能被当成刷新丢掉。
    let mut f = r.home_frame(PinMotion::Jump);
    f.pin.turn(kinshoko_core::desktop::Turn::RotateClockwise);
    f.content = f.pin.rect();
    r.frame(f);
    assert_eq!(r.o.pins[&A].pin.placement.rotation, 1);
}

#[test]
fn an_appearance_refresh_never_moves_the_pin() {
    let mut r = Rig::shown();
    let mut stale = r.home_frame(PinMotion::Jump);
    stale.geometry = false;
    r.key(Key::Letter('R'), false);
    r.animate(SETTLE_MS * 2);
    r.frame(stale);
    assert_eq!(
        r.o.pins[&A].pin.placement.rotation, 1,
        "应用壳的保存还没落地"
    );
}

#[test]
fn a_refresh_while_the_clear_source_loads_keeps_the_veil() {
    let mut r = Rig::shown();
    let mut f = r.home_frame(PinMotion::Jump);
    f.look.veiled = true;
    r.frame(f.clone());
    f.look.veiled = false;
    r.o.frame(f.clone(), r.now);
    // 清晰的源图还在路上时又来一次刷新（设置变了）。
    f.geometry = false;
    f.look.edge_contrast = true;
    r.o.frame(f, r.now);
    let open = std::mem::take(&mut r.o.render().open);
    let load = open
        .iter()
        .position(|c| matches!(c, RCall::Load(..)))
        .unwrap();
    // 先只画路上的那几帧（都还遮蔽着），再交图。
    r.now += Duration::from_millis(u64::from(REVEAL_MS));
    for c in &open[..load] {
        if let RCall::Draw(j) = c {
            r.o.render_event(
                RenderEvent::Drawn {
                    pin: j.pin,
                    result: Ok(None),
                },
                r.now,
            );
        }
    }
    r.o.tick(r.now);
    let veils: Vec<f32> =
        r.o.render()
            .open
            .iter()
            .filter_map(|c| match c {
                RCall::Draw(j) => Some(j.veil),
                _ => None,
            })
            .collect();
    assert!(veils.iter().all(|v| *v == 1.0), "{veils:?}");
}

#[test]
fn grabbing_a_pin_mid_slide_drags_it_from_where_it_is_seen() {
    let mut r = Rig::shown();
    let tucked = r.tuck();
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let f = Frame {
        content: ScreenRect { x: 0, ..tucked },
        peeking: true,
        ..r.home_frame(PinMotion::Slide)
    };
    r.frame(f);
    r.animate(48);
    let seen = r.o.shown(A, r.now);
    let at = (seen.x + seen.width as i32 - 10, seen.y + 20);
    r.pointer(at, PointerEvent::Down(PointerButton::Primary));
    r.pointer((at.0 + 1, at.1), PointerEvent::Move);
    assert_eq!(r.o.shown(A, r.now).x, seen.x + 1, "抓住的点留在指针下");
}

#[test]
fn views_keep_the_visible_geometry_during_a_slide_and_allow_capture_on_peek() {
    let mut r = Rig::shown();
    let view = &r.o.views(r.now)[0];
    assert_eq!(view.key, "marker");
    assert_eq!(view.id, A);
    assert_eq!(view.content, marker().rect());
    assert_eq!(Some(view.window), r.o.shell().window(A));
    assert!(view.layout_ready && !view.click_through);
    let (generation, pin) = view.presented.as_ref().unwrap();
    assert_eq!(pin, &marker());

    r.tuck();
    r.animate(u64::from(SLIDE_MS) / 2);
    let mid = &r.o.views(r.now)[0];
    assert!(mid.presented.is_none() && !mid.layout_ready && mid.click_through);
    assert_eq!(mid.content, r.o.shown(A, r.now));
    r.animate(u64::from(SLIDE_MS) / 2 + SETTLE_MS);
    let tucked = &r.o.views(r.now)[0];
    assert!(tucked.click_through && !tucked.layout_ready);

    let mut peek = r.home_frame(PinMotion::Slide);
    peek.content.x = 0;
    peek.peeking = true;
    r.frame(peek);
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let visible = &r.o.views(r.now)[0];
    assert!(!visible.click_through && !visible.layout_ready);
    let (new_generation, pin) = visible.presented.as_ref().unwrap();
    assert_ne!(new_generation, generation);
    let left = ScreenRect {
        x: 0,
        y: 100,
        width: 250,
        height: 750,
    };
    let crop = pin.reference_region(visible.content, left).unwrap();
    assert_eq!((crop.x, crop.width), (0, 1000));
}

#[test]
fn removing_a_display_withdraws_the_frame_until_redrawn_at_the_new_scale() {
    let mut r = Rig::shown();
    let old = r.o.views(r.now)[0].presented.as_ref().unwrap().0;
    let mut other = Display {
        id: "other".into(),
        rect: ScreenRect { x: 2560, ..SCREEN },
        scale: 1.5,
        profile: None,
    };
    r.o.shell().set_displays(vec![other.clone()]);
    r.run();
    assert!(r.o.views(r.now).is_empty());
    other.rect = SCREEN;
    r.o.shell().set_displays(vec![other]);
    r.o.pump(r.now);
    assert!(r.o.views(r.now).is_empty());
    r.run();
    let view = &r.o.views(r.now)[0];
    assert!(view.layout_ready);
    assert_eq!(view.content, marker().rect());
    assert_ne!(view.presented.as_ref().unwrap().0, old);
    assert_eq!(r.draws().last().unwrap().display_scale, 1.5);
}

const OFFER: uuid::Uuid = uuid::Uuid::from_u128(1);

fn open_layout(pins: &[SavedPin]) -> (Rig, [Arc<AtomicBool>; 2]) {
    let shell = FakeShell::new(vec![Display {
        id: "A".into(),
        rect: SCREEN,
        scale: 1.0,
        profile: None,
    }]);
    let mut r = Rig {
        o: Orchestra::new(shell, FakeRender::default()),
        now: Instant::now(),
    };
    let owners = [(); 2].map(|_| Arc::new(AtomicBool::new(false)));
    let above = BTreeSet::new();
    for (pin, owner) in pins.iter().zip(&owners) {
        let frame = Frame::at_home(pin.clone(), Look::default());
        let ticket = Arc::downgrade(owner);
        r.o.open_owned(frame, r.now, ticket, &above).unwrap();
    }
    r.finish_render();
    r.animate(u64::from(kinshoko_core::desktop::frame::APPEAR_MS));
    r.o.take_effects();
    (r, owners)
}

fn edge_layout_pair() -> (Rig, [Arc<AtomicBool>; 2], Vec<SavedPin>, Vec<SavedPin>) {
    let mut second = marker();
    second.id = "second".into();
    second.placement.x = 900;
    let original = vec![marker(), second];
    let (r, owners) = open_layout(&original);
    let mut placed = original.clone();
    for (i, p) in placed.iter_mut().enumerate() {
        p.placement.x = 2200;
        p.placement.y = 30 + i as i32 * 460;
        p.placement.scale = 0.13;
    }
    (r, owners, original, placed)
}

#[test]
fn edge_layout_waits_for_presentation_and_reverses_without_writing_as_a_gesture() {
    let (mut r, owners, original, placed) = edge_layout_pair();
    let tickets = owners.each_ref().map(Arc::downgrade);
    assert!(r.o.place_layout(OFFER, &original, &placed, r.now));
    let moving = r.o.views(r.now);
    assert_eq!(moving.len(), 2);
    assert!(moving.iter().all(|v| !v.layout_ready));
    r.run();
    r.animate(SETTLE_MS + 4);
    let settled = r.o.views(r.now);
    assert_eq!(settled.len(), 2);
    assert!(settled.iter().all(|v| v.layout_ready));
    assert_eq!(r.o.shown(A, r.now), placed[0].rect());
    assert!(
        !r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::Saved(_)))
    );
    r.o.recover_layout(OFFER, &original, &placed, &tickets, r.now);
    r.run();
    r.animate(SETTLE_MS + 4);
    let settled = r.o.views(r.now);
    assert_eq!(settled.len(), 2);
    assert!(settled.iter().all(|v| v.layout_ready));
    for before in original {
        let id = r.o.id_of(&before.id).unwrap();
        assert_eq!(r.o.shown(id, r.now), before.rect());
    }
}

#[test]
fn edge_layout_recovery_rejects_an_old_offer_and_late_swap_receipts() {
    let (mut r, owners, original, placed) = edge_layout_pair();
    let tickets = owners.each_ref().map(Arc::downgrade);
    let restore = uuid::Uuid::from_u128(2);
    let latest = uuid::Uuid::from_u128(3);
    assert!(r.o.place_layout(OFFER, &original, &placed, r.now));
    r.finish_render();
    let wakes = r.o.shell().pump();
    assert_eq!(wakes.len(), 2);
    for wake in &wakes {
        r.o.input(wake.clone(), r.now);
    }
    r.wait(SETTLE_MS);
    assert!(r.o.place_layout(restore, &placed, &original, r.now));
    r.run();
    r.wait(SETTLE_MS);
    assert!(r.o.place_layout(latest, &original, &placed, r.now));
    r.run();
    r.wait(SETTLE_MS);

    // Same windows and targets. Neither a refresh nor a DPI change is a drag.
    let mut refresh = Frame::at_home(original[0].clone(), Look::default());
    refresh.geometry = false;
    refresh.look.dark = true;
    r.frame(refresh);
    r.o.shell().set_displays(vec![Display {
        id: "A".into(),
        rect: SCREEN,
        scale: 1.5,
        profile: None,
    }]);
    r.run();
    r.o.recover_layout(OFFER, &original, &placed, &tickets, r.now);
    assert!(r.o.views(r.now).iter().all(|v| v.layout_ready));
    for pin in &placed {
        let id = r.o.id_of(&pin.id).unwrap();
        assert_eq!(r.o.shell().window(id), window_for(pin.rect(), &[SCREEN]));
    }

    r.o.recover_layout(latest, &original, &placed, &tickets, r.now);
    r.finish_render();
    for wake in wakes {
        r.o.input(wake, r.now);
    }
    assert!(r.o.shell().swap_pending(A));
    for view in r.o.views(r.now) {
        assert!(!view.layout_ready);
        assert_eq!(Some(view.window), r.o.shell().window(view.id));
    }
    r.run();
    r.wait(SETTLE_MS);
    for pin in &original {
        let id = r.o.id_of(&pin.id).unwrap();
        assert_eq!(r.o.shell().window(id), window_for(pin.rect(), &[SCREEN]));
    }
}

#[test]
fn edge_layout_checks_every_live_owner_before_changing_any_window() {
    for changed in 0..7 {
        let (mut r, _owners, original, placed) = edge_layout_pair();
        let id = r.o.id_of("second").unwrap();
        let live = r.o.live(id).unwrap();
        match changed {
            0 => live.look.veiled = true,
            1 => live.placeholder = true,
            2 => live.pin.locked = true,
            3 => live.tucked = true,
            4 => live.gesture_until = Some(r.now + Duration::from_secs(1)),
            5 => live.pin.placement.x += 1,
            _ => {
                r.o.close("second", Trace::default());
                assert!(r.o.views(r.now).iter().all(|v| v.id != id));
            }
        }
        assert!(!r.o.place_layout(OFFER, &original, &placed, r.now));
        assert_eq!(r.o.pins[&A].pin, original[0]);
    }
}

#[test]
fn edge_layout_failure_recovery_does_not_move_a_pin_the_artist_just_edited() {
    let (mut r, owners, original, placed) = edge_layout_pair();
    let tickets = owners.each_ref().map(Arc::downgrade);
    assert!(r.o.place_layout(OFFER, &original, &placed, r.now));
    r.run();
    r.animate(SETTLE_MS + 4);
    let mut edited = placed[0].clone();
    edited.placement.x -= 150;
    r.frame(Frame::at_home(edited.clone(), Look::default()));
    r.o.recover_layout(OFFER, &original, &placed, &tickets, r.now);
    r.run();
    r.animate(SETTLE_MS + 4);
    assert_eq!(r.o.shown(A, r.now), edited.rect());
    assert_eq!(
        r.o.shown(r.o.id_of("second").unwrap(), r.now),
        original[1].rect()
    );
}

#[test]
fn edge_layout_recovery_keeps_a_manual_turn_and_moves_the_veiled_neighbor() {
    let (mut r, owners, original, placed) = edge_layout_pair();
    let tickets = owners.each_ref().map(Arc::downgrade);
    assert!(r.o.place_layout(OFFER, &original, &placed, r.now));
    r.run();
    r.wait(SETTLE_MS);
    r.key(Key::Letter('H'), false);
    r.key(Key::Letter('H'), false);
    r.wait(SETTLE_MS);
    let current = r.o.views(r.now)[0].presented.clone().unwrap().1;
    assert_eq!(current, placed[0]);
    let mut veil = Frame::at_home(placed[1].clone(), Look::default());
    veil.geometry = false;
    veil.look.veiled = true;
    r.frame(veil);

    r.o.recover_layout(OFFER, &original, &placed, &tickets, r.now);
    r.run();
    r.wait(SETTLE_MS);
    let b = r.o.id_of("second").unwrap();
    assert_eq!(
        r.o.shell().window(A),
        window_for(placed[0].rect(), &[SCREEN])
    );
    assert_eq!(
        r.o.shell().window(b),
        window_for(original[1].rect(), &[SCREEN])
    );
    let views = r.o.views(r.now);
    let neighbor = views.iter().find(|v| v.id == b).unwrap();
    assert!(!neighbor.layout_ready && neighbor.presented.is_none());
}

fn drag_left_pin(r: &mut Rig, desk: &mut Desk, stops: &[(i32, i32)]) {
    assert_eq!(r.o.shell().pointer_target(60, 60), Some(A));
    r.pointer((60, 60), PointerEvent::Down(PointerButton::Primary));
    for &at in stops {
        r.pointer(at, PointerEvent::Move);
    }
    let end = *stops.last().unwrap();
    r.pointer(end, PointerEvent::Up(PointerButton::Primary));
    let mut writes = 0;
    for effect in r.o.take_effects() {
        match effect {
            Effect::Raised(pin) => {
                desk.raise_pin(&pin);
            }
            Effect::Saved(save) => {
                assert_eq!(save.pin, "marker");
                assert_ne!(save.placement, Some(desk.pins()[0].placement));
                desk.edit(&save.pin, |pin| save.apply_to(pin)).unwrap();
                writes += 1;
            }
            other => panic!("{other:?}"),
        }
    }
    assert_eq!(writes, stops.len());
    r.wait(SETTLE_MS);
}

fn recover_second_left_layout(drag_back: bool) {
    use kinshoko_core::desktop::CaptureHistory;
    use kinshoko_core::reference_groups::{LayoutAction, LayoutDisplay, ReferenceGroups};

    let dir = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&dir.path().join("reference-groups")).unwrap();
    let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let mut desk = Desk::open(dir.path(), groups.clone(), &mut history).unwrap();
    let mut second = marker();
    second.id = "second".into();
    assert!(second.move_to(900, 100));
    desk.pin(marker(), &mut history).unwrap();
    desk.pin(second, &mut history).unwrap();
    let group = desk.group().unwrap().id.clone();
    let display = LayoutDisplay {
        id: "A".into(),
        bounds: SCREEN,
        work: SCREEN,
        scale: 1.0,
    };
    let first = desk.edge_layout(&group, &display).unwrap();
    let committed = desk.commit_edge_layout(&first, LayoutAction::Left, &display);
    assert!(committed.unwrap());

    let (mut r, owners) = open_layout(desk.pins());

    drag_left_pin(&mut r, &mut desk, &[(660, 60)]);
    let offer = desk.edge_layout(&group, &display).unwrap();
    let target = offer.targets(LayoutAction::Left).unwrap();
    let before = offer.current();
    assert_ne!(before[0], target[0]);
    assert_eq!(before[1], target[1]);
    let b = r.o.id_of("second").unwrap();
    let old_b = r.o.shell().presented(b).unwrap();
    assert!(r.o.place_layout(OFFER, before, &target, r.now));
    for call in std::mem::take(&mut r.o.render().open) {
        let RCall::Draw(job) = call else {
            panic!("{call:?}")
        };
        let pin = job.pin;
        let result = if pin == b {
            assert_eq!(Some(job.window), r.o.shell().window(b));
            Err("draw".into())
        } else {
            Ok(None)
        };
        r.o.render_event(RenderEvent::Drawn { pin, result }, r.now);
    }
    r.wait(SETTLE_MS);
    let effects = r.o.take_effects();
    assert!(matches!(effects.as_slice(), [Effect::Warn(_, e)] if e == "draw"));
    let placed = r.o.shell().presented(A).unwrap();
    if drag_back {
        drag_left_pin(&mut r, &mut desk, &[(360, 60), (60, 60)]);
        assert_eq!(desk.pins(), target);
    }
    // Only the rig clock advances. The worker would still be missing B at 2 s.
    let elapsed = if drag_back { 2 * SETTLE_MS } else { SETTLE_MS };
    r.wait(2_000 - elapsed);
    let views = r.o.views(r.now);
    let a = views.iter().find(|v| v.id == A).unwrap();
    let failed = views.iter().find(|v| v.id == b).unwrap();
    assert!(a.layout_ready);
    assert_eq!(a.presented, Some((placed.generation, target[0].clone())));
    assert_eq!(r.o.shell().presented(b), Some(old_b));
    assert!(!failed.layout_ready && failed.presented.is_none());

    let tickets = owners.each_ref().map(Arc::downgrade);
    for (pin, owner) in target.iter().zip(&tickets) {
        assert!(r.o.layout_owner(&pin.id, owner));
    }
    let order = r.o.shell().order().to_vec();
    r.o.recover_layout(OFFER, before, &target, &tickets, r.now);
    let pending = r.o.views(r.now);
    let b_view = pending.iter().find(|v| v.id == b).unwrap();
    assert!(!b_view.layout_ready && b_view.presented.is_none());
    r.run();
    r.wait(SETTLE_MS);
    assert!(r.o.take_effects().is_empty());
    assert!(r.o.views(r.now).iter().all(|v| v.layout_ready));
    assert_ne!(r.o.shell().presented(b).unwrap(), old_b);
    assert_eq!(r.o.shell().order(), order);
    assert_eq!(desk.pins(), if drag_back { &target } else { before });
    let expected_b = window_for(desk.pins()[1].rect(), &[SCREEN]);
    assert_eq!(r.o.shell().window(b), expected_b);
    desk.flush().unwrap();
    let saved = groups.get(&group).unwrap();
    assert_eq!(saved.members[0].placement, desk.pins()[0].placement);
    assert_eq!(saved.members[1].placement, desk.pins()[1].placement);
    assert_eq!(
        r.o.shell().window(A),
        window_for(desk.pins()[0].rect(), &[SCREEN]),
        "recovery must leave A at its saved placement"
    );
}

#[test]
fn edge_layout_recovery_respects_a_drag_back_to_the_target() {
    recover_second_left_layout(true);
}

#[test]
fn edge_layout_recovery_restores_an_untouched_pin() {
    recover_second_left_layout(false);
}

#[test]
fn late_clear_frame_cannot_unveil_a_newer_frame_or_a_reopened_pin() {
    use std::sync::Barrier;
    for reopen in [false, true] {
        let mut r = Rig::shown();
        let ready = Barrier::new(2);
        let release = Barrier::new(2);
        std::thread::scope(|scope| {
            let old = scope.spawn(|| {
                let mut frame = Frame::at_home(marker(), Look::default());
                frame.look.version = Look::next_version();
                ready.wait();
                release.wait();
                frame
            });
            ready.wait();
            if reopen {
                r.o.close("marker", Trace::default());
                r.run();
            }
            let mut new = Frame::at_home(marker(), Look::default());
            new.look.version = Look::next_version();
            new.look.veiled = true;
            if reopen {
                r.o.open(new, r.now).unwrap();
            } else {
                r.o.frame(new, r.now);
            }
            release.wait();
            r.frame(old.join().unwrap());
            let view = &r.o.views(r.now)[0];
            assert!(view.presented.is_none() && !view.layout_ready);
            let live = &r.o.pins[&r.o.id_of("marker").unwrap()];
            assert!(live.look.veiled);
            assert_eq!(live.reveal, Reveal::Idle);
            assert_eq!(live.requested, SourceSize::Width(VEILED_SOURCE_PX));
        });
    }
}

#[test]
fn unregister_replaces_pixels_and_rejects_late_reads_until_a_fresh_load() {
    let mut r = Rig::shown();
    let mut missing = r.home_frame(PinMotion::Jump);
    missing.look.unavailable = Some("offline".into());
    let size = r.o.pins[&A].requested;
    r.frame(missing);
    assert!(r.draws().last().unwrap().placeholder);
    r.o.render_event(RenderEvent::Loaded { pin: A, size }, r.now);
    r.o.render_event(
        RenderEvent::LoadFailed {
            pin: A,
            reason: "late".into(),
        },
        r.now,
    );
    let unavailable = &r.o.views(r.now)[0];
    assert!(unavailable.presented.is_none() && !unavailable.layout_ready);
    assert!(r.o.pins[&A].placeholder);
    assert!(r.draws().is_empty());
    assert!(r.o.take_effects().is_empty());
    let restored = r.home_frame(PinMotion::Jump);
    r.o.frame(restored, r.now);
    assert!(r.o.pins[&A].placeholder && r.o.pins[&A].loading);
    assert!(r.o.render().calls.contains(&RCall::Load(A, size)));
    r.run();
    assert!(!r.draws().last().unwrap().placeholder);
    let restored = &r.o.views(r.now)[0];
    assert!(restored.presented.is_some() && restored.layout_ready);
}

#[test]
fn a_refresh_before_host_creation_supersedes_the_opening_snapshot() {
    use crate::desktop::pins::native::{begin_open, queue_if_opening, take_opening};

    let mut pin = marker();
    pin.id = "opening".into();
    let old = begin_open(&pin.id);
    let mut stale = Frame::at_home(pin.clone(), Look::default());
    stale.look.version = Look::next_version();
    let current = begin_open(&pin.id);
    let mut refresh = stale.clone();
    refresh.look.version = Look::next_version();
    refresh.look.veiled = true;
    assert!(queue_if_opening(refresh.clone()).is_none());
    assert!(queue_if_opening(stale).is_none());
    assert!(take_opening(&pin.id, old).is_none());
    assert_eq!(
        take_opening(&pin.id, current).unwrap().latest,
        Some(refresh)
    );
}

#[test]
fn appearance_refresh_does_not_consume_pending_geometry_or_restore_old_pixels() {
    let mut r = Rig::shown();
    let mut turn = r.home_frame(PinMotion::Jump);
    turn.look.version = Look::next_version();
    turn.pin.placement.rotation = 1;
    turn.content = turn.pin.rect();
    turn.content.x = -400;
    turn.click_through = true;
    let mut refresh = r.home_frame(PinMotion::Jump);
    refresh.geometry = false;
    refresh.look.version = Look::next_version();
    refresh.look.veiled = true;
    refresh.pin.opacity = 0.5;
    r.frame(refresh);
    r.frame(turn.clone());
    let live = &r.o.pins[&A];
    assert_eq!(live.target, turn.content);
    assert_eq!(live.pin.placement.rotation, 1);
    assert!(live.click_through && live.look.veiled);
    assert_eq!(live.pin.opacity, 0.5);
    assert_eq!(live.reveal, Reveal::Idle);
    let mut home = r.home_frame(PinMotion::Jump);
    home.look.version = Look::next_version();
    home.look.veiled = true;
    r.frame(home);
    r.frame(turn);
    assert!(!r.o.pins[&A].click_through);
}

#[test]
fn edge_slides_and_peeks_stay_on_the_home_monitor_at_all_four_seams() {
    let owner = ScreenRect {
        x: -300,
        y: -100,
        width: 1600,
        height: 1200,
    };
    for (dx, dy, x, y, peek_x, peek_y) in [
        (-1600, 0, -794, 100, -300, 100),
        (1600, 0, 1294, 100, 800, 100),
        (0, -1200, 100, -844, 100, -100),
        (0, 1200, 100, 1094, 100, 350),
    ] {
        let neighbour = ScreenRect {
            x: owner.x + dx,
            y: owner.y + dy,
            ..owner
        };
        let mut r = Rig::shown_on(vec![
            Display {
                id: "owner".into(),
                rect: owner,
                scale: 1.0,
                profile: None,
            },
            Display {
                id: "other".into(),
                rect: neighbour,
                scale: 1.5,
                profile: None,
            },
        ]);
        let home = r.o.pins[&A].pin.rect();
        let hidden = ScreenRect { x, y, ..home };
        let peek = ScreenRect {
            x: peek_x,
            y: peek_y,
            ..home
        };
        for (content, click_through) in
            [(hidden, true), (peek, false), (hidden, true), (home, false)]
        {
            r.frame(Frame {
                content,
                click_through,
                peeking: content == peek,
                ..r.home_frame(PinMotion::Slide)
            });
            r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
            let view = &r.o.views(r.now)[0];
            assert_eq!(view.content, content);
            assert_eq!(view.layout_ready, content == home);
            assert_eq!(r.o.pins[&A].drawn, content);
            let window = view.window;
            assert_eq!(Some(window), window_for(content, &[owner]));
            if click_through {
                let visible = window.intersect(&content).unwrap();
                assert_eq!(visible.width.min(visible.height), 6);
            }
            for call in r.o.render().calls.drain(..) {
                if let RCall::Draw(job) = call {
                    assert!(owner.contains(&job.window), "{:?}", job.window);
                    assert_eq!(job.display_scale, 1.0);
                }
            }
        }
        assert!(!r.o.pins[&A].tucked);
    }
}

#[test]
fn staggered_drag_redraws_only_when_the_profile_or_dpi_changes() {
    for (profile, scale) in [(2, 1.0), (1, 1.5), (2, 1.5), (1, 1.0)] {
        let mut r = Rig::shown_on(vec![
            Display {
                id: "right".into(),
                rect: ScreenRect {
                    x: 400,
                    y: 500,
                    ..SCREEN
                },
                scale,
                profile: Some(vec![profile]),
            },
            Display {
                id: "left".into(),
                rect: ScreenRect {
                    width: 400,
                    ..SCREEN
                },
                scale: 1.0,
                profile: Some(vec![1]),
            },
        ]);
        let mut frame = r.home_frame(PinMotion::Jump);
        frame.look.veiled = true;
        frame.look.edge_contrast = true;
        r.frame(frame);
        let home = r.o.pins[&A].drawn;
        let lock = r.o.pins[&A].drawn_lock.unwrap();
        r.draws();

        r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
        // Centre (450, 475) is in the gap. The top left still belongs to the left screen.
        r.pointer((250, 150), PointerEvent::Move);
        assert!(r.draws().is_empty());

        // Centre (450, 500) just reached the right screen. No tick or release.
        r.pointer((250, 175), PointerEvent::Move);
        let draws = r.draws();
        assert_eq!(draws.len(), usize::from(profile != 1 || scale != 1.0));
        if let Some(job) = draws.first() {
            assert_eq!(job.display.as_deref(), Some(&[profile][..]));
            assert_eq!(job.display_scale, scale);
            assert!(job.ring && job.caption.lock);
        }
        assert_eq!(
            r.o.pins[&A].drawn,
            ScreenRect {
                x: 200,
                y: 125,
                ..home
            }
        );
        let new_lock = r.o.pins[&A].drawn_lock.unwrap();
        assert_eq!(new_lock.width > lock.width, scale > 1.0);
        r.pointer((260, 175), PointerEvent::Move);
        assert!(r.draws().is_empty());
    }
}

#[test]
fn a_staggered_neighbour_listed_first_cannot_steal_the_sliver() {
    let owner = ScreenRect {
        x: 0,
        y: 0,
        width: 200,
        height: 900,
    };
    let other = ScreenRect {
        x: 200,
        y: 500,
        width: 1000,
        height: 1000,
    };
    let mut r = Rig::shown_on(vec![
        Display {
            id: "other".into(),
            rect: other,
            scale: 1.5,
            profile: Some(vec![2]),
        },
        Display {
            id: "owner".into(),
            rect: owner,
            scale: 1.0,
            profile: Some(vec![1]),
        },
    ]);
    assert_eq!(r.o.pins[&A].profile.as_deref(), Some(&[1][..]));
    let home = r.o.pins[&A].pin.rect();
    let hidden = ScreenRect { x: 194, ..home };
    r.frame(Frame {
        content: hidden,
        click_through: true,
        ..r.home_frame(PinMotion::Slide)
    });
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let window = r.o.pins[&A].window.unwrap();
    assert!(owner.contains(&window));
    assert_eq!(window.intersect(&hidden).unwrap().width, 6);
    r.frame(r.home_frame(PinMotion::Slide));
    r.animate(u64::from(SLIDE_MS) / 2);
    assert!(owner.contains(&r.o.pins[&A].window.unwrap()));
    r.animate(u64::from(SLIDE_MS) / 2 + SETTLE_MS);
    assert_eq!(r.o.pins[&A].window, window_for(home, &[owner, other]));
    for job in r.draws() {
        assert_eq!(job.display.as_deref(), Some(&[1][..]));
        assert_eq!(job.display_scale, 1.0);
    }
}

#[test]
fn a_small_pen_move_does_not_release_a_peeking_pin() {
    let mut r = Rig::shown();
    let mut peek = r.home_frame(PinMotion::Slide);
    peek.content.x = 0;
    peek.peeking = true;
    r.frame(peek);
    r.animate(u64::from(SLIDE_MS) + SETTLE_MS);
    let mut pen = |event, x| {
        r.input(PinInput::Pointer(Pointer {
            pin: A,
            at: (x, 150),
            kind: PointerKind::Pen,
            event,
            alt: false,
        }));
    };
    pen(PointerEvent::Down(PointerButton::Primary), 20);
    pen(PointerEvent::Move, 22);
    assert!(r.o.pins[&A].tucked);
    assert!(
        !r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::Released(_) | Effect::Saved(_)))
    );
}
