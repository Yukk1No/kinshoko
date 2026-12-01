//! 打标子进程报来的失败换成错误代码；`detail` 是子进程给出的原因。
//! 调度器自己的原因在 `tagging/scheduler/reason.rs` 组装状态时投影（调度模块不对外）。

use crate::error_projection::ErrorKind;
use crate::tagging::TagFailure;

impl From<TagFailure> for ErrorKind {
    fn from(failure: TagFailure) -> Self {
        match failure {
            TagFailure::BadImage(detail) => Self::TaggingBadImage { detail },
            TagFailure::Crashed(detail) => Self::TaggingCrashed { detail },
            TagFailure::DeviceLost(detail) => Self::TaggingDeviceLost { detail },
        }
    }
}
