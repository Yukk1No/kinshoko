//! Compatibility conversions for callers that still use the old command wrapper (#836).

use std::fmt;

use serde::Serialize;

use crate::backup::BackupError;
use crate::desktop::{CaptureError, HistoryError, PinError};
use crate::interface_lang::InterfaceLanguageError;
use crate::reference_groups::{GroupError, UnavailableReason};
use crate::session::WorkspaceLensError;
use crate::subscription::StoreError;
use crate::tag_catalog::CatalogError;
use crate::{
    DeviceLibraryError, SettingsError, ShortcutError, UiScaleError, WriterWaitError, library,
};

pub use crate::error_projection::{ErrorKind, StoredReason};
#[cfg(test)]
mod tests;

/// 命令层返回给界面的错误：序列化时只有错误代码与参数（[`ErrorKind`]），
/// `Display` 是原来的中文说明，用于日志和拼进别的说明里。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandError {
    pub kind: ErrorKind,
    text: String,
}

impl CommandError {
    /// 系统或底层库的错误，按原样显示它的原文。
    pub fn system(error: impl fmt::Display) -> Self {
        let text = error.to_string();
        CommandError {
            kind: ErrorKind::System {
                detail: text.clone(),
            },
            text,
        }
    }

    /// 还没有错误代码的原因（core 里以字符串存下的说明），按原样显示。
    pub fn without_code(message: impl Into<String>) -> Self {
        let text = message.into();
        CommandError {
            kind: ErrorKind::Message {
                message: text.clone(),
            },
            text,
        }
    }

    /// 由 `cause` 引起的错误：`kind` 拿到原因的代码，`text` 拿到原因的中文说明，写出日志里的说明。
    pub fn caused_by(
        cause: impl Into<CommandError>,
        kind: impl FnOnce(Box<ErrorKind>) -> ErrorKind,
        text: impl FnOnce(&CommandError) -> String,
    ) -> Self {
        let cause = cause.into();
        let text = text(&cause);
        CommandError {
            kind: kind(Box::new(cause.kind)),
            text,
        }
    }

    /// 带代码的错误；`text` 是日志里的中文说明。
    pub fn new(kind: ErrorKind, text: impl Into<String>) -> Self {
        CommandError {
            kind,
            text: text.into(),
        }
    }
}

impl fmt::Display for CommandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

impl std::error::Error for CommandError {}

impl Serialize for CommandError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.kind.serialize(serializer)
    }
}

/// 系统与底层库的错误按原样显示。
macro_rules! from_foreign_error {
    ($($error:ty),* $(,)?) => {$(
        impl From<$error> for CommandError {
            fn from(e: $error) -> Self {
                CommandError::system(e)
            }
        }
    )*};
}

from_foreign_error!(
    std::io::Error,
    serde_json::Error,
    image::ImageError,
    zip::result::ZipError,
    rusqlite::Error,
);

/// 领域错误连同它的中文说明一起转过来。
macro_rules! from_domain_error {
    ($($error:ty),* $(,)?) => {$(
        impl From<$error> for CommandError {
            fn from(e: $error) -> Self {
                let text = e.to_string();
                CommandError { kind: e.into(), text }
            }
        }
    )*};
}

from_domain_error!(
    library::Error,
    // 过渡桥：应用壳读打标词表的入口仍返回核心的 CommandError，收尾 #881 时一起去掉。
    library::VocabularyError,
    DeviceLibraryError,
    CatalogError,
    GroupError,
    BackupError,
    SettingsError,
    ShortcutError,
    UiScaleError,
    InterfaceLanguageError,
    CaptureError,
    HistoryError,
    PinError,
    StoreError,
    WorkspaceLensError,
    // 过渡桥：参考组包检查定义时装进 `GroupError::damaged`（#872），E12 #876 换掉包损坏的载荷时去掉。
    crate::portable_tags::InvalidTagDefinition,
);

impl<E: Into<ErrorKind> + fmt::Display> From<WriterWaitError<E>> for CommandError {
    fn from(e: WriterWaitError<E>) -> Self {
        let text = e.to_string();
        CommandError {
            kind: e.into(),
            text,
        }
    }
}

/// 操作期间安全模式变过：默认报 [`library::Error::LensChanged`]。
impl From<crate::safe_mode::LensStale> for CommandError {
    fn from(stale: crate::safe_mode::LensStale) -> Self {
        library::Error::from(stale).into()
    }
}

/// 钉图、截图要用的参考图此刻取不到。
impl From<UnavailableReason> for CommandError {
    fn from(reason: UnavailableReason) -> Self {
        let text = reason.to_string();
        CommandError {
            kind: ErrorKind::CaptureSourceUnavailable { reason },
            text,
        }
    }
}

impl From<CommandError> for StoredReason {
    fn from(e: CommandError) -> Self {
        StoredReason::Code(e.kind)
    }
}

impl From<CommandError> for ErrorKind {
    fn from(e: CommandError) -> Self {
        e.kind
    }
}
