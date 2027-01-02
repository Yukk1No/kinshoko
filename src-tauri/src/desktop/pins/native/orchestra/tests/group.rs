//! 整组移动与缩放（#198）：Alt+拖动、Alt+滚轮、菜单“整组移动”、同组的细边框、锁定的钉图不动。

use super::*;

const B: PinId = PinId(2);

fn other() -> SavedPin {
    SavedPin {
        id: "other".into(),
        placement: Placement {
            x: 1000,
            y: 100,
            scale: 0.25,
            ..Placement::default()
        },
        ..marker()
    }
}

impl Rig {
    /// 两张钉图：`marker`（A，100,100 起 500×750）与 `other`（B，1000,100 起 500×750）。
    fn two() -> Rig {
        let mut r = Rig::shown();
        r.o.open(Frame::at_home(other(), Look::default()), r.now)
            .unwrap();
        r.finish_render();
        r.animate(u64::from(kinshoko_core::desktop::frame::APPEAR_MS));
        r.o.take_effects();
        r.o.shell().take_calls();
        r.o.render().calls.clear();
        r
    }

    fn grab(&mut self, at: (i32, i32), event: PointerEvent, alt: bool) {
        self.input(PinInput::Pointer(Pointer {
            pin: A,
            kind: PointerKind::Mouse,
            at,
            event,
            alt,
        }));
    }

    fn drag(&mut self, from: (i32, i32), to: (i32, i32), alt: bool) {
        self.grab(from, PointerEvent::Down(PointerButton::Primary), alt);
        self.grab(to, PointerEvent::Move, alt);
        self.grab(to, PointerEvent::Up(PointerButton::Primary), alt);
    }

    fn at(&self, pin: PinId) -> (i32, i32) {
        let p = &self.o.pins[&pin].pin.placement;
        (p.x, p.y)
    }

    fn saved(&mut self) -> Vec<String> {
        let mut ids: Vec<String> = self
            .o
            .take_effects()
            .into_iter()
            .filter_map(|e| match e {
                Effect::Saved(p) => Some(p.pin),
                _ => None,
            })
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }

    fn outlined(&self) -> (bool, bool) {
        (self.o.pins[&A].outlined, self.o.pins[&B].outlined)
    }
}

#[test]
fn every_dragged_member_reports_a_move_but_wheel_zoom_never_does() {
    let mut rig = Rig::two();
    let moves = |rig: &mut Rig| {
        rig.o
            .take_effects()
            .into_iter()
            .filter_map(|event| match event {
                Effect::Saved(save) => Some(save.dragged),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    rig.drag((150, 150), (250, 200), true);
    assert_eq!(moves(&mut rig), [true, true]);
    rig.input(PinInput::Wheel {
        pin: A,
        at: (600, 475),
        notches: 1.0,
        ctrl: false,
        alt: true,
    });
    assert_eq!(moves(&mut rig), [false, false]);
}

#[test]
fn a_member_tucked_mid_drag_stays_put_and_repeated_frames_do_not_save() {
    let mut r = Rig::two();
    r.o.start_group_drag(A, (150, 150));
    let mut tuck = Frame::at_home(other(), Look::default());
    tuck.click_through = true;
    tuck.content.x = 6 - tuck.content.width as i32;
    r.frame(tuck);
    r.o.group_dragged((30, 20));
    assert_eq!(r.at(B), (1000, 100));
    assert_eq!(r.saved(), ["marker"]);
    r.o.group_dragged((30, 20));
    assert!(r.saved().is_empty());
}

#[test]
fn alt_drag_moves_every_pin_on_the_desk_and_saves_each() {
    let mut r = Rig::two();
    r.drag((150, 150), (250, 200), true);
    assert_eq!(r.at(A), (200, 150));
    assert_eq!(r.at(B), (1100, 150));
    assert_eq!(r.saved(), ["marker", "other"]);
    assert_eq!(r.outlined(), (true, true), "还按着 Alt、停在钉图上");
    r.input(PinInput::Alt { held: false });
    assert_eq!(r.outlined(), (false, false));
}

#[test]
fn a_plain_drag_still_moves_one_pin() {
    let mut r = Rig::two();
    r.drag((150, 150), (250, 200), false);
    assert_eq!(r.at(A), (200, 150));
    assert_eq!(r.at(B), (1000, 100));
    assert_eq!(r.o.shell().order(), [A, B]);
    assert!(
        r.o.take_effects()
            .contains(&Effect::Raised("marker".into()))
    );
}

#[test]
fn a_reopened_pin_can_finish_last_without_covering_the_one_above_it() {
    let mut r = Rig::shown();
    let mut pin = other();
    pin.placement = marker().placement;
    let owner = Arc::new(AtomicBool::new(false));
    r.o.open_owned(
        Frame::at_home(pin, Look::default()),
        r.now,
        Arc::downgrade(&owner),
        &["marker".into()].into(),
    )
    .unwrap();
    r.finish_render();
    assert_eq!(r.o.shell().order(), [A, B]);
    assert_eq!(r.o.take_effects(), [Effect::Shown("other".into())]);
    r.o.raise("other");
    assert_eq!(r.o.shell().order(), [B, A]);
}

#[test]
fn locked_pins_stay_put_in_a_group_drag_even_the_one_pressed() {
    let mut r = Rig::two();
    r.o.pins.get_mut(&B).unwrap().pin.locked = true;
    r.drag((150, 150), (250, 200), true);
    assert_eq!(r.at(A), (200, 150));
    assert_eq!(r.at(B), (1000, 100));

    let mut r = Rig::two();
    r.o.pins.get_mut(&A).unwrap().pin.locked = true;
    r.drag((150, 150), (250, 200), true);
    assert_eq!(r.at(A), (100, 100));
    assert_eq!(r.at(B), (1100, 150));
}

#[test]
fn alt_wheel_zooms_the_group_around_the_cursor() {
    let mut r = Rig::two();
    r.input(PinInput::Wheel {
        pin: A,
        at: (600, 475),
        notches: 1.0,
        ctrl: false,
        alt: true,
    });
    // 每格 ×1.12，光标下的点不动：位置离光标的距离与尺寸按同一比例变。
    assert_eq!(r.at(A), (40, 55));
    assert_eq!(r.at(B), (1048, 55));
    for id in [A, B] {
        assert!((r.o.pins[&id].pin.placement.scale - 0.28).abs() < 1e-12);
    }
    // 光标没挪：下一格从同一个起点累计，不累积取整误差。
    r.input(PinInput::Wheel {
        pin: A,
        at: (600, 475),
        notches: -1.0,
        ctrl: false,
        alt: true,
    });
    assert_eq!((r.at(A), r.at(B)), ((100, 100), (1000, 100)));
    assert_eq!(r.saved(), ["marker", "other"]);
}

#[test]
fn holding_alt_over_a_pin_outlines_the_whole_group_until_alt_goes_up() {
    let mut r = Rig::two();
    r.input(PinInput::Alt { held: true });
    assert_eq!(r.outlined(), (false, false), "光标不在钉图上时不画");
    r.grab((150, 150), PointerEvent::Move, true);
    assert_eq!(r.outlined(), (true, true));
    let drawn: Vec<PinId> = r
        .draws()
        .into_iter()
        .filter(|j| j.appear == 1.0)
        .map(|j| j.pin)
        .collect();
    assert!(drawn.contains(&A) && drawn.contains(&B), "{drawn:?}");
    r.input(PinInput::Alt { held: false });
    assert_eq!(r.outlined(), (false, false));
    r.input(PinInput::Alt { held: true });
    r.grab((150, 150), PointerEvent::Leave, true);
    assert_eq!(r.outlined(), (false, false), "离开钉图就去掉");
}

#[test]
fn alt_held_in_a_game_outlines_nothing_from_the_keyboard_or_the_pointer() {
    let mut r = Rig::two();
    r.o.game.set(true);
    r.input(PinInput::Alt { held: true });
    r.grab((150, 150), PointerEvent::Move, true);
    assert_eq!(r.outlined(), (false, false));

    // 离开游戏后还按着 Alt，光标一动就照旧，松开就去掉。
    r.o.game.set(false);
    r.grab((151, 150), PointerEvent::Move, true);
    assert_eq!(r.outlined(), (true, true));
    r.input(PinInput::Alt { held: false });
    assert_eq!(r.outlined(), (false, false));

    // 按着 Alt 切进游戏，光标一动就去掉。
    r.input(PinInput::Alt { held: true });
    assert_eq!(r.outlined(), (true, true));
    r.o.game.set(true);
    r.grab((150, 150), PointerEvent::Move, true);
    assert_eq!(r.outlined(), (false, false));

    // 鼠标操作照常：按着 Alt 拖动，整组一起移动。
    r.drag((150, 150), (250, 200), true);
    assert_eq!((r.at(A), r.at(B)), ((200, 150), (1100, 150)));
}

#[test]
fn the_menu_arms_one_group_drag_and_escape_cancels_it_without_closing() {
    let mut r = Rig::two();
    r.o.arm_group_move(r.now);
    assert_eq!(r.outlined(), (true, true), "等着拖动时画细边框");
    r.drag((150, 150), (250, 200), false);
    assert_eq!((r.at(A), r.at(B)), ((200, 150), (1100, 150)));
    assert_eq!(r.outlined(), (false, false));
    r.drag((250, 200), (350, 250), false);
    assert_eq!((r.at(A), r.at(B)), ((300, 200), (1100, 150)), "只管一次");

    r.o.arm_group_move(r.now);
    r.o.take_effects();
    r.key(Key::Escape, false);
    r.input(PinInput::Key {
        pin: A,
        key: Key::Escape,
        shift: false,
        repeat: true,
        stamp: r.o.menu_keys.stamp(r.now),
        trace: Default::default(),
    });
    assert_eq!(r.outlined(), (false, false));
    assert!(
        !r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::CloseRequested(..)))
    );
    r.key(Key::Escape, false);
    assert!(
        r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::CloseRequested(..)))
    );
}

#[test]
fn closing_the_pin_that_drags_the_group_ends_the_drag() {
    let mut r = Rig::two();
    r.grab((150, 150), PointerEvent::Down(PointerButton::Primary), true);
    r.grab((250, 200), PointerEvent::Move, true);
    r.input(PinInput::Alt { held: false });
    r.key(Key::Escape, false);
    assert!(!r.o.group.dragging());
    assert!(!r.o.pins[&B].outlined);
    // B 的滚轮照常（单张缩放）。
    let before = r.o.pins[&B].pin.placement.scale;
    r.input(PinInput::Wheel {
        pin: B,
        at: (1200, 300),
        notches: 1.0,
        ctrl: false,
        alt: false,
    });
    assert!(r.o.pins[&B].pin.placement.scale > before);
}

#[test]
fn a_later_alt_wheel_scales_the_layout_as_it_is_now() {
    let mut r = Rig::two();
    let alt_wheel = |alt| PinInput::Wheel {
        pin: A,
        at: (600, 475),
        notches: 1.0,
        ctrl: false,
        alt,
    };
    r.input(alt_wheel(true));
    r.input(alt_wheel(false));
    let a = r.o.pins[&A].pin.placement;
    r.input(alt_wheel(true));
    // 从单张缩放之后的样子再乘 1.12，不回到第一次整组缩放的起点。
    assert!((r.o.pins[&A].pin.placement.scale - a.scale * 1.12).abs() < 1e-9);
}

#[test]
fn a_group_drag_during_a_zoom_animation_starts_from_what_is_shown() {
    let mut r = Rig::two();
    r.input(PinInput::Wheel {
        pin: A,
        at: (600, 475),
        notches: 1.0,
        ctrl: false,
        alt: true,
    });
    // 动画走到一半时按下：抓住的点留在指针下，不先跳到缩放的终点。
    r.animate(u64::from(ZOOM_MS) / 2);
    let shown = r.o.shown(A, r.now);
    r.grab((150, 150), PointerEvent::Down(PointerButton::Primary), true);
    r.grab((151, 150), PointerEvent::Move, true);
    assert_eq!(r.at(A), (shown.x + 1, shown.y));
}

#[cfg(windows)]
#[test]
fn seven_rejected_wakes_preserve_detach_and_fresh_turn_but_not_old_escape() {
    use std::sync::atomic::AtomicUsize;
    use std::sync::mpsc::channel;

    use crate::desktop::pins::native::courier::Job;
    use crate::desktop::pins::native::inbox::{Event, Inbox};

    let mut r = Rig::two();
    r.o.close("other", Trace::default());
    let (tx, rx) = channel();
    let posts = AtomicUsize::new(0);
    let inbox = Inbox::new(
        move || {
            if posts.fetch_add(1, Ordering::Relaxed) < 7 {
                Err("full".into())
            } else {
                Ok(())
            }
        },
        move |job| tx.send(job).unwrap(),
    );
    inbox.render(RenderEvent::Detached { pin: B });
    let old = r.shortcut(Key::Escape);
    inbox.push(Event::Input(old), Some(Key::Escape), Trace::default());
    for _ in 0..6 {
        let Job::PumpFailed(_, _, retry) = rx.try_recv().unwrap() else {
            panic!()
        };
        retry.upgrade().unwrap().retry();
    }
    assert!(rx.try_recv().is_err());
    r.now += Duration::from_secs(1);
    let turn = Key::Letter('R');
    inbox.push(Event::Input(r.shortcut(turn)), Some(turn), Trace::default());
    for event in inbox.take() {
        match event {
            Event::Input(input) => r.o.input(input, r.now),
            Event::Render(event) => r.o.render_event(event, r.now),
            Event::Tick(_) => unreachable!(),
        }
    }
    assert!(!r.o.pins.contains_key(&B));
    assert_eq!(r.o.pins[&A].pin.placement.rotation, 1);
    let effects = r.o.take_effects();
    assert!(
        !effects
            .iter()
            .any(|e| matches!(e, Effect::CloseRequested(..)))
    );
}

#[test]
fn group_drag_hides_the_follower_until_its_current_veil_is_drawn() {
    let mut r = Rig::two();
    // B stays onscreen as A crosses the left edge.
    r.o.start_group_drag(B, (1050, 150));
    r.o.group_dragged((-700, 0));
    r.run();
    assert_eq!(r.at(A), (-600, 100));
    assert!(r.o.shell().window(B).is_some());
    assert_eq!(r.o.shell().window(A), None);
    assert_eq!(r.o.shell().key_area(A), None);
    assert_eq!(r.o.shell().pointer_target(150, 150), None);
    assert_eq!(r.o.shell().order(), [B, A]);
    assert!(r.o.views(r.now).iter().all(|v| v.id != A));

    let mut veil = r.home_frame(PinMotion::Jump);
    veil.geometry = false;
    veil.look.veiled = true;
    r.frame(veil);
    assert_eq!(r.o.shell().window(A), None);
    r.draws();
    r.o.group_dragged((0, 0));
    assert_eq!(r.o.shell().window(A), None);
    let draw = r.draws().into_iter().find(|job| job.pin == A).unwrap();
    assert_eq!(draw.veil, 1.0);
    assert!(draw.caption.lock);
    r.run();
    assert_eq!(r.o.shell().pointer_target(150, 150), Some(A));
    assert!(r.o.shell().key_area(A).is_some());
    assert_eq!(r.o.shell().order(), [B, A]);
    let effects = r.o.take_effects();
    assert!(!effects.iter().any(|e| matches!(e, Effect::Shown(_))));
}

#[test]
fn closing_one_menu_does_not_block_another_pin() {
    let mut r = Rig::two();
    let down = PointerEvent::Down(PointerButton::Secondary);
    r.pointer((150, 150), down);
    assert!(
        r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::Menu { pin, .. } if pin == "marker"))
    );
    r.input(PinInput::Pointer(Pointer {
        pin: B,
        at: (1050, 150),
        kind: PointerKind::Mouse,
        event: down,
        alt: false,
    }));
    assert!(
        r.o.take_effects()
            .iter()
            .any(|e| matches!(e, Effect::Menu { pin, .. } if pin == "other"))
    );
}

#[test]
fn fractional_opacity_belongs_to_each_pin() {
    let mut r = Rig::two();
    r.wheel(-0.5, true);
    r.input(PinInput::Wheel {
        pin: B,
        at: (1050, 150),
        notches: -0.5,
        ctrl: true,
        alt: false,
    });
    assert!(r.saved().is_empty());
    r.wheel(-0.5, true);
    assert_eq!(r.saved(), ["marker"]);
    assert_eq!(r.o.pins[&A].pin.opacity, 0.9);
    assert_eq!(r.o.pins[&B].pin.opacity, 1.0);
}

#[test]
fn touch_jitter_does_not_move_the_group() {
    let mut r = Rig::two();
    let touch = |x, event| {
        PinInput::Pointer(Pointer {
            pin: A,
            at: (x, 150),
            kind: PointerKind::Touch,
            event,
            alt: true,
        })
    };
    r.input(touch(150, PointerEvent::Down(PointerButton::Primary)));
    r.input(touch(154, PointerEvent::Move));
    assert!(r.saved().is_empty());
    r.input(touch(155, PointerEvent::Move));
    assert_eq!(r.at(A), (105, 100));
    assert_eq!(r.at(B), (1005, 100));
}
