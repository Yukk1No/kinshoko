//! Rejections owned by the application shell. Only the shared error data goes over IPC.

use std::fmt;

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::session::WorkspaceLensError;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(transparent)]
pub(crate) struct CommandError {
    kind: ErrorKind,
    #[serde(skip)]
    text: String,
}

impl CommandError {
    pub(crate) fn system(error: impl fmt::Display) -> Self {
        let text = error.to_string();
        Self {
            kind: ErrorKind::System {
                detail: text.clone(),
            },
            text,
        }
    }
}

impl From<WorkspaceLensError> for CommandError {
    fn from(error: WorkspaceLensError) -> Self {
        let text = error.to_string();
        Self {
            kind: error.into(),
            text,
        }
    }
}

// Temporary bridge for shared verbs whose callers still return the core wrapper.
impl From<CommandError> for kinshoko_core::CommandError {
    fn from(error: CommandError) -> Self {
        Self::new(error.kind, error.text)
    }
}

impl fmt::Display for CommandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

impl std::error::Error for CommandError {}

// Registry and transition failures from the workspace session (#853).
mod registry {
    use kinshoko_core::DeviceLibraryError;
    use kinshoko_core::session::TransitionCommitError;

    use super::CommandError;

    impl From<DeviceLibraryError> for CommandError {
        fn from(error: DeviceLibraryError) -> Self {
            let text = error.to_string();
            Self {
                kind: error.into(),
                text,
            }
        }
    }

    impl<E: Into<CommandError>> From<TransitionCommitError<E>> for CommandError {
        fn from(error: TransitionCommitError<E>) -> Self {
            match error {
                TransitionCommitError::Commit(error) => error.into(),
                TransitionCommitError::AfterCommit(error) => error.into(),
            }
        }
    }
}
