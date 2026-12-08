//! 换位置的错误与还没做完的原因（#149）。

use std::fmt;
use std::io;

use crate::error_projection::Failure;
use crate::library::Error as LibraryError;
use crate::reference_groups::GroupError;

/// 换位置的错误。`Display` 只进日志，界面按错误代码显示。
#[derive(Debug)]
pub enum CaptureMoveError {
    /// 凭据已失效、归属变了，或不能安全地整张移走。
    Conflict,
    Library(LibraryError),
    Groups(GroupError),
    History(crate::desktop::HistoryError),
    /// 应用壳取不到资料库（未登记、不可用）的原因。
    Unavailable(Failure),
    Io(io::Error),
}

/// 换位置已开始、还没做完的原因：回执与启动恢复里的 `pending` 由它投影出错误代码。
#[derive(Debug)]
pub enum MovePending {
    /// 向前做完或撤回的某一步没成（图库不在、写不进）：日志留着，下次再试。
    Stalled(CaptureMoveError),
    /// 移动日志是更新的版本写的或读不懂：原样保留，不恢复。
    UnknownJournal,
}

impl From<CaptureMoveError> for MovePending {
    fn from(error: CaptureMoveError) -> Self {
        MovePending::Stalled(error)
    }
}

impl From<io::Error> for MovePending {
    fn from(error: io::Error) -> Self {
        MovePending::Stalled(CaptureMoveError::Io(error))
    }
}

// 不上界面：交给界面时投影成错误代码 captureMovePending（error_projection），Display 只进日志
impl fmt::Display for MovePending {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MovePending::Stalled(e) => write!(f, "换位置还没做完：{e}"),
            MovePending::UnknownJournal => write!(f, "移动日志的版本不认识，原样保留"),
        }
    }
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for CaptureMoveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CaptureMoveError::Conflict => write!(f, "换位置做不了：凭据已失效或归属已变"),
            CaptureMoveError::Library(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Groups(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::History(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Unavailable(e) => write!(f, "换位置：{e}"),
            CaptureMoveError::Io(e) => write!(f, "换位置：读写移动日志失败：{e}"),
        }
    }
}

impl std::error::Error for CaptureMoveError {}

impl From<LibraryError> for CaptureMoveError {
    fn from(e: LibraryError) -> Self {
        match e {
            LibraryError::CaptureMoveConflict => CaptureMoveError::Conflict,
            e => CaptureMoveError::Library(e),
        }
    }
}

impl From<GroupError> for CaptureMoveError {
    fn from(e: GroupError) -> Self {
        CaptureMoveError::Groups(e)
    }
}

impl From<crate::desktop::HistoryError> for CaptureMoveError {
    fn from(e: crate::desktop::HistoryError) -> Self {
        CaptureMoveError::History(e)
    }
}

impl From<io::Error> for CaptureMoveError {
    fn from(e: io::Error) -> Self {
        CaptureMoveError::Io(e)
    }
}
