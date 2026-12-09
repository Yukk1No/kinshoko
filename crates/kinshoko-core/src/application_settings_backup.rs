//! Portable application configuration; no Library content or device registrations are replaced.
//! A durable undo journal makes the catalog/settings pair recover as one configuration.
//! 失败是有类型的 [`SettingsBackupError`]，由应用壳投影成错误代码（#873）。
use crate::error_projection::ErrorKind;
use crate::{
    AppSettings, SettingsError, SettingsSnapshot, ShortcutError,
    tag_catalog::{CatalogError, CatalogSettingsSnapshot, TagCatalog},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use std::sync::Mutex;
use ts_rs::TS;
const FORMAT: &str = "kinshoko-application-settings";
const JOURNAL: &str = "application-settings-restore.json";
/// 偏好设置里的界面状态与本机记录，判断“改没改过偏好”时不算。
const INTERFACE_STATE: &[&str] = &[
    "version",
    "inspectorWidth",
    "inspectorOpen",
    "wallDensity",
    "runLog",
    "usageLog",
    "updateChannel",
    "taggingModel",
    "taggingDevice",
    "autostart",
];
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
        if self.format != FORMAT || self.version != 1 {
            return Err(SettingsBackupError::Incompatible);
        }
        self.settings.validate()?;
        Ok(self.catalog.validate()?)
    }
}
fn read(path: &Path) -> Result<Package, SettingsBackupError> {
    let bytes = fs::read(path).map_err(SettingsBackupError::Unreadable)?;
    let package: Package = serde_json::from_slice(&bytes).map_err(SettingsBackupError::Invalid)?;
    package.validate()?;
    Ok(package)
}
fn write(path: &Path, package: &Package) -> Result<(), SettingsBackupError> {
    let parent = path.parent().ok_or(SettingsBackupError::NoLocation)?;
    fs::create_dir_all(parent)?;
    let temp = parent.join(format!(".settings-{}.tmp", uuid::Uuid::now_v7().simple()));
    let result = (|| -> Result<(), SettingsBackupError> {
        let mut file = File::create(&temp)?;
        file.write_all(&serde_json::to_vec_pretty(package).map_err(SettingsBackupError::Encode)?)?;
        file.sync_all()?;
        drop(file);
        Ok(fs::rename(&temp, path)?)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}
fn recover_in_place(
    settings: &mut AppSettings,
    catalog: &mut TagCatalog,
) -> Result<bool, SettingsBackupError> {
    let path = catalog.directory().join(JOURNAL);
    if !path.exists() {
        return Ok(false);
    }
    let previous = read(&path).map_err(|e| SettingsBackupError::RestorePending(Box::new(e)))?;
    catalog.replace_settings_snapshot(&previous.catalog)?;
    settings.replace(&previous.settings)?;
    fs::remove_file(&path)?;
    Ok(true)
}
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ApplicationSettingsPreview {
    pub fingerprint: String,
    pub safe_mode: bool,
    pub force_srgb: bool,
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
        if !data_dir.join(JOURNAL).exists() {
            return Ok(false);
        }
        let mut catalog = TagCatalog::open(data_dir)?;
        let mut settings = AppSettings::open(config_dir)?;
        recover_in_place(&mut settings, &mut catalog)
    }
    pub fn inspect(path: &Path) -> Result<ApplicationSettingsPreview, SettingsBackupError> {
        let bytes = fs::read(path).map_err(SettingsBackupError::Unreadable)?;
        let package: Package =
            serde_json::from_slice(&bytes).map_err(SettingsBackupError::Invalid)?;
        package.validate()?;
        Ok(ApplicationSettingsPreview {
            fingerprint: format!("{:x}", Sha256::digest(bytes)),
            safe_mode: package.settings.safe_mode(),
            force_srgb: package.settings.force_srgb(),
        })
    }
    pub fn export(
        settings: &AppSettings,
        catalog: &TagCatalog,
        path: &Path,
    ) -> Result<(), SettingsBackupError> {
        let _gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        if catalog.directory().join(JOURNAL).exists() {
            return Err(SettingsBackupError::RestoreUnfinished);
        }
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
        let _gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        if catalog.directory().join(JOURNAL).exists() {
            return Err(SettingsBackupError::RestoreUnfinished);
        }
        serde_json::to_vec_pretty(&Self::portable_package(settings, catalog)?)
            .map_err(SettingsBackupError::Encode)
    }
    fn portable_package(
        settings: &AppSettings,
        catalog: &TagCatalog,
    ) -> Result<Package, SettingsBackupError> {
        let package = Package {
            format: FORMAT.into(),
            version: 1,
            settings: settings.snapshot().complete_portable(),
            catalog: catalog.settings_snapshot()?.portable(),
        };
        package.validate()?;
        Ok(package)
    }
    /// 本机的偏好和新安装时不一样：改过快捷键、安全模式或标签显示等设置，或在统一标签目录里
    /// 留下了个人决定（近似对应、名称确认、删掉的别名）。窗口大小、面板开合这类界面状态不算。
    /// 从备份恢复时据此决定偏好设置默认勾不勾（ADR 0019）。
    pub fn has_custom_preferences(
        settings: &AppSettings,
        catalog: &TagCatalog,
    ) -> Result<bool, SettingsBackupError> {
        let portable =
            |snapshot: &SettingsSnapshot| -> Result<serde_json::Value, SettingsBackupError> {
                let mut value = serde_json::to_value(snapshot.complete_portable())
                    .map_err(SettingsBackupError::Encode)?;
                if let Some(map) = value.as_object_mut() {
                    for key in INTERFACE_STATE {
                        map.remove(*key);
                    }
                }
                Ok(value)
            };
        Ok(
            portable(&settings.snapshot())? != portable(&SettingsSnapshot::default())?
                || catalog.settings_snapshot()?.has_personal_decisions(),
        )
    }
    pub fn restore(
        settings: &mut AppSettings,
        catalog: &mut TagCatalog,
        path: &Path,
    ) -> Result<(), SettingsBackupError> {
        Self::restore_expected(settings, catalog, path, None)
    }
    pub fn restore_checked(
        settings: &mut AppSettings,
        catalog: &mut TagCatalog,
        path: &Path,
        fingerprint: &str,
    ) -> Result<(), SettingsBackupError> {
        Self::restore_expected(settings, catalog, path, Some(fingerprint))
    }
    fn restore_expected(
        settings: &mut AppSettings,
        catalog: &mut TagCatalog,
        path: &Path,
        fingerprint: Option<&str>,
    ) -> Result<(), SettingsBackupError> {
        let _gate = RESTORE_GATE.lock().unwrap_or_else(|e| e.into_inner());
        recover_in_place(settings, catalog)?;
        let bytes = fs::read(path)?;
        if fingerprint.is_some_and(|expected| expected != format!("{:x}", Sha256::digest(&bytes))) {
            return Err(SettingsBackupError::Changed);
        }
        let mut package: Package =
            serde_json::from_slice(&bytes).map_err(SettingsBackupError::Invalid)?;
        package.validate()?;
        package.settings = package.settings.complete_portable();
        let prepared = catalog.prepare_settings_replacement(&package.catalog)?;
        prepared.validate()?;
        let previous = Package {
            format: FORMAT.into(),
            version: 1,
            settings: settings.snapshot(),
            catalog: catalog.settings_snapshot()?,
        };
        let journal = catalog.directory().join(JOURNAL);
        write(&journal, &previous)?;
        let mut settings_published = false;
        let result = (|| -> Result<(), SettingsBackupError> {
            crate::library::fault::storage("settings_restore_after_journal")?;
            catalog.replace_settings_snapshot(&prepared)?;
            crate::library::fault::storage("settings_restore_after_catalog")?;
            settings.replace(&package.settings)?;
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
