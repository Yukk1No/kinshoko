//! 偏好设置包（GLOSSARY）：便携的偏好与统一标签目录的个人决定。恢复时只换可带走的设置，本机的
//! 设置、资料库内容与设备登记不动。读入口只收字节，字节从哪来（单独的文件或备份文件里的一段）见
//! [`SettingsSource`]。一份持久的回退记录让目录与设置作为一份配置一起恢复或一起回退。
//! 失败是有类型的 [`SettingsBackupError`]，由应用壳投影成错误代码（#873）。
use crate::error_projection::ErrorKind;
use crate::{
    AppSettings, SettingsError, SettingsSnapshot, ShortcutError,
    tag_catalog::{CatalogError, CatalogSettingsSnapshot, TagCatalog},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use ts_rs::TS;
const FORMAT: &str = "kinshoko-application-settings";
const JOURNAL: &str = "application-settings-restore.json";
static RESTORE_GATE: Mutex<()> = Mutex::new(());

/// 程序设置备份、读取与恢复失败的原因。交给界面时转成错误代码；`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum SettingsBackupError {
    /// 不是这个版本认识的程序设置备份。
    Incompatible,
    /// 备份里的设置由不兼容的版本写出。
    PackageIncompatible,
    /// 备份里的设置让多个动作共用一个快捷键。
    PackageSharedShortcut,
    /// 备份里的某个快捷键写法不对。
    Shortcut(ShortcutError),
    /// 备份文件的位置没有上级目录。
    NoLocation,
    /// 备份文件不是 `.kinshoko-settings`。
    Extension,
    /// 确认替换范围之后备份文件变了。
    Changed,
    /// 还有没收尾的恢复，先重启再备份。
    RestoreUnfinished,
    /// 读不了备份文件。
    Unreadable(io::Error),
    /// 备份文件不是有效的程序设置备份。
    Invalid(serde_json::Error),
    /// 读不懂上次没做完的恢复留下的记录，没法回退。
    RestorePending(Box<SettingsBackupError>),
    /// 恢复失败（`cause`）后回退也没做完（`rollback`）；`journal_kept`：恢复记录还留着。
    RollbackIncomplete {
        cause: Box<SettingsBackupError>,
        rollback: Box<SettingsBackupError>,
        journal_kept: bool,
    },
    /// 统一标签目录读写失败。
    Catalog(CatalogError),
    /// 设置文件读写失败。
    Settings(SettingsError),
    /// 写备份或恢复记录时的文件错误。
    Io(io::Error),
    /// 备份内容编码失败。
    Encode(serde_json::Error),
    /// 测试注入的存储故障。
    Storage(rusqlite::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for SettingsBackupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        use SettingsBackupError as E;
        match self {
            E::Incompatible => {
                f.write_str("不是兼容的程序设置备份，请更新 Kinshoko 或选择其他备份")
            }
            E::PackageIncompatible => f.write_str("设置包由不兼容版本创建，请更新 Kinshoko"),
            E::PackageSharedShortcut => f.write_str("设置包中多个动作使用同一快捷键"),
            E::Shortcut(e) => e.fmt(f),
            E::NoLocation => f.write_str("请选择备份文件位置"),
            E::Extension => f.write_str("程序设置备份文件必须使用 .kinshoko-settings 扩展名"),
            E::Changed => f.write_str("备份文件已变化，请重新读取并确认替换范围"),
            E::RestoreUnfinished => f.write_str("上次设置恢复尚未完成，请重启后再备份"),
            E::Unreadable(e) => write!(f, "无法读取程序设置备份：{e}"),
            E::Invalid(e) => write!(f, "程序设置备份无效：{e}"),
            E::RestorePending(e) => write!(f, "上次设置恢复尚未完成：{e}"),
            E::RollbackIncomplete {
                cause,
                rollback,
                journal_kept: true,
            } => write!(f, "{cause}；恢复记录保留，请重启：{rollback}"),
            E::RollbackIncomplete {
                cause,
                rollback,
                journal_kept: false,
            } => write!(f, "{cause}；回退未完成，请重启：{rollback}"),
            E::Catalog(e) => e.fmt(f),
            E::Settings(e) => e.fmt(f),
            E::Io(e) => e.fmt(f),
            E::Encode(e) => e.fmt(f),
            E::Storage(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for SettingsBackupError {}

macro_rules! from_cause {
    ($($error:ty => $variant:ident),* $(,)?) => {$(
        impl From<$error> for SettingsBackupError {
            fn from(e: $error) -> Self {
                Self::$variant(e)
            }
        }
    )*};
}

from_cause!(
    ShortcutError => Shortcut,
    CatalogError => Catalog,
    SettingsError => Settings,
    io::Error => Io,
    rusqlite::Error => Storage,
);

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Package {
    format: String,
    version: u32,
    settings: SettingsSnapshot,
    catalog: CatalogSettingsSnapshot,
}
impl Package {
    fn validate(&self) -> Result<(), SettingsBackupError> {
        self.validate_with(|| Err(SettingsBackupError::PackageSharedShortcut))
    }

    fn validate_with(
        &self,
        shared_shortcut: impl FnMut() -> Result<(), SettingsBackupError>,
    ) -> Result<(), SettingsBackupError> {
        if self.format != FORMAT || self.version != 1 {
            return Err(SettingsBackupError::Incompatible);
        }
        self.settings.validate(shared_shortcut)?;
        Ok(self.catalog.validate()?)
    }
}
fn fingerprint_of(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn parse(bytes: &[u8]) -> Result<Package, SettingsBackupError> {
    let package: Package = serde_json::from_slice(bytes).map_err(SettingsBackupError::Invalid)?;
    package.validate()?;
    Ok(package)
}

fn parse_journal(bytes: &[u8]) -> Result<(Package, bool), SettingsBackupError> {
    let previous: Package = serde_json::from_slice(bytes).map_err(SettingsBackupError::Invalid)?;
    // Roll back the user's exact bindings. Registration reports the occupied key
    // in Settings. Still check every remaining key and the entire catalog.
    let mut conflict = false;
    previous.validate_with(|| {
        conflict = true;
        Ok(())
    })?;
    Ok((previous, conflict))
}

fn write_journal(path: &Path, previous: &Package) -> Result<(), SettingsBackupError> {
    let bytes = serde_json::to_vec_pretty(previous).map_err(SettingsBackupError::Encode)?;
    // Check the exact bytes startup will replay, including nested unknown settings.
    parse_journal(&bytes)?;
    Ok(crate::atomic_file::replace_shared(path, &bytes)?)
}

fn write(path: &Path, package: &Package) -> Result<(), SettingsBackupError> {
    let parent = path.parent().ok_or(SettingsBackupError::NoLocation)?;
    fs::create_dir_all(parent)?;
    let bytes = serde_json::to_vec_pretty(package).map_err(SettingsBackupError::Encode)?;
    Ok(crate::atomic_file::replace_shared(path, &bytes)?)
}
fn recover_in_place(
    settings: &mut AppSettings,
    catalog: &mut TagCatalog,
) -> Result<bool, SettingsBackupError> {
    let path = catalog.directory().join(JOURNAL);
    if !path.try_exists()? {
        return Ok(false);
    }
    let (mut previous, conflict) = ApplicationSettingsBackup::read_file(&path)
        .and_then(|bytes| parse_journal(&bytes))
        .map_err(|e| SettingsBackupError::RestorePending(Box::new(e)))?;
    settings.preserve_tagging_choice(&mut previous.settings);
    catalog.replace_settings_snapshot(&previous.catalog)?;
    settings.replace(&previous.settings)?;
    if conflict {
        // Consume the journal only after both writes, retaining the original bytes.
        let id = uuid::Uuid::new_v4();
        fs::rename(&path, path.with_extension(format!("conflict-{id}.json")))?;
        crate::diagnostics::warn(
            "settings restore",
            "Reassign the conflicting shortcut in Settings",
        );
    } else {
        fs::remove_file(&path)?;
    }
    Ok(true)
}
/// 偏好设置包的来历：单独导出的文件，或备份文件里的偏好设置段（同一格式，ADR 0019）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export)]
pub enum SettingsSource {
    /// `.kinshoko-settings` 文件。
    File { path: PathBuf },
    /// 备份文件 `path` 里的偏好设置段；`package_id` 是打开预览时那一份。
    BackupFile { path: PathBuf, package_id: String },
}
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ApplicationSettingsPreview {
    pub fingerprint: String,
    pub safe_mode: bool,
}
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ApplicationSettingsRestored {
    pub settings: crate::ShellSettingsView,
    pub safe_mode: bool,
    /// 设置已恢复，但没有完全生效的部分。
    pub problems: Vec<ErrorKind>,
}
pub struct ApplicationSettingsBackup;
impl ApplicationSettingsBackup {
    /// Call before opening the live shell/catalog. Interrupted restores roll back completely.
    pub fn recover(data_dir: &Path, config_dir: &Path) -> Result<bool, SettingsBackupError> {
        let _gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        if !data_dir.join(JOURNAL).try_exists()? {
            return Ok(false);
        }
        let mut catalog = TagCatalog::open(data_dir)?;
        let mut settings = AppSettings::open(config_dir)?;
        recover_in_place(&mut settings, &mut catalog)
    }
    /// 读单独导出的偏好设置文件的字节。
    pub fn read_file(path: &Path) -> Result<Vec<u8>, SettingsBackupError> {
        fs::read(path).map_err(SettingsBackupError::Unreadable)
    }
    /// 偏好设置包 `bytes` 能否恢复，恢复后安全模式是什么；`fingerprint` 交给
    /// [`Self::restore_checked`]，确认之后包变了就不恢复。
    pub fn inspect(bytes: &[u8]) -> Result<ApplicationSettingsPreview, SettingsBackupError> {
        let package = parse(bytes)?;
        Ok(ApplicationSettingsPreview {
            fingerprint: fingerprint_of(bytes),
            safe_mode: package.settings.safe_mode(),
        })
    }
    pub fn export(
        settings: &AppSettings,
        catalog: &TagCatalog,
        path: &Path,
    ) -> Result<(), SettingsBackupError> {
        let _gate = Self::export_guard(catalog)?;
        if path
            .extension()
            .is_none_or(|ext| ext != "kinshoko-settings")
        {
            return Err(SettingsBackupError::Extension);
        }
        write(path, &Self::portable_package(settings, catalog)?)
    }
    /// 与 [`Self::export`] 同一格式的偏好设置包字节，供备份包内嵌（ADR 0019）。调用方持有设置与
    /// 统一标签目录的锁。
    pub fn export_bytes(
        settings: &AppSettings,
        catalog: &TagCatalog,
    ) -> Result<Vec<u8>, SettingsBackupError> {
        let _gate = Self::export_guard(catalog)?;
        serde_json::to_vec_pretty(&Self::portable_package(settings, catalog)?)
            .map_err(SettingsBackupError::Encode)
    }
    fn export_guard(
        catalog: &TagCatalog,
    ) -> Result<std::sync::MutexGuard<'static, ()>, SettingsBackupError> {
        let gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        if catalog.directory().join(JOURNAL).try_exists()? {
            return Err(SettingsBackupError::RestoreUnfinished);
        }
        Ok(gate)
    }

    fn portable_package(
        settings: &AppSettings,
        catalog: &TagCatalog,
    ) -> Result<Package, SettingsBackupError> {
        let mut package = Package {
            format: FORMAT.into(),
            version: 1,
            settings: settings.snapshot(),
            catalog: catalog.settings_snapshot()?.portable(),
        };
        package.validate()?;
        package.settings = package.settings.portable();
        Ok(package)
    }
    /// 本机的偏好和新安装时不一样：改过快捷键、安全模式或标签显示等设置，或在统一标签目录里
    /// 留下了个人决定（近似对应、名称确认、删掉的别名）。窗口大小、面板开合这类界面状态不算。
    /// 从备份恢复时据此决定偏好设置默认勾不勾（ADR 0019）。
    pub fn has_custom_preferences(
        settings: &AppSettings,
        catalog: &TagCatalog,
    ) -> Result<bool, SettingsBackupError> {
        let portable = |s: SettingsSnapshot| {
            serde_json::to_value(s.portable()).map_err(SettingsBackupError::Encode)
        };
        Ok(
            portable(settings.snapshot())? != portable(SettingsSnapshot::default())?
                || catalog.settings_snapshot()?.has_personal_decisions(),
        )
    }
    /// 用偏好设置包 `bytes` 替换统一标签目录里的个人决定与可带走的设置，本机的设置保留；这是恢复
    /// 唯一的入口。`fingerprint` 是画师确认时 [`Self::inspect`] 给的指纹：包在那之后变了就不做
    /// （[`SettingsBackupError::Changed`]）。
    pub fn restore_checked(
        settings: &mut AppSettings,
        catalog: &mut TagCatalog,
        bytes: &[u8],
        fingerprint: &str,
    ) -> Result<(), SettingsBackupError> {
        let _gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        recover_in_place(settings, catalog)?;
        if fingerprint != fingerprint_of(bytes) {
            return Err(SettingsBackupError::Changed);
        }
        let package = parse(bytes)?;
        let next = settings.snapshot().with_portable_from(package.settings);
        let prepared = catalog.prepare_settings_replacement(&package.catalog)?;
        prepared.validate()?;
        let previous = Package {
            format: FORMAT.into(),
            version: 1,
            settings: settings.snapshot(),
            catalog: catalog.settings_snapshot()?,
        };
        let journal = catalog.directory().join(JOURNAL);
        write_journal(&journal, &previous)?;
        let mut settings_published = false;
        let result = (|| -> Result<(), SettingsBackupError> {
            crate::library::fault::storage("settings_restore_after_journal")?;
            catalog.replace_settings_snapshot(&prepared)?;
            crate::library::fault::storage("settings_restore_after_catalog")?;
            settings.replace(&next)?;
            settings_published = true;
            crate::library::fault::storage("settings_restore_after_settings")?;
            // Deleting the durable undo journal is the publication point for the whole pair.
            Ok(fs::remove_file(&journal)?)
        })();
        let Err(error) = result else {
            return Ok(());
        };
        let rolled_back = (|| {
            catalog
                .replace_settings_snapshot(&previous.catalog)
                .map_err(|rollback| (rollback.into(), false))?;
            if settings_published {
                settings
                    .replace(&previous.settings)
                    .map_err(|rollback| (rollback.into(), false))?;
            }
            fs::remove_file(&journal).map_err(|rollback| (rollback.into(), true))
        })();
        Err(match rolled_back {
            Ok(()) => error,
            Err((rollback, journal_kept)) => SettingsBackupError::RollbackIncomplete {
                cause: Box::new(error),
                rollback: Box::new(rollback),
                journal_kept,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tagging::Device;

    fn leave_journal(settings: &AppSettings, catalog: &TagCatalog) {
        let previous = Package {
            format: FORMAT.into(),
            version: 1,
            settings: settings.snapshot(),
            catalog: catalog.settings_snapshot().unwrap(),
        };
        write(&catalog.directory().join(JOURNAL), &previous).unwrap();
    }

    #[test]
    fn startup_retries_an_interrupted_rollback_without_undoing_a_later_cpu_choice() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut settings = AppSettings::open(root).unwrap();
        settings.set_autostart(false).unwrap();
        settings.set_run_log(false).unwrap();
        leave_journal(&settings, &TagCatalog::open(root).unwrap());
        settings.set_autostart(true).unwrap();
        settings.set_run_log(true).unwrap();
        settings.set_show_approx_source(true).unwrap();
        settings.set_tagging_device(Some(Device::Cpu)).unwrap();

        let blocked = root.join("settings.json.tmp");
        fs::create_dir(&blocked).unwrap();
        assert!(matches!(
            ApplicationSettingsBackup::recover(root, root),
            Err(SettingsBackupError::Settings(SettingsError::Io(_)))
        ));
        assert!(root.join(JOURNAL).is_file());
        let unchanged = AppSettings::open(root).unwrap();
        assert!(unchanged.show_approx_source());
        assert_eq!(unchanged.tagging_device(), Some(Device::Cpu));
        fs::remove_dir(blocked).unwrap();

        assert!(ApplicationSettingsBackup::recover(root, root).unwrap());
        let saved = AppSettings::open(root).unwrap();
        assert!(!saved.autostart());
        assert!(!saved.run_log());
        assert!(!saved.show_approx_source());
        assert_eq!(saved.tagging_device(), Some(Device::Cpu));
        assert!(!ApplicationSettingsBackup::recover(root, root).unwrap());
    }

    #[test]
    fn a_confirmed_retry_applies_portable_preferences_and_keeps_cpu() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::open(dir.path()).unwrap();
        let mut catalog = TagCatalog::open(dir.path()).unwrap();
        settings.set_show_approx_source(true).unwrap();
        let bytes = ApplicationSettingsBackup::export_bytes(&settings, &catalog).unwrap();
        let preview = ApplicationSettingsBackup::inspect(&bytes).unwrap();
        settings.set_show_approx_source(false).unwrap();
        leave_journal(&settings, &catalog);
        settings.set_tagging_device(Some(Device::Cpu)).unwrap();
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &bytes,
            &preview.fingerprint,
        )
        .unwrap();
        let saved = AppSettings::open(dir.path()).unwrap();
        for current in [&settings, &saved] {
            assert!(current.show_approx_source());
            assert_eq!(current.tagging_device(), Some(Device::Cpu));
        }
    }

    #[test]
    fn replay_preserves_both_device_keys_and_an_explicit_return_to_automatic() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("settings.json");
        let legacy = "pixai-v1.0-fp16-chunked";
        let catalog = TagCatalog::open(root).unwrap();
        for (device, expected) in [(None, Device::DirectMl), (Some("cpu"), Device::Cpu)] {
            leave_journal(&AppSettings::open(root).unwrap(), &catalog);
            let file = serde_json::json!({
                "version": 1, "taggingModel": legacy, "taggingDevice": device
            });
            fs::write(&path, file.to_string()).unwrap();
            assert!(ApplicationSettingsBackup::recover(root, root).unwrap());
            let saved = AppSettings::open(root).unwrap();
            assert_eq!(saved.tagging_device(), Some(expected));
            let raw = serde_json::to_value(saved.snapshot()).unwrap();
            assert_eq!(raw["taggingModel"], legacy);
            assert_eq!(raw["taggingDevice"], file["taggingDevice"]);
        }
        let mut settings = AppSettings::open(root).unwrap();
        leave_journal(&settings, &catalog);
        settings.set_tagging_device(None).unwrap();
        assert!(ApplicationSettingsBackup::recover(root, root).unwrap());
        assert_eq!(AppSettings::open(root).unwrap().tagging_device(), None);
        let raw: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert!(raw["taggingModel"].is_null());
        assert!(raw["taggingDevice"].is_null());
    }

    fn retry_after_settings_move(confirmed: bool) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut settings = AppSettings::open(root).unwrap();
        let mut catalog = TagCatalog::open(root).unwrap();
        settings.set_autostart(true).unwrap();
        settings.set_tagging_device(Some(Device::DirectMl)).unwrap();
        settings.set_show_approx_source(true).unwrap();
        let bytes = ApplicationSettingsBackup::export_bytes(&settings, &catalog).unwrap();
        let preview = ApplicationSettingsBackup::inspect(&bytes).unwrap();
        let fingerprint = if confirmed {
            preview.fingerprint.as_str()
        } else {
            "stale"
        };
        settings.set_show_approx_source(false).unwrap();
        leave_journal(&settings, &catalog);
        settings.set_autostart(false).unwrap();
        let cpu = Some(Device::Cpu);
        settings.set_tagging_device(cpu).unwrap();
        assert_eq!(AppSettings::open(root).unwrap().tagging_device(), cpu);
        fs::rename(root.join("settings.json"), root.join("moved.json")).unwrap();

        let blocked = root.join("settings.json.tmp");
        fs::create_dir(&blocked).unwrap();
        let failed = ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &bytes,
            fingerprint,
        );
        assert!(matches!(
            failed,
            Err(SettingsBackupError::Settings(SettingsError::Io(_)))
        ));
        assert!(root.join(JOURNAL).is_file());
        assert_eq!(settings.tagging_device(), cpu);
        fs::remove_dir(blocked).unwrap();

        let result = ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &bytes,
            fingerprint,
        );
        if confirmed {
            result.unwrap();
        } else {
            assert!(matches!(result, Err(SettingsBackupError::Changed)));
        }
        assert!(!root.join(JOURNAL).exists());
        let reopened = AppSettings::open(root).unwrap();
        for current in [&settings, &reopened] {
            assert!(current.autostart());
            assert_eq!(current.show_approx_source(), confirmed);
        }
        let actual = (settings.tagging_device(), reopened.tagging_device());
        assert_eq!(actual, (cpu, cpu));
    }

    #[test]
    fn confirmed_retry_keeps_saved_cpu_after_settings_move() {
        retry_after_settings_move(true);
    }

    #[test]
    fn stale_retry_keeps_saved_cpu_after_settings_move() {
        retry_after_settings_move(false);
    }

    #[test]
    fn never_saved_defaults_and_explicit_auto_differ_after_settings_move() {
        for explicit in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let path = root.join("settings.json");
            let mut catalog = TagCatalog::open(root).unwrap();
            let legacy = r#"{"taggingModel":"pixai-v1.0-fp16-chunked"}"#;
            fs::write(&path, legacy).unwrap();
            let original = AppSettings::open(root).unwrap();
            let bytes = ApplicationSettingsBackup::export_bytes(&original, &catalog).unwrap();
            leave_journal(&original, &catalog);
            fs::remove_file(&path).unwrap();
            let mut settings = AppSettings::open(root).unwrap();
            if explicit {
                settings.set_tagging_device(None).unwrap();
                fs::rename(&path, root.join("moved.json")).unwrap();
            }
            let result = ApplicationSettingsBackup::restore_checked(
                &mut settings,
                &mut catalog,
                &bytes,
                "stale",
            );
            assert!(matches!(result, Err(SettingsBackupError::Changed)));
            let expected = (!explicit).then_some(Device::DirectMl);
            assert_eq!(settings.tagging_device(), expected);
            assert_eq!(AppSettings::open(root).unwrap().tagging_device(), expected);
        }
    }

    #[test]
    fn retry_preserves_loaded_legacy_keys_after_settings_move() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("settings.json");
        let mut catalog = TagCatalog::open(root).unwrap();
        let original = AppSettings::open(root).unwrap();
        let bytes = ApplicationSettingsBackup::export_bytes(&original, &catalog).unwrap();
        leave_journal(&original, &catalog);
        let legacy = "pixai-v1.0-fp32-chunked";
        let file = serde_json::json!({ "taggingModel": legacy });
        fs::write(&path, file.to_string()).unwrap();
        let mut settings = AppSettings::open(root).unwrap();
        fs::rename(&path, root.join("moved.json")).unwrap();
        let result = ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &bytes,
            "stale",
        );
        assert!(matches!(result, Err(SettingsBackupError::Changed)));
        assert_eq!(settings.tagging_device(), Some(Device::Cpu));
        let raw: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        assert_eq!(raw["taggingModel"], legacy);
        assert!(raw["taggingDevice"].is_null());
    }

    #[test]
    fn failed_first_writes_do_not_let_defaults_override_the_journal() {
        for damaged in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let path = root.join("settings.json");
            let mut catalog = TagCatalog::open(root).unwrap();
            let mut original = AppSettings::open(root).unwrap();
            let cpu = Some(Device::Cpu);
            original.set_tagging_device(cpu).unwrap();
            leave_journal(&original, &catalog);
            if damaged {
                fs::write(&path, "{").unwrap();
            } else {
                fs::remove_file(&path).unwrap();
            }
            let mut settings = AppSettings::open(root).unwrap();
            let blocked = root.join("settings.json.tmp");
            fs::create_dir(&blocked).unwrap();
            assert!(matches!(
                settings.set_tagging_device(Some(Device::DirectMl)),
                Err(SettingsError::Io(_))
            ));
            if damaged {
                settings.remember_update_channel().unwrap();
                assert_eq!(fs::read_to_string(&path).unwrap(), "{");
            } else {
                assert!(matches!(
                    settings.remember_update_channel(),
                    Err(SettingsError::Io(_))
                ));
                assert!(!path.exists());
            }
            assert!(matches!(
                recover_in_place(&mut settings, &mut catalog),
                Err(SettingsBackupError::Settings(SettingsError::Io(_)))
            ));
            assert_eq!(settings.tagging_device(), None);
            assert!(root.join(JOURNAL).is_file());

            fs::remove_dir(blocked).unwrap();
            assert!(recover_in_place(&mut settings, &mut catalog).unwrap());
            assert_eq!(settings.tagging_device(), cpu);
            assert_eq!(AppSettings::open(root).unwrap().tagging_device(), cpu);
            let default = settings.update_channel();
            settings.remember_update_channel().unwrap();
            let raw: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            assert_eq!(raw["updateChannel"], serde_json::json!(default));
        }
    }

    #[test]
    fn a_failed_change_keeps_the_choice_saved_after_damage() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let path = root.join("settings.json");
        let mut catalog = TagCatalog::open(root).unwrap();
        leave_journal(&AppSettings::open(root).unwrap(), &catalog);
        fs::write(&path, "{").unwrap();
        let mut settings = AppSettings::open(root).unwrap();
        let cpu = Some(Device::Cpu);
        settings.set_tagging_device(cpu).unwrap();
        fs::rename(&path, root.join("moved.json")).unwrap();

        let blocked = root.join("settings.json.tmp");
        fs::create_dir(&blocked).unwrap();
        assert!(matches!(
            settings.set_tagging_device(None),
            Err(SettingsError::Io(_))
        ));
        assert_eq!(settings.tagging_device(), cpu);
        fs::remove_dir(blocked).unwrap();
        assert!(recover_in_place(&mut settings, &mut catalog).unwrap());
        assert_eq!(settings.tagging_device(), cpu);
        assert_eq!(AppSettings::open(root).unwrap().tagging_device(), cpu);

        settings.set_tagging_device(None).unwrap();
        assert_eq!(AppSettings::open(root).unwrap().tagging_device(), None);
    }

    #[test]
    fn damaged_settings_do_not_replace_a_journal_choice_with_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let config = dir.path().join("config");
        let mut settings = AppSettings::open(&config).unwrap();
        settings.set_tagging_device(Some(Device::Cpu)).unwrap();
        leave_journal(&settings, &TagCatalog::open(&data).unwrap());
        let damaged = br#"{"taggingDevice":"unknown","autostart":true,"subscriptions":true}"#;
        fs::write(config.join("settings.json"), damaged).unwrap();

        assert!(ApplicationSettingsBackup::recover(&data, &config).unwrap());
        let saved = AppSettings::open(&config).unwrap();
        assert_eq!(saved.tagging_device(), Some(Device::Cpu));
        let broken = fs::read(config.join("settings.broken.json")).unwrap();
        assert_eq!(broken.as_slice(), damaged);
        assert!(!data.join(JOURNAL).exists());
    }

    #[test]
    fn unreadable_settings_leave_recovery_pending_and_missing_settings_use_the_journal() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut settings = AppSettings::open(root).unwrap();
        settings.set_tagging_device(Some(Device::Cpu)).unwrap();
        leave_journal(&settings, &TagCatalog::open(root).unwrap());
        let path = root.join("settings.json");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(matches!(
            ApplicationSettingsBackup::recover(root, root),
            Err(SettingsBackupError::Settings(SettingsError::Io(_)))
        ));
        assert!(root.join(JOURNAL).is_file());
        fs::remove_dir(path).unwrap();
        assert!(ApplicationSettingsBackup::recover(root, root).unwrap());
        let saved = AppSettings::open(root).unwrap();
        assert_eq!(saved.tagging_device(), Some(Device::Cpu));
    }
}
