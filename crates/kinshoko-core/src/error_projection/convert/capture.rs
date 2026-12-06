//! 截图历史、拖入图片与剪贴板图片的失败换成错误代码（#878，#879）。

use crate::desktop::HistoryError;
use crate::error_projection::ErrorKind;
use crate::library::{ClipboardImageError, DroppedImageError};

impl From<HistoryError> for ErrorKind {
    fn from(e: HistoryError) -> Self {
        match e {
            HistoryError::Unknown => ErrorKind::CaptureUnknown,
            HistoryError::Collect(cause) => ErrorKind::CollectFailed {
                cause: Box::new(cause.kind),
            },
            HistoryError::NotAccepted => ErrorKind::CollectFailed {
                cause: Box::new(ErrorKind::CaptureNotAccepted),
            },
            HistoryError::Io(e) => ErrorKind::CaptureIo {
                detail: e.to_string(),
            },
            HistoryError::Image(e) => ErrorKind::CaptureSave {
                detail: e.to_string(),
            },
        }
    }
}

project_error!(DroppedImageError as E {
    unit { Empty => ImportEmptyFile, Unsupported => DroppedImageUnsupported }
    detail { Io => System }
    map { E::Decode(detail) => Self::ImageDecode { detail } }
});

project_error!(ClipboardImageError as E {
    unit { Empty => ClipboardImageEmpty }
    detail { Encode => System }
});
