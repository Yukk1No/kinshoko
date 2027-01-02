use crate::ui_text::Text;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::desktop) enum Action {
    Quit,
    Separator,
    Open,
    News,
    Toggle,
    Clipboard,
    Capture,
}

pub(in crate::desktop) type Row = (Action, String, bool);

// None means no pins. Mixed desktops tuck the remaining visible pins, like F4.
pub(super) fn rows(
    hidden: Option<bool>,
    image: bool,
    news: u32,
    label: impl Fn(Text) -> &'static str,
    key: impl Fn(Action) -> Option<String>,
) -> Vec<Row> {
    use Action::*;
    let item = |action, title, enabled| {
        let mut name = label(title).to_owned();
        if let Some(binding) = key(action) {
            name.push('\t');
            name.push_str(&binding);
        }
        (action, name, enabled)
    };
    let sep = (Separator, String::new(), false);
    let mut menu = vec![
        item(Quit, Text::TrayQuit, true),
        sep.clone(),
        item(Open, Text::TrayOpen, true),
    ];
    if news > 0 {
        menu.push((News, format!("{} ({news})", label(Text::TrayNews)), true));
    }
    let toggle = match hidden {
        None => Text::TrayEmpty,
        Some(true) => Text::TrayShow,
        Some(false) => Text::TrayEdgeHide,
    };
    menu.extend([
        sep,
        item(Toggle, toggle, hidden.is_some()),
        item(
            Clipboard,
            if image {
                Text::TrayPinClipboard
            } else {
                Text::TrayNoImage
            },
            image,
        ),
        item(Capture, Text::TrayCapture, true),
    ]);
    menu
}

#[test]
fn tray_rows_follow_the_current_desktop() {
    use Action::*;
    let menu = |pins, image, news| {
        rows(
            pins,
            image,
            news,
            |key| crate::ui_text::in_lang("en", key),
            |a| match a {
                Toggle => Some("Ctrl+F8".into()),
                Clipboard => Some("F3".into()),
                _ => None,
            },
        )
    };
    assert_eq!(
        menu(Some(false), true, 12),
        vec![
            (Quit, "Quit".into(), true),
            (Separator, String::new(), false),
            (Open, "Open Kinshoko".into(), true),
            (News, "New images (12)".into(), true),
            (Separator, String::new(), false),
            (Toggle, "Hide pins\tCtrl+F8".into(), true),
            (Clipboard, "Pin clipboard\tF3".into(), true),
            (Capture, "Screenshot".into(), true)
        ]
    );
    let empty = menu(None, false, 0);
    assert_eq!(empty.len(), 7);
    assert_eq!(
        empty[4],
        (Toggle, "No pins on the desktop\tCtrl+F8".into(), false)
    );
    assert_eq!(
        empty[5],
        (Clipboard, "No image in clipboard\tF3".into(), false)
    );
    assert_eq!(
        menu(Some(true), true, 0)[4],
        (Toggle, "Show pins\tCtrl+F8".into(), true)
    );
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
