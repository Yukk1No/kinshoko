//! 程序设置备份失败时的错误代码与日志原文（接 `application_settings_backup.rs`）。

use super::*;

/// 程序设置备份失败时交给界面的错误代码与日志原文，与迁移前的命令包装相同（#873）。
#[test]
fn settings_backup_failures_keep_their_codes_and_log_text() {
    use kinshoko_core::application_settings_backup::SettingsBackupError as E;
    use kinshoko_core::error_projection::ErrorKind;
    use serde_json::{Value, json};
    fn wire(error: E) -> (Value, String) {
        let text = error.to_string();
        (serde_json::to_value(ErrorKind::from(error)).unwrap(), text)
    }
    fn edited(path: &Path, edit: impl FnOnce(&mut Value)) -> E {
        let mut package: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        edit(&mut package);
        let changed = path.with_file_name("changed.kinshoko-settings");
        std::fs::write(&changed, serde_json::to_vec(&package).unwrap()).unwrap();
        ApplicationSettingsBackup::inspect(&changed).unwrap_err()
    }

    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("app");
    let config = dir.path().join("config");
    let mut catalog = TagCatalog::open(&data).unwrap();
    let mut settings = AppSettings::open(&config).unwrap();
    let path = dir.path().join("backup.kinshoko-settings");

    let error = ApplicationSettingsBackup::export(&settings, &catalog, &dir.path().join("b.json"))
        .unwrap_err();
    assert!(matches!(error, E::Extension));
    assert_eq!(
        wire(error),
        (
            json!({ "code": "settingsBackupExtension" }),
            "程序设置备份文件必须使用 .kinshoko-settings 扩展名".to_owned()
        )
    );

    let error = ApplicationSettingsBackup::inspect(&path).unwrap_err();
    assert!(matches!(error, E::Unreadable(_)));
    let (code, text) = wire(error);
    let detail = code["detail"].as_str().unwrap().to_owned();
    assert_eq!(
        (code, text),
        (
            json!({ "code": "settingsBackupUnreadable", "detail": detail }),
            format!("无法读取程序设置备份：{detail}")
        )
    );

    std::fs::write(&path, b"{").unwrap();
    let error = ApplicationSettingsBackup::inspect(&path).unwrap_err();
    assert!(matches!(error, E::Invalid(_)));
    let (code, text) = wire(error);
    let detail = code["detail"].as_str().unwrap().to_owned();
    assert_eq!(
        (code, text),
        (
            json!({ "code": "settingsBackupInvalid", "detail": detail }),
            format!("程序设置备份无效：{detail}")
        )
    );

    ApplicationSettingsBackup::export(&settings, &catalog, &path).unwrap();
    assert_eq!(
        wire(edited(&path, |p| p["version"] = 999.into())),
        (
            json!({ "code": "settingsBackupIncompatible" }),
            "不是兼容的程序设置备份，请更新 Kinshoko 或选择其他备份".to_owned()
        )
    );
    assert_eq!(
        wire(edited(&path, |p| p["settings"]["version"] = 999.into())),
        (
            json!({ "code": "settingsPackageIncompatible" }),
            "设置包由不兼容版本创建，请更新 Kinshoko".to_owned()
        )
    );
    assert_eq!(
        wire(edited(&path, |p| {
            p["settings"]["shortcuts"] =
                json!({ "capture": "Ctrl+Shift+K", "pinClipboard": "Ctrl+Shift+K" })
        })),
        (
            json!({ "code": "settingsPackageSharedShortcut" }),
            "设置包中多个动作使用同一快捷键".to_owned()
        )
    );
    let error = edited(&path, |p| {
        p["settings"]["shortcuts"] = json!({ "capture": "Ctrl+A+B" })
    });
    assert!(matches!(error, E::Shortcut(_)));
    assert_eq!(wire(error).0, json!({ "code": "shortcutTwoMainKeys" }));

    // 中断的恢复留下的记录读不懂：备份先拒绝，恢复与重启时的回退带着原因报告。
    std::fs::write(data.join("application-settings-restore.json"), b"{").unwrap();
    assert_eq!(
        wire(ApplicationSettingsBackup::export(&settings, &catalog, &path).unwrap_err()),
        (
            json!({ "code": "settingsRestoreUnfinished" }),
            "上次设置恢复尚未完成，请重启后再备份".to_owned()
        )
    );
    let fingerprint = ApplicationSettingsBackup::inspect(&path)
        .unwrap()
        .fingerprint;
    for error in [
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &path,
            &fingerprint,
        )
        .unwrap_err(),
        ApplicationSettingsBackup::recover(&data, &config).unwrap_err(),
    ] {
        assert!(matches!(&error, E::RestorePending(cause) if matches!(**cause, E::Invalid(_))));
        let (code, text) = wire(error);
        let detail = code["cause"]["detail"].as_str().unwrap().to_owned();
        assert_eq!(
            (code, text),
            (
                json!({
                    "code": "settingsRestorePending",
                    "cause": { "code": "settingsBackupInvalid", "detail": detail }
                }),
                format!("上次设置恢复尚未完成：程序设置备份无效：{detail}")
            )
        );
    }
    std::fs::remove_file(data.join("application-settings-restore.json")).unwrap();

    let error = ApplicationSettingsBackup::restore_checked(&mut settings, &mut catalog, &path, "0")
        .unwrap_err();
    assert_eq!(
        wire(error),
        (
            json!({ "code": "settingsBackupChanged" }),
            "备份文件已变化，请重新读取并确认替换范围".to_owned()
        )
    );

    // 应用壳启动时把回退失败包成 io::Error 交给 Tauri。
    assert_eq!(
        std::io::Error::other(E::Changed).to_string(),
        E::Changed.to_string()
    );

    for (journal_kept, joined) in [(true, "恢复记录保留"), (false, "回退未完成")] {
        let error = E::RollbackIncomplete {
            cause: Box::new(E::Changed),
            rollback: Box::new(E::Io(std::io::Error::other("磁盘已满"))),
            journal_kept,
        };
        assert_eq!(
            wire(error),
            (
                json!({
                    "code": "settingsRollbackIncomplete",
                    "cause": { "code": "settingsBackupChanged" },
                    "rollback": { "code": "system", "detail": "磁盘已满" },
                    "journalKept": journal_kept
                }),
                format!("备份文件已变化，请重新读取并确认替换范围；{joined}，请重启：磁盘已满")
            )
        );
    }
}
