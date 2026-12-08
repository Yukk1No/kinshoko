//! 截图历史、拖入图片与剪贴板图片的失败换成错误代码（#878，#879）。

use crate::capture_move::{CaptureMoveError, MovePending};
use crate::desktop::HistoryError;
use crate::error_projection::ErrorKind;
use crate::library::{ClipboardImageError, DroppedImageError};

project_error!(HistoryError as E {
    unit { Unknown => CaptureUnknown, UndoExpired => CaptureUndoExpired }
    detail { Io => CaptureIo, Image => CaptureSave }
    map {
        E::Collect(cause) => Self::CollectFailed { cause: Box::new(cause.kind) },
        E::NotAccepted => Self::CollectFailed { cause: Box::new(Self::CaptureNotAccepted) },
        E::RequestReused => Self::SaveTargetMismatch,
    }
});

project_error!(CaptureMoveError as E {
    unit { Conflict => CaptureMoveConflict }
    detail { Io => CaptureIo }
    forward { Library, Groups, History }
    map { E::Unavailable(failure) => failure.kind }
});

project_error!(MovePending as E {
    unit { UnknownJournal => CaptureMovePending }
    map { E::Stalled(_) => Self::CaptureMovePending }
});

project_error!(DroppedImageError as E {
    unit { Empty => ImportEmptyFile, Unsupported => DroppedImageUnsupported }
    detail { Io => System }
    map { E::Decode(detail) => Self::ImageDecode { detail } }
});

project_error!(ClipboardImageError as E {
    unit { Empty => ClipboardImageEmpty }
    detail { Encode => System }
});
