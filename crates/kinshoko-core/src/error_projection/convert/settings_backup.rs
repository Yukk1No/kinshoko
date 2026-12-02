//! 程序设置备份与恢复失败的原因换成错误代码（#873），代码与参数与迁移前相同。

use crate::application_settings_backup::SettingsBackupError;
use crate::error_projection::ErrorKind;

impl From<SettingsBackupError> for ErrorKind {
    fn from(error: SettingsBackupError) -> Self {
        use SettingsBackupError as E;
        match error {
            E::Incompatible => ErrorKind::SettingsBackupIncompatible,
            E::PackageIncompatible => ErrorKind::SettingsPackageIncompatible,
            E::PackageSharedShortcut => ErrorKind::SettingsPackageSharedShortcut,
            E::Shortcut(error) => error.into(),
            E::NoLocation => ErrorKind::SettingsBackupNoLocation,
            E::Extension => ErrorKind::SettingsBackupExtension,
            E::Changed => ErrorKind::SettingsBackupChanged,
            E::RestoreUnfinished => ErrorKind::SettingsRestoreUnfinished,
            E::Unreadable(error) => ErrorKind::SettingsBackupUnreadable {
                detail: error.to_string(),
            },
            E::Invalid(error) => ErrorKind::SettingsBackupInvalid {
                detail: error.to_string(),
            },
            E::RestorePending(cause) => ErrorKind::SettingsRestorePending {
                cause: Box::new((*cause).into()),
            },
            E::RollbackIncomplete {
                cause,
                rollback,
                journal_kept,
            } => ErrorKind::SettingsRollbackIncomplete {
                cause: Box::new((*cause).into()),
                rollback: Box::new((*rollback).into()),
                journal_kept,
            },
            E::Catalog(error) => error.into(),
            E::Settings(error) => error.into(),
            // 与其他底层库错误一样，按系统错误附上原文。
            E::Io(error) => system(error),
            E::Encode(error) => system(error),
            E::Storage(error) => system(error),
        }
    }
}

fn system(error: impl std::fmt::Display) -> ErrorKind {
    ErrorKind::System {
        detail: error.to_string(),
    }
}
