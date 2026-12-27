//! 贴边隐藏（#63）：按一次把全部钉图收到所在显示器最近的边、只露细边；指针碰到细边时
//! 该钉图滑出，离开后收回；再按一次全部回到原位。原位不因隐藏而改变。

use kinshoko_core::desktop::{DeskPin, EdgeHide, PEEK_SLACK, PinMove, SLIVER, ScreenRect};

const MONITOR: ScreenRect = ScreenRect {
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
};

fn desk(id: &str, x: i32, y: i32, width: u32, height: u32) -> DeskPin {
    DeskPin {
        id: id.into(),
        home: ScreenRect {
            x,
            y,
            width,
            height,
        },
        monitor: MONITOR,
    }
}

fn mv(pin: &str, x: i32, y: i32, generation: u64, click_through: bool) -> PinMove {
    PinMove {
        generation,
        click_through,
        pin: pin.into(),
        x,
        y,
    }
}

#[test]
fn hiding_tucks_each_pin_into_its_nearest_edge_leaving_a_sliver() {
    let s = SLIVER as i32;
    let pins = [
        desk("left", 100, 400, 200, 100),
        desk("right", 1700, 500, 200, 100),
        desk("top", 900, 30, 100, 200),
        desk("bottom", 900, 1000, 100, 60),
    ];
    let mut edge = EdgeHide::default();
    let toggle = edge.toggle(&pins);
    assert!(toggle.hidden);
    assert_eq!(
        toggle.moves,
        vec![
            mv("left", -200 + s, 400, 1, true),
            mv("right", 1920 - s, 500, 1, true),
            mv("top", 900, -200 + s, 1, true),
            mv("bottom", 900, 1080 - s, 1, true),
        ]
    );
}

#[test]
fn pressing_again_brings_every_pin_back_to_where_it_was() {
    let pins = [desk("a", 100, 400, 200, 100), desk("b", 1500, 600, 50, 50)];
    let mut edge = EdgeHide::default();
    edge.toggle(&pins);
    let toggle = edge.toggle(&pins);
    assert!(!toggle.hidden);
    assert_eq!(
        toggle.moves,
        vec![mv("a", 100, 400, 2, false), mv("b", 1500, 600, 2, false)]
    );
    assert!(!edge.is_hidden("a"));
}

#[test]
fn touching_the_sliver_slides_that_pin_out_and_leaving_slides_it_back() {
    let pins = [desk("a", 100, 400, 200, 100), desk("b", 100, 700, 200, 100)];
    let mut edge = EdgeHide::default();
    edge.toggle(&pins);
    // 细边是屏幕最左边 6 像素。
    assert_eq!(edge.hover((3, 450)), vec![mv("a", 0, 400, 2, false)]);
    // 停在滑出的钉图上：不动。
    assert_eq!(edge.hover((150, 450)), vec![]);
    // 离开但还在余量内：不动。
    let slack = PEEK_SLACK as i32;
    assert_eq!(edge.hover((200 + slack - 1, 450)), vec![]);
    assert_eq!(
        edge.hover((200 + slack + 1, 450)),
        vec![mv("a", -200 + SLIVER as i32, 400, 3, true)]
    );
    assert!(edge.is_hidden("a") && edge.is_hidden("b"));
}

#[test]
fn the_pointer_away_from_the_slivers_moves_nothing() {
    let mut edge = EdgeHide::default();
    edge.toggle(&[desk("a", 100, 400, 200, 100)]);
    assert_eq!(edge.hover((3, 100)), vec![]);
    assert_eq!(edge.hover((960, 540)), vec![]);
}

#[test]
fn hover_does_nothing_while_pins_are_shown() {
    let mut edge = EdgeHide::default();
    assert_eq!(edge.hover((0, 0)), vec![]);
}

#[test]
fn a_new_pin_while_others_are_hidden_makes_the_next_press_hide_it_too() {
    let mut edge = EdgeHide::default();
    edge.toggle(&[desk("a", 100, 400, 200, 100)]);
    let toggle = edge.toggle(&[desk("a", 100, 400, 200, 100), desk("b", 1500, 600, 50, 50)]);
    assert!(toggle.hidden);
    assert_eq!(
        toggle.moves,
        vec![mv("b", 1920 - SLIVER as i32, 600, 2, true)]
    );
}

#[test]
fn a_pin_the_artist_drags_out_is_no_longer_hidden() {
    let mut edge = EdgeHide::default();
    edge.toggle(&[desk("a", 100, 400, 200, 100)]);
    edge.hover((3, 450));
    edge.release("a");
    assert!(!edge.is_hidden("a"));
    assert_eq!(edge.hover((300, 450)), vec![]);
}

#[test]
fn a_pin_partly_off_screen_keeps_its_sliver_on_the_screen() {
    let mut edge = EdgeHide::default();
    // 左上都伸出屏幕的钉图贴左边时，细边要整条落在屏幕里。
    let toggle = edge.toggle(&[desk("a", -30, -20, 300, 100)]);
    assert_eq!(
        toggle.moves,
        vec![mv("a", -300 + SLIVER as i32, 0, 1, true)]
    );
}

#[test]
fn keeping_a_new_desk_tucked_leaves_already_tucked_pins_where_they_are() {
    let s = SLIVER as i32;
    let a = desk("a", 100, 400, 200, 100);
    let mut edge = EdgeHide::default();
    edge.toggle(std::slice::from_ref(&a));
    assert!(
        edge.tuck_rest(std::slice::from_ref(&a)).is_empty(),
        "已收起的不放回原位"
    );
    assert!(edge.is_hidden("a"));

    // 换了一桌：旧钉图不在了，新钉图收起。
    let b = desk("b", 1700, 500, 200, 100);
    assert_eq!(
        edge.tuck_rest(&[a, b]),
        vec![mv("b", 1920 - s, 500, 3, true)]
    );
    assert!(edge.is_hidden("a") && edge.is_hidden("b"));
}

#[test]
fn revealing_brings_back_the_tucked_pins_even_when_a_newer_pin_is_shown() {
    let mut edge = EdgeHide::default();
    let a = desk("a", 100, 400, 200, 100);
    edge.toggle(std::slice::from_ref(&a));
    // 收起后又钉了一张：再按一次是把它也收起；侧栏里点图要的是收起的都回来。
    let pins = [a, desk("b", 900, 500, 200, 100)];
    assert_eq!(edge.reveal(&pins), vec![mv("a", 100, 400, 2, false)]);
    assert!(!edge.any_hidden());
}

#[test]
fn a_late_hide_cannot_overwrite_a_newer_restore() {
    use std::sync::{Barrier, Mutex};
    let pins = [desk("a", 1500, 400, 400, 200)];
    let edge = Mutex::new(EdgeHide::default());
    let delivered = Mutex::new(Vec::new());
    let restored = Barrier::new(2);
    let apply = |m: PinMove| {
        let state = edge.lock().unwrap();
        if state.is_current(&m) {
            delivered.lock().unwrap().push((m.x, m.click_through));
        }
    };
    std::thread::scope(|scope| {
        let hide = edge.lock().unwrap().toggle(&pins).moves.remove(0);
        scope.spawn(|| {
            restored.wait();
            apply(hide);
        });
        let show = edge.lock().unwrap().toggle(&pins).moves.remove(0);
        apply(show);
        restored.wait();
    });
    assert_eq!(*delivered.lock().unwrap(), [(1500, false)]);
}

#[test]
fn hover_only_supersedes_the_affected_pin_and_release_invalidates_pending_moves() {
    let pins = [desk("a", 100, 400, 200, 100), desk("b", 100, 700, 200, 100)];
    let mut edge = EdgeHide::default();
    let hidden = edge.tuck_rest(&pins);
    let peek = edge.hover((3, 450)).remove(0);
    assert!(!edge.is_current(&hidden[0]));
    assert!(edge.is_current(&hidden[1]));
    let tucked = edge.hover((900, 450)).remove(0);
    assert!(!edge.is_current(&peek));
    assert!(tucked.click_through && edge.is_current(&tucked));
    let restored = edge.reveal(&pins);
    assert!(!edge.is_current(&tucked));
    assert!(!edge.is_current(&hidden[1]));
    edge.release("a");
    assert!(!edge.is_current(&restored[0]));
    assert!(edge.is_current(&restored[1]));
}

#[test]
fn staggered_screens_use_the_home_corner_when_the_centre_is_in_a_gap() {
    let a = ScreenRect {
        x: 0,
        y: 0,
        width: 1000,
        height: 500,
    };
    let b = ScreenRect {
        x: 1000,
        y: 500,
        width: 1000,
        height: 1000,
    };
    let home = desk("a", 900, 0, 400, 600).home;
    for screens in [[b, a], [a, b]] {
        assert_eq!(DeskPin::monitor_for(home, screens), Some(a));
    }
}

#[test]
fn oversized_peeks_only_keep_slack_around_the_visible_part() {
    let slack = PEEK_SLACK as i32;
    for (pin, sliver, inside, outside) in [
        (
            desk("wide", -400, 400, 2500, 100),
            (1, 450),
            (1920 + slack - 1, 450),
            (1920 + slack, 450),
        ),
        (
            desk("tall", 400, -400, 100, 1600),
            (450, 1),
            (450, 1080 + slack - 1),
            (450, 1080 + slack),
        ),
    ] {
        let mut edge = EdgeHide::default();
        let mut hidden = edge.toggle(&[pin]).moves.remove(0);
        assert!(!edge.hover(sliver)[0].click_through);
        assert!(edge.hover(inside).is_empty());
        hidden.generation = 3;
        assert_eq!(edge.hover(outside), [hidden]);
    }
}
