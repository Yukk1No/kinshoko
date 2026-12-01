//! 打标的原因换成错误代码：子进程报来的失败（`detail` 是子进程给出的原因）、本机条件不够、
//! 打标中途出的错。调度器组装状态时经 `TaggingProblem` 投影一次。
//! 准备模型与导入模型包的失败也在这里：各阶段的原因平铺成各自的代码，读写本机文件的失败是系统错误。

use std::io;

use crate::error_projection::ErrorKind;
use crate::tagging::{
    DownloadError, Fault, ImportError, PrepareError, RewriteError, Shortfall, TagFailure,
};

fn system(e: io::Error) -> ErrorKind {
    ErrorKind::System {
        detail: e.to_string(),
    }
}

impl From<TagFailure> for ErrorKind {
    fn from(failure: TagFailure) -> Self {
        match failure {
            TagFailure::BadImage(detail) => Self::TaggingBadImage { detail },
            TagFailure::Crashed(detail) => Self::TaggingCrashed { detail },
            TagFailure::DeviceLost(detail) => Self::TaggingDeviceLost { detail },
        }
    }
}

impl From<Shortfall> for ErrorKind {
    fn from(shortfall: Shortfall) -> Self {
        match shortfall {
            Shortfall::NoGpu => Self::TaggingNoGpu,
            Shortfall::GpuUnreliable => Self::TaggingGpuUnreliable,
            Shortfall::VramShort { gpu, need } => Self::TaggingVramShort { gpu, need },
            Shortfall::RamShort { need } => Self::TaggingRamShort { need },
            Shortfall::NoModel => Self::TaggingNoModel,
        }
    }
}

impl From<Fault> for ErrorKind {
    fn from(fault: Fault) -> Self {
        match fault {
            Fault::OriginalUnreadable(e) => Self::TaggingOriginalUnreadable {
                cause: Box::new(e.into()),
            },
            Fault::StartFailed(failure) => Self::TaggingStartFailed {
                cause: Box::new(failure.into()),
            },
            Fault::Session(failure) => failure.into(),
            Fault::WriteFailed(e) => Self::TaggingWriteFailed {
                cause: Box::new(e.into()),
            },
        }
    }
}

impl From<DownloadError> for ErrorKind {
    fn from(error: DownloadError) -> Self {
        match error {
            DownloadError::Refused(status) => Self::DownloadRefused { status },
            DownloadError::Failed(detail) => Self::DownloadFailed { detail },
            DownloadError::Stopped => Self::DownloadStopped,
            DownloadError::Interrupted(e) => Self::DownloadInterrupted {
                detail: e.to_string(),
            },
            DownloadError::Incomplete { done, total } => Self::DownloadIncomplete { done, total },
            DownloadError::Io(e) => system(e),
        }
    }
}

impl From<RewriteError> for ErrorKind {
    fn from(error: RewriteError) -> Self {
        match error {
            RewriteError::Failed { model, detail } => Self::ModelRewriteFailed {
                model,
                detail: detail.to_string(),
            },
            RewriteError::Mismatch { model, .. } => Self::ModelRewriteMismatch { model },
            RewriteError::Io(e) => system(e),
        }
    }
}

impl From<PrepareError> for ErrorKind {
    fn from(error: PrepareError) -> Self {
        use PrepareError as E;
        match error {
            E::DirFailed(e) => Self::ModelDirFailed {
                detail: e.to_string(),
            },
            E::Download(e) => e.into(),
            E::Unreadable(e) => Self::ModelUnreadable {
                detail: e.to_string(),
            },
            E::ChecksumFailed { model } => Self::ModelChecksumFailed { model },
            E::TagsChecksumFailed { model } => Self::ModelTagsChecksumFailed { model },
            E::Rewrite(e) => e.into(),
            E::Incomplete { model } => Self::ModelIncomplete { model },
            E::Io(e) => system(e),
        }
    }
}

impl From<ImportError> for ErrorKind {
    fn from(error: ImportError) -> Self {
        use ImportError as E;
        match error {
            E::Unopenable(e) => Self::ModelPackageUnopenable {
                detail: e.to_string(),
            },
            E::NotZip(e) => Self::ModelPackageNotZip {
                detail: e.to_string(),
            },
            E::Unreadable(e) => Self::ModelPackageUnreadable {
                detail: e.to_string(),
            },
            E::ManyModels => Self::ModelPackageManyModels,
            E::NoModel => Self::ModelPackageNoModel,
            E::NoTags { file } => Self::ModelPackageNoTags { file: file.into() },
            E::TagsInvalid { file } => Self::ModelPackageTagsInvalid { file: file.into() },
            E::Unsupported { file } => Self::ModelPackageUnsupported { file },
            E::DirFailed(e) => Self::ModelDirFailed {
                detail: e.to_string(),
            },
            E::UnpackFailed(e) => Self::ModelPackageUnpackFailed {
                detail: e.to_string(),
            },
            E::Damaged { file } => Self::ModelPackageDamaged { file },
            E::TagsMismatch { file, model } => Self::ModelPackageTagsMismatch {
                file: file.into(),
                model,
            },
            E::InstallFailed(e) => Self::ModelInstallFailed {
                detail: e.to_string(),
            },
            E::Rewrite(e) => e.into(),
            E::Incomplete { model } => Self::ModelImportIncomplete { model },
            E::Io(e) => system(e),
        }
    }
}
