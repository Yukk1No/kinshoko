//! 无法核对参考组的原因换成错误代码（#869）：参考组的失败照参考组自己的代码，没准备好另有代码。

use crate::error_projection::ErrorKind;
use crate::library::ReferenceGroupsCause;

impl From<ReferenceGroupsCause> for ErrorKind {
    fn from(cause: ReferenceGroupsCause) -> Self {
        match cause {
            ReferenceGroupsCause::Groups(error) => error.into(),
            ReferenceGroupsCause::NotReady => ErrorKind::ReferenceGroupsNotReady,
        }
    }
}
