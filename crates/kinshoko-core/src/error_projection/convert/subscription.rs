//! 订阅移图与撤销的失败换成错误代码：订阅记录的失败照订阅记录的代码，资料库的失败照原因自己的代码。

use crate::error_projection::ErrorKind;
use crate::subscription::relocate::RelocateError;

impl<E: Into<ErrorKind>> From<RelocateError<E>> for ErrorKind {
    fn from(error: RelocateError<E>) -> Self {
        match error {
            RelocateError::Store(e) => e.into(),
            RelocateError::Library(e) => e.into(),
        }
    }
}
