//! 打标的原因换成错误代码：子进程报来的失败（`detail` 是子进程给出的原因）、本机条件不够、
//! 打标中途出的错。调度器组装状态时经 `TaggingProblem` 投影一次。

use crate::error_projection::ErrorKind;
use crate::tagging::{Fault, Shortfall, TagFailure};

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
