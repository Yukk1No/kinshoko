//! The tray rows as the native menu shows them: which icon, which block, and how a shortcut and a number are written.
//! Drawing, keyboard, screen reader and placement live in the `tray-menu` crate.
use super::model::Action;
use super::popup::Session;
use crate::ui_text::Text;
use tray_menu::{Count, Icon, Item, Menu};

/// Numbers behind the rows: pins the toggle would hide or bring back, and subscribed images not seen yet.
pub(super) struct Counts {
    pub pins: u32,
    pub news: u32,
}

/// The shutdown path closes the menu through the window registered here.
impl tray_menu::Owner for Session {
    fn opening(&self, window: isize) -> bool {
        self.register(window)
    }

    fn closing(&self) {
        self.unregister();
    }
}

/// A plain menu for the native shutdown test.
#[cfg(all(test, windows))]
pub(in crate::desktop) fn open_for_test(session: &Session) {
    let menu = arrange(
        None,
        false,
        &Counts { pins: 0, news: 0 },
        crate::ui_text::text,
        |_| None,
    );
    let icon = tray_menu::Rect {
        left: 100,
        top: 100,
        right: 124,
        bottom: 124,
    };
    let _ = tray_menu::popup(&menu, icon, session);
}

/// The system menu used tabs and parentheses. Keep each part separate all the way to the renderer.
pub(super) fn arrange(
    hidden: Option<bool>,
    image: bool,
    counts: &Counts,
    label: impl Fn(Text) -> &'static str,
    key: impl Fn(Action) -> Option<String>,
) -> Menu<Action> {
    use Action::*;
    let item = |action, title, icon, count, enabled| Item {
        action,
        icon,
        label: label(title).to_owned(),
        count,
        keys: key(action).as_deref().map(readable),
        enabled,
    };
    let toggle = match hidden {
        None => Text::TrayEmpty,
        Some(true) => Text::TrayShow,
        Some(false) => Text::TrayEdgeHide,
    };
    let icon = if hidden == Some(true) {
        Icon::Untuck
    } else {
        Icon::Tuck
    };
    Menu {
        open: item(Open, Text::TrayOpen, Some(Icon::Mark), None, true),
        quit: item(Quit, Text::TrayQuit, Some(Icon::Exit), None, true),
        places: if counts.news > 0 {
            vec![item(
                News,
                Text::TrayNews,
                Some(Icon::Inbox),
                Some(Count {
                    value: counts.news,
                    fresh: true,
                }),
                true,
            )]
        } else {
            Vec::new()
        },
        tools: vec![
            item(Capture, Text::TrayCapture, Some(Icon::Scan), None, true),
            item(
                Clipboard,
                if image {
                    Text::TrayPinClipboard
                } else {
                    Text::TrayNoImage
                },
                Some(Icon::Pin),
                None,
                image,
            ),
            item(
                Toggle,
                toggle,
                Some(icon),
                hidden.map(|_| Count {
                    value: counts.pins,
                    fresh: false,
                }),
                hidden.is_some(),
            ),
        ],
    }
}

/// `Ctrl+Alt+KeyA` reads `Ctrl Alt A`, as in the settings page.
fn readable(accelerator: &str) -> String {
    let key = |part: &str| {
        let bare = ["Key", "Digit"]
            .iter()
            .find_map(|p| part.strip_prefix(p).filter(|k| k.len() == 1));
        bare.unwrap_or(part).to_owned()
    };
    let parts: Vec<String> = accelerator.split('+').map(key).collect();
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ui_text::{Text, in_lang};

    fn menu(hidden: Option<bool>, news: u32, pins: u32) -> Menu<Action> {
        arrange(
            hidden,
            true,
            &Counts { pins, news },
            |t| in_lang("zh-CN", t),
            |a| (a == Action::Toggle).then(|| "Ctrl+Shift+KeyH".into()),
        )
    }

    #[test]
    fn rows_keep_their_words_and_numbers_stand_apart() {
        let m = menu(Some(false), 12, 3);
        assert_eq!(m.places[0].label, in_lang("zh-CN", Text::TrayNews));
        assert_eq!(
            m.places[0].count,
            Some(Count {
                value: 12,
                fresh: true
            })
        );
        let toggle = &m.tools[2];
        assert_eq!(toggle.label, in_lang("zh-CN", Text::TrayEdgeHide));
        assert_eq!(toggle.keys.as_deref(), Some("Ctrl Shift H"));
        assert_eq!(
            (toggle.icon, toggle.count),
            (
                Some(Icon::Tuck),
                Some(Count {
                    value: 3,
                    fresh: false
                })
            )
        );
        assert_eq!(menu(Some(true), 0, 3).tools[2].icon, Some(Icon::Untuck));
        let none = menu(None, 0, 0);
        assert!(none.places.is_empty());
        assert!(!none.tools[2].enabled && none.tools[2].count.is_none());
    }

    #[test]
    fn disabled_tools_keep_their_shortcut_and_their_place() {
        let m = arrange(
            None,
            false,
            &Counts { pins: 0, news: 0 },
            |t| in_lang("en", t),
            |a| (a == Action::Clipboard).then(|| "F3".into()),
        );
        assert_eq!(
            (m.open.label.as_str(), m.quit.label.as_str()),
            ("Open Kinshoko", "Quit")
        );
        let tools: Vec<_> = m
            .tools
            .iter()
            .map(|i| (i.action, i.label.as_str(), i.enabled, i.keys.as_deref()))
            .collect();
        assert_eq!(
            tools,
            [
                (Action::Capture, "Screenshot", true, None),
                (
                    Action::Clipboard,
                    "No image in clipboard",
                    false,
                    Some("F3")
                ),
                (Action::Toggle, "No pins on the desktop", false, None),
            ]
        );
    }

    /// The menu carries only the Chinese characters it uses (`crates/tray-menu/assets/subset.py`).
    #[test]
    fn the_bundled_font_has_every_character_of_the_labels() {
        let han = include_str!("../../../../crates/tray-menu/assets/han.txt");
        for key in [
            Text::TrayOpen,
            Text::TrayQuit,
            Text::TrayNews,
            Text::TrayCapture,
            Text::TrayPinClipboard,
            Text::TrayNoImage,
            Text::TrayEdgeHide,
            Text::TrayShow,
            Text::TrayEmpty,
        ] {
            let label = in_lang("zh-CN", key);
            let missing: String = label
                .chars()
                .filter(|c| !c.is_ascii() && !han.contains(*c))
                .collect();
            assert!(
                missing.is_empty(),
                "add {missing} to han.txt and run subset.py"
            );
        }
    }
}
