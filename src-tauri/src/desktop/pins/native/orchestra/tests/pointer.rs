//! 指针与按键（#285）：菜单（右键、笔侧键、笔或触摸按住）、光标、翻转旋转、锁定、命中。

use kinshoko_core::desktop::frame::HOLD_MS;
use pin_shell::PinCursor;

use super::*;

impl Rig {
    fn press(&mut self, kind: PointerKind, at: (i32, i32), event: PointerEvent) {
        self.input(PinInput::Pointer(Pointer {
            pin: A,
            kind,
            at,
            event,
            alt: false,
        }));
    }

    fn menus(&mut self) -> usize {
        self.menu_tickets().len()
    }

    fn menu_tickets(&mut self) -> Vec<MenuKeyTicket> {
        self.o
            .take_effects()
            .into_iter()
            .filter_map(|effect| match effect {
                Effect::Menu {
                    pin,
                    reveal: false,
                    keys,
                } if pin == "marker" => Some(keys),
                _ => None,
            })
            .collect()
    }
}

#[test]
fn the_right_button_opens_the_menu_and_the_hook_stops_taking_keys_until_it_closes() {
    let mut r = Rig::shown();
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Secondary));
    let mut menus = r.menu_tickets();
    assert_eq!(menus.len(), 1);
    assert!(r.o.shell().keys().is_empty());
    drop(menus.pop().unwrap());
    assert!(r.o.shell().keys().contains(Key::Escape));
}

#[test]
fn closing_the_old_menu_does_not_restore_keys_for_a_new_request() {
    let mut r = Rig::shown();
    let down = PointerEvent::Down(PointerButton::Secondary);
    r.pointer((150, 150), down);
    let old = r.menu_tickets().pop().unwrap();
    assert!(old.activate());
    r.wait(1000);
    r.pointer((150, 150), down);
    let new = r.menu_tickets().pop().unwrap();
    drop(old);
    assert!(r.o.shell().keys().is_empty());
    assert!(new.activate());
    drop(new);
    assert!(r.o.shell().keys().contains(Key::Escape));
}

#[test]
fn queued_esc_and_r_are_ignored_while_the_menu_is_open_and_logged_once_each() {
    let mut r = Rig::shown();
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Secondary));
    let menu = r.menu_tickets().pop().unwrap();

    for _ in 0..2 {
        r.key(Key::Escape, false);
        r.key(Key::Letter('R'), false);
    }
    let effects = r.o.take_effects();
    assert!(matches!(
        &effects[..],
        [Effect::Warn(_, esc), Effect::Warn(_, rotate)]
            if esc.starts_with("Esc") && rotate.starts_with("R")
    ));

    drop(menu);
    r.key(Key::Escape, false);
    let stamp = r.o.menu_keys.stamp(r.now);
    assert_eq!(
        r.o.take_effects(),
        [Effect::CloseRequested(
            "marker".into(),
            Trace::default(),
            stamp
        )]
    );
}

#[test]
fn the_pen_barrel_opens_the_menu_once_per_press() {
    let mut r = Rig::shown();
    let down = PointerEvent::Down(PointerButton::Secondary);
    r.press(PointerKind::Pen, (150, 150), down);
    r.press(PointerKind::Pen, (150, 150), down);
    assert_eq!(r.menus(), 1, "同一次按下引出的两个事件只开一次");
    r.wait(1000);
    r.press(PointerKind::Pen, (150, 150), down);
    assert_eq!(r.menus(), 1);
}

#[test]
fn holding_a_pen_still_for_half_a_second_opens_the_menu_once() {
    let mut r = Rig::shown();
    r.press(
        PointerKind::Pen,
        (150, 150),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.press(PointerKind::Pen, (152, 151), PointerEvent::Move);
    r.wait(u64::from(HOLD_MS) - 1);
    assert_eq!(r.menus(), 0);
    r.wait(1);
    assert_eq!(r.menus(), 1);
    r.wait(u64::from(HOLD_MS));
    assert_eq!(r.menus(), 0, "同一次按下只开一次");
    assert_eq!(r.o.pins[&A].gesture, None, "开菜单后这一笔作废");
}

#[test]
fn touch_holds_too_but_not_the_mouse_or_a_drag() {
    let mut r = Rig::shown();
    r.press(
        PointerKind::Touch,
        (150, 150),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.wait(u64::from(HOLD_MS));
    assert_eq!(r.menus(), 1);
    r.press(
        PointerKind::Touch,
        (150, 150),
        PointerEvent::Up(PointerButton::Primary),
    );

    r.wait(1000);
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.wait(u64::from(HOLD_MS));
    assert_eq!(r.menus(), 0, "鼠标按住不开菜单");
    r.pointer((150, 150), PointerEvent::Up(PointerButton::Primary));

    r.press(
        PointerKind::Pen,
        (150, 150),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.press(PointerKind::Pen, (170, 150), PointerEvent::Move);
    r.press(PointerKind::Pen, (150, 150), PointerEvent::Move);
    r.wait(u64::from(HOLD_MS));
    assert_eq!(r.menus(), 0, "拖动过的这一笔回到起点也不算按住");
}

#[test]
fn a_locked_pin_still_opens_its_menu_by_holding() {
    let mut r = Rig::shown();
    r.o.pins.get_mut(&A).unwrap().pin.locked = true;
    r.press(
        PointerKind::Pen,
        (150, 150),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.wait(u64::from(HOLD_MS));
    assert_eq!(r.menus(), 1);
}

#[test]
fn h_v_flip_and_r_shift_r_rotate_about_the_centre() {
    let mut r = Rig::shown();
    let centre = |p: &SavedPin| {
        let c = p.rect();
        (c.x * 2 + c.width as i32, c.y * 2 + c.height as i32)
    };
    let before = r.o.pins[&A].pin.clone();
    r.key(Key::Letter('H'), false);
    assert!(r.o.pins[&A].pin.placement.flip_h);
    r.key(Key::Letter('V'), false);
    assert!(r.o.pins[&A].pin.placement.flip_v);
    r.key(Key::Letter('R'), false);
    assert_eq!(r.o.pins[&A].pin.placement.rotation, 1);
    assert_eq!(centre(&r.o.pins[&A].pin), centre(&before));
    r.key(Key::Letter('R'), true);
    assert_eq!(r.o.pins[&A].pin.placement.rotation, 0);
    r.key(Key::Letter('H'), true);
    assert!(r.o.pins[&A].pin.placement.flip_h, "Shift+H 不翻转");
    let saved =
        r.o.take_effects()
            .iter()
            .filter(|e| matches!(e, Effect::Saved(_)))
            .count();
    assert_eq!(saved, 4);
    // 翻转旋转直接到，不带动画。
    assert_eq!(r.o.shown(A, r.now), r.o.pins[&A].pin.rect());
}

#[test]
fn the_cursor_changes_over_the_zoom_corner_unless_locked() {
    let mut r = Rig::shown();
    let c = r.o.pins[&A].pin.rect();
    let corner = (c.x + c.width as i32 - 2, c.y + c.height as i32 - 2);
    r.pointer(corner, PointerEvent::Move);
    assert_eq!(r.o.shell().cursor(A), PinCursor::ResizeNwse);
    r.pointer(corner, PointerEvent::Move);
    r.pointer((150, 150), PointerEvent::Move);
    assert_eq!(
        r.shell_calls(),
        [
            Call::Cursor(A, PinCursor::ResizeNwse),
            Call::Cursor(A, PinCursor::Arrow)
        ]
    );
    r.o.pins.get_mut(&A).unwrap().pin.locked = true;
    r.pointer(corner, PointerEvent::Move);
    assert_eq!(r.o.shell().cursor(A), PinCursor::Arrow);
}

#[test]
fn presses_on_the_shadow_count_but_not_on_the_window_beyond_it() {
    let mut r = Rig::shown();
    let c = r.o.pins[&A].pin.rect();
    // 阴影那一圈。
    r.pointer(
        (c.x - 2, c.y + 20),
        PointerEvent::Down(PointerButton::Primary),
    );
    assert_eq!(r.shell_calls(), [Call::Raise(A)]);
    r.pointer(
        (c.x - 2, c.y + 20),
        PointerEvent::Up(PointerButton::Primary),
    );
    // 包络里阴影以外的透明处。
    r.pointer(
        (c.x - 40, c.y + 20),
        PointerEvent::Down(PointerButton::Primary),
    );
    r.pointer(
        (c.x - 40, c.y + 20),
        PointerEvent::Down(PointerButton::Secondary),
    );
    assert_eq!(r.shell_calls(), []);
    assert_eq!(r.menus(), 0);
}

#[test]
fn the_wheel_does_nothing_while_a_pointer_is_down() {
    let mut r = Rig::shown();
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    let before = r.o.pins[&A].pin.clone();
    r.wheel(1.0, false);
    r.wheel(1.0, true);
    assert_eq!(r.o.pins[&A].pin, before);
}

#[test]
fn ctrl_wheel_still_works_on_a_locked_pin() {
    let mut r = Rig::shown();
    r.o.pins.get_mut(&A).unwrap().pin.locked = true;
    r.wheel(-1.0, true);
    assert!((r.o.pins[&A].pin.opacity - 0.9).abs() < 1e-9);
}

#[test]
fn pen_and_touch_jitter_neither_moves_nor_resizes_before_a_hold() {
    for kind in [PointerKind::Pen, PointerKind::Touch] {
        for at in [(150, 150), (598, 848)] {
            let mut r = Rig::shown();
            let before = r.o.pins[&A].pin.placement;
            r.press(kind, at, PointerEvent::Down(PointerButton::Primary));
            r.press(kind, (at.0 + 4, at.1), PointerEvent::Move);
            assert_eq!(r.o.pins[&A].pin.placement, before);
            assert!(
                !r.o.take_effects()
                    .iter()
                    .any(|e| matches!(e, Effect::Saved(_)))
            );
            r.wait(u64::from(HOLD_MS));
            assert_eq!(r.menus(), 1);
        }
    }
}

#[test]
fn crossing_the_scaled_hold_threshold_moves_from_press_and_stays_a_drag() {
    let mut r = Rig::shown_on(vec![Display {
        id: "A".into(),
        rect: SCREEN,
        scale: 2.0,
        profile: None,
    }]);
    let pen = PointerKind::Pen;
    r.press(pen, (150, 150), PointerEvent::Down(PointerButton::Primary));
    r.press(pen, (158, 150), PointerEvent::Move);
    assert_eq!(r.o.pins[&A].pin.placement.x, 100);
    r.press(pen, (159, 150), PointerEvent::Move);
    assert_eq!(r.o.pins[&A].pin.placement.x, 109);
    r.press(pen, (151, 150), PointerEvent::Move);
    assert_eq!(r.o.pins[&A].pin.placement.x, 101);
    r.press(pen, (151, 150), PointerEvent::Up(PointerButton::Primary));
    r.pointer((150, 150), PointerEvent::Down(PointerButton::Primary));
    r.pointer((151, 150), PointerEvent::Move);
    assert_eq!(r.o.pins[&A].pin.placement.x, 102);
}

#[test]
fn a_new_menu_press_needs_no_delay_after_release_or_cancel() {
    for kind in [PointerKind::Mouse, PointerKind::Pen] {
        let mut r = Rig::shown();
        let down = PointerEvent::Down(PointerButton::Secondary);
        r.press(kind, (150, 150), down);
        assert_eq!(r.menus(), 1);
        for end in [
            PointerEvent::Up(PointerButton::Secondary),
            PointerEvent::Cancel,
        ] {
            r.press(kind, (150, 150), end);
            r.press(kind, (150, 150), down);
            assert_eq!(r.menus(), 1);
        }
    }
}

#[test]
fn fine_ctrl_wheel_cancels_reversals_and_keeps_the_fraction_after_multiple_steps() {
    let mut r = Rig::shown();
    r.wheel(-0.75, true);
    r.wheel(0.5, true);
    r.wheel(-0.5, true);
    assert_eq!(r.o.pins[&A].pin.opacity, 1.0);
    assert!(r.o.take_effects().is_empty());
    assert!(r.draws().is_empty());
    r.wheel(-1.5, true);
    assert_eq!(r.o.pins[&A].pin.opacity, 0.8);
    r.wheel(-0.75, true);
    assert_eq!(r.o.pins[&A].pin.opacity, 0.7);
    for _ in 0..120 {
        r.wheel(1.0 / 120.0, true);
    }
    assert_eq!(r.o.pins[&A].pin.opacity, 0.8);
}
