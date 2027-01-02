#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::desktop) enum Action {
    Quit,
    Open,
    News,
    Toggle,
    Clipboard,
    Capture,
}

#[test]
fn clipboard_origin_depends_on_invocation() {
    let origin = |source: ClipboardSource| {
        source.origin((-20, 950), Some((-1920, 0, 1920, 1080)), (640, 400))
    };
    assert_eq!(origin(ClipboardSource::Tray), (-1280, 340));
    assert_eq!(origin(ClipboardSource::Pointer), (-20, 950));
}

#[derive(Clone, Copy)]
pub enum ClipboardSource {
    Pointer,
    Tray,
}

impl ClipboardSource {
    pub(in crate::desktop) fn origin(
        self,
        pointer: (i32, i32),
        screen: Option<(i32, i32, u32, u32)>,
        size: (u32, u32),
    ) -> (i32, i32) {
        match (self, screen) {
            (Self::Tray, Some((x, y, w, h))) => (
                x + (w / 2) as i32 - (size.0 / 2) as i32,
                y + (h / 2) as i32 - (size.1 / 2) as i32,
            ),
            _ => pointer,
        }
    }
}

#[test]
fn stale_badge_cannot_leak_the_previous_mode_count() {
    assert_eq!(visible_news((12, false), true), 0);
    assert_eq!(visible_news((5, true), true), 5);
    assert_eq!(visible_news((12, false), false), 12);
}

pub(super) fn visible_news((count, safe): (u32, bool), current: bool) -> u32 {
    if safe == current { count } else { 0 }
}
