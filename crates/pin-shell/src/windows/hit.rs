#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, width: u32) -> ScreenRect {
        ScreenRect {
            x,
            y: -300,
            width,
            height: 240,
        }
    }

    #[test]
    fn both_slots_must_belong_to_the_current_visible_frame() {
        let window = rect(-1536, 640);
        let target = Target {
            window,
            handles: [11, 12],
            visible: 1,
            destroyed: [Arc::default(), Arc::default()],
        };
        assert!(target.matches(11, Some(window)));
        assert!(target.matches(12, Some(window)));
        assert!(!target.matches(0, Some(window)));
        assert!(!target.matches(11, None));
        assert!(!target.matches(12, Some(rect(-1535, 640))));
        assert!(!target.matches(12, Some(rect(-1536, 639))));
        target.destroyed[0].store(true, Ordering::Release);
        assert!(!target.matches(11, Some(window)));
        target.destroyed[1].store(true, Ordering::Release);
        assert!(!target.matches(12, Some(window)));
    }

    #[test]
    fn only_the_window_at_the_pixel_can_confirm_a_shortcut() {
        let window = rect(-1536, 640);
        let target = Target {
            window,
            handles: [11, 12],
            visible: 0,
            destroyed: [Arc::default(), Arc::default()],
        };
        // A delivered hook event over the pin stays usable regardless of integrity.
        for (scenario, top, expected) in [
            ("editor behind pin", 11, true),
            ("administrator behind pin", 12, true),
            ("overlapping pin", 21, false),
            ("windowed game covering pin", 31, false),
            ("fullscreen game covering pin", 41, false),
            ("unknown", 0, false),
        ] {
            assert_eq!(target.matches(top, Some(window)), expected, "{scenario}");
        }
    }
}
