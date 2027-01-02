//! 窗口清单（#147）：每个 WebView 窗口打开哪个页面，核心建窗口时预先写给页面哪些值。
//!
//! 与前端的 `src/entries/windows.ts` 一一对应；`src/entries/windows.guard.test.ts` 核对两边、
//! `capabilities/*.json` 与根目录的 HTML 页面一致，下面的测试再从 Rust 一侧核对一遍。
//! 新窗口先在两边登记，再用 [`WindowPage::url`] 与 [`super::window_seed`] 建窗口。
//! 钉图是原生窗口，不在表里（ADR 0013）。

use tauri::WebviewUrl;

/// 核心预先写给页面的值，页面首帧就用它们，不等命令往返。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Seed {
    /// `window.__KINSHOKO_UI_SCALE__`：界面缩放的百分比。
    UiScale,
    /// `window.__KINSHOKO_INTERFACE_LANG__`：界面语言。
    Lang,
}

/// 一个 WebView 窗口与它的页面。
pub struct WindowPage {
    /// Tauri 的窗口标签，与 capabilities 里的 `windows` 一致。
    pub label: &'static str,
    /// 应用资源里的页面，可带查询参数。
    pub page: &'static str,
    pub seeds: &'static [Seed],
}

impl WindowPage {
    pub fn url(&self) -> WebviewUrl {
        WebviewUrl::App(self.page.into())
    }
}

pub const GUIDE: WindowPage = WindowPage {
    label: "guide",
    page: "guide.html",
    seeds: &[Seed::Lang],
};

/// 主窗口。它按 `tauri.conf.json` 的配置建，配置不写 `url`，打开的就是这里的页面。
pub const MAIN: WindowPage = WindowPage {
    label: "main",
    page: "index.html",
    seeds: &[Seed::UiScale, Seed::Lang],
};

/// 截图框选窗口（#62）。
pub const CAPTURE: WindowPage = WindowPage {
    label: "capture",
    page: "capture.html",
    seeds: &[Seed::Lang],
};

/// 钉图菜单窗口（#106）。
pub const DESKTOP_MENU: WindowPage = WindowPage {
    label: "desktop-menu",
    page: "desktop-menu.html",
    seeds: &[Seed::Lang],
};

/// 还原度门槛实验窗口（#45）：借主窗口的页面，页面按查询参数加载自己的界面。
pub const FIDELITY_GATE: WindowPage = WindowPage {
    label: "fidelity-gate",
    page: "index.html?view=fidelity-gate",
    seeds: &[Seed::Lang],
};

#[cfg(test)]
const WINDOWS: [&WindowPage; 5] = [&GUIDE, &MAIN, &CAPTURE, &DESKTOP_MENU, &FIDELITY_GATE];

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::Path;

    use super::*;

    fn repo() -> &'static Path {
        Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
    }

    fn html_file(page: &str) -> &str {
        page.split('?').next().unwrap_or(page)
    }

    #[test]
    fn every_page_is_a_file_at_the_repository_root() {
        for window in WINDOWS {
            let file = html_file(window.page);
            assert!(
                repo().join(file).is_file(),
                "window {} opens {file}, which is missing at the repository root",
                window.label
            );
        }
    }

    #[test]
    fn labels_are_unique_and_match_the_capabilities() {
        let labels: BTreeSet<&str> = WINDOWS.iter().map(|w| w.label).collect();
        assert_eq!(labels.len(), WINDOWS.len(), "window labels repeat");

        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut granted = BTreeSet::new();
        for entry in std::fs::read_dir(&dir).expect("read capabilities") {
            let path = entry.expect("capability entry").path();
            if path.extension().is_none_or(|ext| ext != "json") {
                continue;
            }
            let text = std::fs::read_to_string(&path).expect("read capability");
            let json: serde_json::Value = serde_json::from_str(&text).expect("capability JSON");
            for label in json["windows"].as_array().into_iter().flatten() {
                granted.insert(label.as_str().expect("window label").to_owned());
            }
        }
        let labels: BTreeSet<String> = labels.into_iter().map(str::to_owned).collect();
        assert_eq!(
            granted, labels,
            "capabilities grant other windows than the window list"
        );
    }

    #[test]
    fn the_main_window_config_opens_the_main_page() {
        let text =
            std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tauri.conf.json"))
                .expect("read tauri.conf.json");
        let json: serde_json::Value = serde_json::from_str(&text).expect("tauri.conf.json");
        let windows = json["app"]["windows"].as_array().expect("app.windows");
        let main = windows
            .iter()
            .find(|w| w["label"] == MAIN.label)
            .expect("main window config");
        // 配置不写 `url` 时 Tauri 打开 index.html。
        let url = main["url"].as_str().unwrap_or("index.html");
        assert_eq!(url, MAIN.page);
        assert_eq!(
            windows.len(),
            1,
            "only the main window is built from tauri.conf.json"
        );
    }

    #[test]
    fn urls_are_app_pages() {
        for window in WINDOWS {
            match window.url() {
                WebviewUrl::App(path) => assert_eq!(path.to_str(), Some(window.page)),
                _ => panic!("window {} does not open an app page", window.label),
            }
        }
    }
}
