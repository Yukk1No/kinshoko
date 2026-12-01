//! A failure already projected for application data ([`Failure`]).

use std::fmt;

use serde::Serialize;

use super::ErrorKind;

/// 已经投影成错误代码的失败，放进对外数据（登记检查、来源不可用、参考组的原因等）：交给界面的
/// 只有错误代码与参数，`Display` 是日志里的中文说明。领域失败在组装数据时投影一次
/// （[`Failure::project`]），因为有类型的错误多半不能克隆。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct Failure {
    pub kind: ErrorKind,
    #[serde(skip)]
    text: String,
}

impl Failure {
    /// 把领域失败投影成错误代码，日志说明随之保留。
    pub fn project(error: impl Into<ErrorKind> + fmt::Display) -> Self {
        let text = error.to_string();
        Self {
            kind: error.into(),
            text,
        }
    }

    /// 系统或底层库的失败（读写、解析等），按原样显示它的原文。
    pub fn system(error: impl fmt::Display) -> Self {
        let text = error.to_string();
        Self {
            kind: ErrorKind::System {
                detail: text.clone(),
            },
            text,
        }
    }

    /// 带代码的失败；`text` 是日志里的中文说明。
    pub fn new(kind: ErrorKind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
        }
    }

    /// 由 `cause` 引起的失败：`kind` 拿到原因的代码，`text` 拿到原因的中文说明，写出日志里的说明。
    pub fn caused_by(
        cause: impl Into<ErrorKind> + fmt::Display,
        kind: impl FnOnce(Box<ErrorKind>) -> ErrorKind,
        text: impl FnOnce(&Failure) -> String,
    ) -> Self {
        let cause = Self::project(cause);
        let text = text(&cause);
        Self {
            kind: kind(Box::new(cause.kind)),
            text,
        }
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

impl std::error::Error for Failure {}

impl From<Failure> for ErrorKind {
    fn from(failure: Failure) -> Self {
        failure.kind
    }
}

impl From<Failure> for super::StoredReason {
    fn from(failure: Failure) -> Self {
        Self::Code(failure.kind)
    }
}
