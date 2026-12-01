//! 导入分项原因换成错误代码。各领域的转换按模块拆进 `convert/` 下（convert.rs 已到单文件上限）。

use crate::error_projection::ErrorKind;
use crate::library::ImportItemError;

impl From<ImportItemError> for ErrorKind {
    fn from(error: ImportItemError) -> Self {
        use ImportItemError as E;
        match error {
            E::TargetUnavailable(e) => Self::ImportTargetUnavailable {
                cause: Box::new(e.into()),
            },
            E::WriteFailed(e) => Self::ImportWriteFailed {
                cause: Box::new(e.into()),
            },
            // 写 pending 记录的数据库原文按系统错误原样附上，不经资料库错误的代码。
            E::PendingNotWritten(e) => Self::ImportWriteFailed {
                cause: Box::new(Self::System {
                    detail: e.to_string(),
                }),
            },
            E::Crashed => Self::ImportItemCrashed,
            E::Cancelled => Self::ImportCancelled,
            E::Undecodable(detail) => Self::ImportUndecodable { detail },
            E::EagleOriginalMissing => Self::EagleOriginalMissing,
            E::Io(e) => Self::System {
                detail: e.to_string(),
            },
            E::EagleSizeMismatch => Self::EagleItemSizeMismatch,
            E::PackageShaMismatch => Self::PackageShaMismatch,
            E::DeletionMemoryUnreadable(e) => Self::DeletionMemoryUnreadable {
                detail: e.to_string(),
            },
            E::StagedFileMismatch => Self::StagedFileMismatch,
            E::OriginalContentMismatch => Self::OriginalContentMismatch,
            E::OriginalChanged => Self::OriginalChangedDuringImport,
            E::BackupFolder => Self::ImportBackupFolder,
        }
    }
}
