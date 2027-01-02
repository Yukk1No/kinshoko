//! Rust 侧直接给画师看的文字（#355）：托盘菜单与提示、系统对话框。按当前界面语言取，
//! 界面里的文字在前端的 i18n 资源里。

use kinshoko_core::interface_lang;
use kinshoko_core::reference_groups::UnavailableReason;

/// 一段界面文字。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Text {
    TrayOpen,
    TrayCapture,
    TrayPinClipboard,
    TrayEdgeHide,
    TrayShow,
    TrayEmpty,
    TrayNoImage,
    TrayNews,
    TrayQuit,
    /// 托盘提示：正在备份。
    TrayBackingUp,
    /// 托盘提示：备份没有完成，后面接原因。
    TrayBackupFailed,
    /// 第一次关主窗口时的系统通知：标题与正文。
    TrayHintTitle,
    TrayHint,
    /// 启动失败时系统对话框的标题。
    StartupFailed,
    FilterReferencePackage,
    FilterModelPackage,
    FilterImages,
    FilterSettingsBackup,
    FilterSharePackage,
    FilterBackupFile,
    FilterZip,
    /// 诊断信息文件名的前缀。
    DiagnosticsFileName,
    /// 启动失败的说明，用 [`fill`] 填进 `{error}`（与 `{root}`、`{staging}`）。
    ExeNotFound,
    DataDirUnwritable,
    DataMigrationFailed,
    /// 桌面上的参考组（`desk.json`）读不出来，用 [`fill`] 填进 `{path}`、`{error}`。
    DeskUnreadable,
    /// 截图与钉图菜单窗口的标题（任务栏、Alt Tab 里看得到）。
    CaptureWindowTitle,
    MenuWindowTitle,
    /// 钉图读不到图、又没有别的原因时写在钉图上的话。
    PinUnreadable,
    PinClipboardNoImage,
    CaptureCopyFailed,
    CapturePinFailed,
    CaptureCopySaved,
    CapturePartialSaved,
    CapturePinSaved,
    /// 钉图上写的参考图取不到的原因（[`UnavailableReason`]）。
    PinLibraryNotRegistered,
    PinLibraryMissing,
    PinLibraryUnavailable,
    PinImageMissing,
    PinOriginalMissing,
    PinCaptureMissing,
}

/// 当前界面语言下的文字。
pub fn text(key: Text) -> &'static str {
    in_lang(interface_lang::current(), key)
}

pub(crate) fn in_lang(lang: &str, key: Text) -> &'static str {
    let en = lang == interface_lang::EN;
    match key {
        Text::TrayOpen => pick(en, "打开 Kinshoko", "Open Kinshoko"),
        Text::TrayCapture => pick(en, "截图", "Screenshot"),
        Text::TrayPinClipboard => pick(en, "钉住剪贴板", "Pin clipboard"),
        Text::TrayEdgeHide => pick(en, "收起钉图", "Hide pins"),
        Text::TrayShow => pick(en, "显示钉图", "Show pins"),
        Text::TrayEmpty => pick(en, "桌面上没有钉图", "No pins on the desktop"),
        Text::TrayNoImage => pick(en, "剪贴板没有图片", "No image in clipboard"),
        Text::TrayNews => pick(en, "订阅新图", "New images"),
        Text::TrayQuit => pick(en, "退出", "Quit"),
        Text::TrayBackingUp => pick(en, "Kinshoko：正在备份…", "Kinshoko: backing up…"),
        Text::TrayBackupFailed => pick(
            en,
            "Kinshoko：备份没有完成，下次再试。",
            "Kinshoko: the backup didn't finish. It will try again next time.",
        ),
        Text::TrayHintTitle => pick(
            en,
            "Kinshoko 还在托盘里",
            "Kinshoko is still in the system tray",
        ),
        Text::TrayHint => pick(
            en,
            "单击托盘图标重新打开，右键退出。图标可能收在任务栏右侧的“^”里。",
            "Click the tray icon to reopen it, or right-click to quit. The icon may be under ^ on the taskbar.",
        ),
        Text::StartupFailed => pick(en, "Kinshoko 无法启动", "Kinshoko couldn't start"),
        Text::FilterReferencePackage => pick(en, "参考组包", "Reference group package"),
        Text::FilterModelPackage => pick(en, "模型包", "Model package"),
        Text::FilterImages => pick(en, "图片", "Images"),
        Text::FilterSettingsBackup => pick(en, "偏好设置备份", "Settings backup"),
        Text::FilterSharePackage => pick(en, "Kinshoko 图库文件", "Kinshoko library file"),
        Text::FilterBackupFile => pick(en, "Kinshoko 备份文件", "Kinshoko backup file"),
        Text::FilterZip => pick(en, "zip 压缩包", "ZIP archive"),
        Text::DiagnosticsFileName => pick(en, "kinshoko-诊断信息", "kinshoko-diagnostics"),
        Text::ExeNotFound => pick(
            en,
            "无法找到 Kinshoko 程序所在的位置：{error}",
            "Couldn't find where the Kinshoko program is: {error}",
        ),
        Text::DataDirUnwritable => pick(
            en,
            "Kinshoko 无法写入数据文件夹：\n{root}\n\n原因：{error}\n\n\
             设置、自动标签模型等数据保存在 data 文件夹里。这个文件夹和 Kinshoko 程序放在一起。\
             请把 Kinshoko 安装到你能保存文件的位置（例如默认的 %LOCALAPPDATA%\\Kinshoko），\
             或允许当前账户在这个文件夹里保存文件，然后重新启动 Kinshoko。",
            "Kinshoko can't write to its data folder:\n{root}\n\nReason: {error}\n\n\
             Kinshoko keeps settings, tagging models and other data in the data folder next to the program. \
             Install Kinshoko somewhere the current user can write to (such as the default %LOCALAPPDATA%\\Kinshoko), \
             or give this folder write permission, then start Kinshoko again.",
        ),
        Text::DataMigrationFailed => pick(
            en,
            "Kinshoko 未能将所有数据移到新位置。\n\n原因：{error}\n\n部分数据还在 {staging}。请重新启动 Kinshoko，程序会先把数据放回原处，再试一次。",
            "Kinshoko couldn't finish moving its data.\n\nReason: {error}\n\nSome data is still in {staging}. Restart Kinshoko to put the data back in its original location and try again.",
        ),
        Text::DeskUnreadable => pick(
            en,
            "Kinshoko 读不出桌面上的参考组：\n{path}\n\n原因：{error}\n\n这个文件原样留着，没有改动。\
             把它挪到别处（或修好）后重新启动 Kinshoko；参考组本身都还在。",
            "Kinshoko can't read the reference group on the desktop:\n{path}\n\nReason: {error}\n\n\
             The file is left as it is. Move it somewhere else (or fix it), then start Kinshoko again; \
             your reference groups are all still there.",
        ),
        Text::CaptureWindowTitle => pick(en, "Kinshoko 截图", "Kinshoko screenshot"),
        Text::MenuWindowTitle => pick(en, "Kinshoko 菜单", "Kinshoko menu"),
        Text::PinUnreadable => pick(
            en,
            "参考图无法读取：图库没有打开，或原图已缺失",
            "Can't read the reference image: the library isn't open, or the original is missing",
        ),
        Text::CaptureCopyFailed => pick(
            en,
            "截图未能复制到剪贴板",
            "Couldn’t copy the screenshot to the clipboard.",
        ),
        Text::CapturePinFailed => pick(en, "未能钉住截图", "Couldn’t pin the screenshot."),
        Text::CaptureCopySaved => pick(
            en,
            "未能复制到剪贴板，可在截图历史中找回",
            "Copy failed. Find the image in Screenshots.",
        ),
        Text::CapturePartialSaved => pick(
            en,
            "已复制，部分应用可能无法粘贴。可在截图历史中找回",
            "Copied, but some apps may not paste it. See Screenshots.",
        ),
        Text::CapturePinSaved => pick(
            en,
            "未能钉住，可在截图历史中找回",
            "Couldn’t pin the image. Find it in Screenshots.",
        ),
        Text::PinClipboardNoImage => pick(
            en,
            "剪贴板里没有图片，未能钉住",
            "Nothing pinned: there's no image in the clipboard",
        ),
        Text::PinLibraryNotRegistered => pick(en, "这个图库还没有打开", "This library isn't open"),
        Text::PinLibraryMissing => pick(
            en,
            "{root} 处没有这个图库（移动盘没插，或图库搬了家）",
            "There's no library at {root} (the removable drive isn't connected, or the library has moved)",
        ),
        Text::PinLibraryUnavailable => pick(en, "图库未连接", "The library isn't connected"),
        Text::PinImageMissing => pick(
            en,
            "参考图已从图库中删除",
            "The reference image has been deleted from the library",
        ),
        Text::PinOriginalMissing => pick(en, "原图文件缺失", "The original file is missing"),
        Text::PinCaptureMissing => pick(
            en,
            "参考组里的截图文件缺失",
            "The screenshot file in the reference group is missing",
        ),
    }
}

/// 参考图此刻取不到的原因，按当前界面语言写在钉图上。
pub fn unavailable(reason: &UnavailableReason) -> String {
    match reason {
        UnavailableReason::LibraryNotRegistered => text(Text::PinLibraryNotRegistered).to_owned(),
        UnavailableReason::LibraryMissing { root } => {
            fill(Text::PinLibraryMissing, &[("root", root)])
        }
        UnavailableReason::LibraryUnavailable { .. } => {
            text(Text::PinLibraryUnavailable).to_owned()
        }
        UnavailableReason::ImageMissing => text(Text::PinImageMissing).to_owned(),
        UnavailableReason::OriginalMissing => text(Text::PinOriginalMissing).to_owned(),
        UnavailableReason::CaptureMissing => text(Text::PinCaptureMissing).to_owned(),
    }
}

/// 当前界面语言下的文字，`{名称}` 换成对应的值。
pub fn fill(key: Text, values: &[(&str, &str)]) -> String {
    values
        .iter()
        .fold(text(key).to_owned(), |text, (name, value)| {
            text.replace(&format!("{{{name}}}"), value)
        })
}

fn pick(en: bool, zh: &'static str, english: &'static str) -> &'static str {
    if en { english } else { zh }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chinese_is_the_text_of_1_0_and_english_follows_the_interface_language() {
        assert_eq!(
            in_lang(interface_lang::ZH_CN, Text::TrayOpen),
            "打开 Kinshoko"
        );
        assert_eq!(in_lang(interface_lang::ZH_CN, Text::TrayQuit), "退出");
        assert_eq!(in_lang(interface_lang::EN, Text::TrayQuit), "Quit");
        assert_eq!(
            in_lang(interface_lang::EN, Text::FilterReferencePackage),
            "Reference group package"
        );
    }

    #[test]
    fn only_saved_capture_notices_mention_history_in_both_languages() {
        for (lang, history) in [
            (interface_lang::ZH_CN, "截图历史"),
            (interface_lang::EN, "Screenshots"),
        ] {
            for key in [
                Text::CaptureCopySaved,
                Text::CapturePartialSaved,
                Text::CapturePinSaved,
            ] {
                assert!(in_lang(lang, key).contains(history));
            }
            for key in [Text::CaptureCopyFailed, Text::CapturePinFailed] {
                assert!(!in_lang(lang, key).contains(history));
            }
        }
    }

    #[test]
    fn the_empty_clipboard_notice_explains_why_nothing_was_pinned_in_both_languages() {
        assert_eq!(
            in_lang(interface_lang::ZH_CN, Text::PinClipboardNoImage),
            "剪贴板里没有图片，未能钉住"
        );
        assert_eq!(
            in_lang(interface_lang::EN, Text::PinClipboardNoImage),
            "Nothing pinned: there's no image in the clipboard"
        );
    }
}
