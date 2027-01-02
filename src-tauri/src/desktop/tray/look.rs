//! The tray rows as the native menu shows them: which icon, which block, and how a shortcut and a number are written.
//! Drawing, keyboard, screen reader and placement live in the `tray-menu` crate.
use super::model::{Action, Row};
use super::popup::Session;
use std::time::Instant;
use tray_menu::{Count, Icon, Item, Menu, Rect};

/// Numbers behind the rows: pins the toggle would hide or bring back, and subscribed images not seen yet.
pub(super) struct Counts {
    pub pins: u32,
    pub news: u32,
}

/// Open the menu and wait for a choice. Blocks; never call it on the UI thread.
pub(super) fn popup(
    session: &Session,
    rows: &[Row],
    hidden: bool,
    counts: &Counts,
    icon: Rect,
    since: Instant,
) -> Option<Action> {
    let menu = arrange(rows, hidden, counts)?;
    let shown = tray_menu::popup(&menu, icon, since, session);
    #[cfg(debug_assertions)]
    println!("tray menu: first frame {:?}", shown.first_frame);
    shown.picked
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
    let rows = [
        (Action::Open, "Open".into(), true),
        (Action::Quit, "Quit".into(), true),
    ];
    let icon = Rect {
        left: 100,
        top: 100,
        right: 124,
        bottom: 124,
    };
    let counts = Counts { pins: 0, news: 0 };
    let _ = popup(session, &rows, false, &counts, icon, Instant::now());
}

fn arrange(rows: &[Row], hidden: bool, counts: &Counts) -> Option<Menu<Action>> {
    let item = |action| {
        let (_, text, enabled) = rows.iter().find(|r| r.0 == action)?;
        let (label, keys) = match text.split_once('\t') {
            Some((label, keys)) => (label, Some(readable(keys))),
            None => (text.as_str(), None),
        };
        // The number has its own place, apart from the words.
        let label = label
            .strip_suffix(&format!(" ({})", counts.news))
            .unwrap_or(label);
        let count = |value, fresh| Some(Count { value, fresh });
        let (icon, count) = match action {
            Action::Open => (Some(Icon::Mark), None),
            Action::News => (Some(Icon::Inbox), count(counts.news, true)),
            Action::Capture => (Some(Icon::Scan), None),
            Action::Clipboard => (Some(Icon::Pin), None),
            Action::Toggle => (
                Some(if hidden { Icon::Untuck } else { Icon::Tuck }),
                enabled.then(|| count(counts.pins, false)).flatten(),
            ),
            Action::Quit => (Some(Icon::Exit), None),
            Action::Separator => (None, None),
        };
        Some(Item {
            action,
            icon,
            label: label.to_owned(),
            count,
            keys,
            enabled: *enabled,
        })
    };
    Some(Menu {
        open: item(Action::Open)?,
        quit: item(Action::Quit)?,
        places: item(Action::News).into_iter().collect(),
        // In the order the work goes: take it, pin it, put it away.
        tools: [Action::Capture, Action::Clipboard, Action::Toggle]
            .into_iter()
            .filter_map(item)
            .collect(),
    })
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
        let rows = super::super::model::rows(
            hidden,
            true,
            news,
            |t| in_lang("zh-CN", t),
            |a| (a == Action::Toggle).then(|| "Ctrl+Shift+KeyH".into()),
        );
        arrange(&rows, hidden == Some(true), &Counts { pins, news }).unwrap()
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
