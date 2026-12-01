//! 打标状态里的原因：调度器记下有类型的原因，组装状态时投影成错误代码与日志原文（#836 决定 4）。

use std::fmt;

use serde::Serialize;

use crate::error_projection::ErrorKind;
use crate::library::Error as LibraryError;
use crate::tagging::PrepareError;

use super::TagFailure;

/// 状态里的一个原因：交给界面的只有错误代码与参数，`Display` 是运行日志里的说明。
/// 组装状态时投影一次，因为有类型的原因（资料库的错误）不能克隆。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct TaggingProblem {
    pub kind: ErrorKind,
    #[serde(skip)]
    text: String,
}

impl TaggingProblem {
    /// 错误代码与日志里的说明。
    pub fn new(kind: ErrorKind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
        }
    }

    fn project(reason: impl Into<ErrorKind> + fmt::Display) -> Self {
        let text = reason.to_string();
        Self::new(reason.into(), text)
    }
}

impl fmt::Display for TaggingProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

/// 本机条件用不了某一档模型的原因；一档都没有时是 [`Shortfall::NoModel`]。
#[derive(Debug)]
pub(crate) enum Shortfall {
    NoGpu,
    /// 显卡多次出错，本次运行不再用它。
    GpuUnreliable,
    VramShort {
        gpu: String,
        need: String,
    },
    RamShort {
        need: String,
    },
    NoModel,
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for Shortfall {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoGpu => f.write_str("没有独立显卡"),
            Self::GpuUnreliable => f.write_str("显卡多次出错，本次不再使用"),
            Self::VramShort { gpu, need } => write!(f, "{gpu} 的显存额度不够（需要约 {need}）"),
            Self::RamShort { need } => write!(f, "可用内存不够（需要约 {need}）"),
            Self::NoModel => f.write_str("没有可用的打标模型"),
        }
    }
}

impl From<Shortfall> for TaggingProblem {
    fn from(shortfall: Shortfall) -> Self {
        Self::project(shortfall)
    }
}

/// 打标中途出的错；调度器结束会话，稍后重试。
#[derive(Debug)]
pub(crate) enum Fault {
    OriginalUnreadable(LibraryError),
    StartFailed(TagFailure),
    /// 会话崩溃或显卡被重置。
    Session(TagFailure),
    WriteFailed(LibraryError),
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for Fault {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OriginalUnreadable(e) => write!(f, "读取原图位置失败：{e}"),
            Self::StartFailed(failure) => write!(f, "无法开始打标：{failure}"),
            Self::Session(failure) => fmt::Display::fmt(failure, f),
            Self::WriteFailed(e) => write!(f, "写入标签建议失败：{e}"),
        }
    }
}

impl From<Fault> for TaggingProblem {
    fn from(fault: Fault) -> Self {
        Self::project(fault)
    }
}

/// 准备模型（下载、校验、改写）的失败；调度器稍后重试。
impl From<PrepareError> for TaggingProblem {
    fn from(error: PrepareError) -> Self {
        Self::project(error)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::CommandError;

    fn wire<E: Serialize + fmt::Display>(reason: &E) -> (serde_json::Value, String) {
        (serde_json::to_value(reason).unwrap(), reason.to_string())
    }

    /// 资料库原因的嵌套代码与原文同迁移前 `CommandError::caused_by` 给出的一致。
    #[test]
    fn library_faults_keep_the_nested_code_and_text() {
        let missing = || LibraryError::OriginalMissing(PathBuf::from(r"C:\refs\a.png"));
        let unreadable = TaggingProblem::from(Fault::OriginalUnreadable(missing()));
        let old = CommandError::caused_by(
            missing(),
            |cause| ErrorKind::TaggingOriginalUnreadable { cause },
            |e| format!("读取原图位置失败：{e}"),
        );
        assert_eq!(wire(&unreadable), wire(&old));

        let written = TaggingProblem::from(Fault::WriteFailed(LibraryError::SourceChanged));
        let old = CommandError::caused_by(
            LibraryError::SourceChanged,
            |cause| ErrorKind::TaggingWriteFailed { cause },
            |e| format!("写入标签建议失败：{e}"),
        );
        assert_eq!(wire(&written), wire(&old));
        assert_eq!(
            wire(&written).0,
            serde_json::json!({ "code": "taggingWriteFailed", "cause": { "code": "sourceChanged" } })
        );
    }

    /// 准备模型的原因平铺成各阶段自己的代码，不另加一层嵌套。
    #[test]
    fn model_preparation_errors_keep_their_own_codes() {
        let stopped = PrepareError::Download(crate::tagging::DownloadError::Stopped);
        let old = CommandError::new(ErrorKind::DownloadStopped, "下载已停止");
        assert_eq!(wire(&TaggingProblem::from(stopped)), wire(&old));
    }
}
