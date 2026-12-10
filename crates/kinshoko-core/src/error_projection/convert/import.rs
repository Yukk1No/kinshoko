//! 导入分项原因换成错误代码。各领域的转换按模块拆进 `convert/` 下（convert.rs 已到单文件上限）。

use crate::error_projection::ErrorKind;
use crate::library::ImportItemError;

project_error!(ImportItemError as E {
    unit {
        Crashed => ImportItemCrashed, Cancelled => ImportCancelled,
        EagleOriginalMissing => EagleOriginalMissing, EagleSizeMismatch => EagleItemSizeMismatch,
        PackageShaMismatch => PackageShaMismatch, StagedFileMismatch => StagedFileMismatch,
        OriginalContentMismatch => OriginalContentMismatch, OriginalChanged => OriginalChangedDuringImport,
        BackupFolder => ImportBackupFolder,
    }
    detail { Undecodable => ImportUndecodable, Io => System, DeletionMemoryUnreadable => DeletionMemoryUnreadable }
    cause { TargetUnavailable => ImportTargetUnavailable, WriteFailed => ImportWriteFailed }
    map {
        E::SourceMissing { path, .. } => Self::OriginalMissing { path: super::path(&path) },
        // 写 pending 记录的数据库原文按系统错误原样附上，不经资料库错误的代码。
        E::PendingNotWritten(error) => Self::ImportWriteFailed { cause: Box::new(Self::System { detail: error.to_string() }) },
    }
});
