//! Opens the real menu with sample contents, next to the real tray area: `cargo run -p tray-menu --example states -- news en`.
//! Words: zh (default) or en; empty, text, hidden, news. `hold=<seconds>` closes it by itself.

use tray_menu::{Count, Icon, Item, Menu, Rect};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |a: &str| args.iter().any(|x| x == a);
    let en = has("en");
    let t = |zh: &'static str, e: &'static str| if en { e } else { zh };
    let item = |action, icon, label: &str, keys: Option<&str>, enabled| Item {
        action,
        icon,
        label: label.into(),
        count: None,
        keys: keys.map(Into::into),
        enabled,
    };
    let (empty, text, hidden) = (has("empty"), has("text"), has("hidden"));
    let menu = Menu {
        open: item(
            "open",
            Some(Icon::Mark),
            t("打开 Kinshoko", "Open Kinshoko"),
            None,
            true,
        ),
        quit: item("quit", Some(Icon::Exit), t("退出", "Quit"), None, true),
        places: if has("news") {
            vec![Item {
                count: Some(Count {
                    value: 12,
                    fresh: true,
                }),
                ..item(
                    "news",
                    Some(Icon::Inbox),
                    t("订阅新图", "New images"),
                    None,
                    true,
                )
            }]
        } else {
            vec![]
        },
        tools: vec![
            item(
                "capture",
                Some(Icon::Scan),
                t("截图", "Screenshot"),
                Some("F1"),
                true,
            ),
            item(
                "clipboard",
                Some(Icon::Pin),
                if text {
                    t("剪贴板没有图片", "No image in clipboard")
                } else {
                    t("钉住剪贴板", "Pin clipboard")
                },
                Some("F3"),
                !text,
            ),
            Item {
                count: (!empty).then_some(Count {
                    value: 3,
                    fresh: false,
                }),
                ..item(
                    "toggle",
                    Some(if hidden { Icon::Untuck } else { Icon::Tuck }),
                    if empty {
                        t("桌面上没有钉图", "No pins on the desktop")
                    } else if hidden {
                        t("显示钉图", "Show pins")
                    } else {
                        t("收起钉图", "Hide pins")
                    },
                    Some("F4"),
                    !empty,
                )
            },
        ],
    };
    if let Some(s) = args
        .iter()
        .find_map(|a| a.strip_prefix("hold=")?.parse().ok())
    {
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs_f32(s));
            tray_menu::dismiss();
        });
    }
    let number = |k: &str| {
        args.iter()
            .find_map(|a| a.strip_prefix(k)?.strip_prefix('=')?.parse::<i32>().ok())
    };
    let (x, y) = (number("x").unwrap_or(900), number("y").unwrap_or(736));
    let icon = Rect {
        left: x,
        top: y,
        right: x + 24,
        bottom: y + 24,
    };
    for _ in 0..if has("twice") { 2 } else { 1 } {
        let shown = tray_menu::popup(&menu, icon, std::time::Instant::now(), &());
        println!("{shown:?}");
    }
}
