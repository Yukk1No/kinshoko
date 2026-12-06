//! 程序设置备份与恢复失败的原因换成错误代码（#873），代码与参数与迁移前相同。

use crate::application_settings_backup::SettingsBackupError;
use crate::error_projection::ErrorKind;

project_error!(SettingsBackupError as E {
    unit {
        Incompatible => SettingsBackupIncompatible, PackageIncompatible => SettingsPackageIncompatible,
        PackageSharedShortcut => SettingsPackageSharedShortcut, NoLocation => SettingsBackupNoLocation,
        Extension => SettingsBackupExtension, Changed => SettingsBackupChanged,
        RestoreUnfinished => SettingsRestoreUnfinished,
    }
    detail {
        Unreadable => SettingsBackupUnreadable,
        Invalid => SettingsBackupInvalid,
        // 与其他底层库错误一样，按系统错误附上原文。
        Io => System,
        Encode => System,
        Storage => System,
    }
    boxed_cause { RestorePending => SettingsRestorePending }
    forward { Shortcut, Catalog, Settings }
    map {
        E::RollbackIncomplete { cause, rollback, journal_kept } => Self::SettingsRollbackIncomplete {
            cause: Box::new((*cause).into()),
            rollback: Box::new((*rollback).into()),
            journal_kept,
        },
    }
});
