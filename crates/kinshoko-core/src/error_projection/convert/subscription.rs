//! 订阅移图与撤销的失败换成错误代码：订阅记录的失败照订阅记录的代码，资料库的失败照原因自己的代码。

use crate::error_projection::ErrorKind;
use crate::subscription::pixiv::directory::DirectoryError;
use crate::subscription::relocate::RelocateError;

impl<E: Into<ErrorKind>> From<RelocateError<E>> for ErrorKind {
    fn from(error: RelocateError<E>) -> Self {
        match error {
            RelocateError::Store(e) => e.into(),
            RelocateError::Library(e) => e.into(),
        }
    }
}

/// 画师目录的失败：订阅冲突照订阅的代码，界面给错的请求是系统错误。
impl From<DirectoryError> for ErrorKind {
    fn from(error: DirectoryError) -> Self {
        match error {
            DirectoryError::Source(reason) => ErrorKind::SubscriptionSource { reason },
            DirectoryError::Store(error) => error.into(),
            DirectoryError::AlreadySubscribed { .. } => ErrorKind::AlreadySubscribed,
            DirectoryError::SubscriptionChanged { .. } => ErrorKind::SubscriptionUnknown,
            DirectoryError::Invalid(what) => ErrorKind::System {
                detail: format!("invalid artist directory request: {what}"),
            },
        }
    }
}
