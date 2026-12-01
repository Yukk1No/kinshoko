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

// Backup plan, scope and report failures (#854).
mod backup {
    use kinshoko_core::backup::BackupError;
    use kinshoko_core::error_projection::{ErrorKind, StoredReason};
    use kinshoko_core::reference_groups::GroupError;

    use super::CommandError;

    impl CommandError {
        pub(crate) fn new(kind: ErrorKind, text: impl Into<String>) -> Self {
            Self {
                kind,
                text: text.into(),
            }
        }
    }

    impl From<BackupError> for CommandError {
        fn from(error: BackupError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }

    impl From<GroupError> for CommandError {
        fn from(error: GroupError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }

    // Temporary bridge: library registry and content definitions still return the core wrapper.
    impl From<kinshoko_core::CommandError> for CommandError {
        fn from(error: kinshoko_core::CommandError) -> Self {
            let text = error.to_string();
            Self::new(error.kind, text)
        }
    }

    /// The backup plan stores only the shared error data.
    impl From<CommandError> for StoredReason {
        fn from(error: CommandError) -> Self {
            Self::Code(error.kind)
        }
    }

    impl From<CommandError> for ErrorKind {
        fn from(error: CommandError) -> Self {
            error.kind
        }
    }
}

// Update command rejections (#855).
mod updater {
    use kinshoko_core::error_projection::ErrorKind;

    use super::CommandError;
    use crate::updater::UpdateRejection;

    impl From<UpdateRejection> for CommandError {
        fn from(error: UpdateRejection) -> Self {
            let text = error.to_string();
            let kind = match error {
                UpdateRejection::Unavailable(reason) => reason.into(),
                UpdateRejection::Installing => ErrorKind::UpdateInstalling,
                UpdateRejection::NotPending => ErrorKind::UpdateNotPending,
                UpdateRejection::SignatureInvalid => ErrorKind::UpdateSignatureInvalid,
                UpdateRejection::InstallFailed => ErrorKind::UpdateInstallFailed,
                UpdateRejection::Settings(error) => error.into(),
            };
            Self::new(kind, text)
        }
    }
}

// Subscription records and moving old subscription images (#864).
mod subscription {
    use std::fmt;

    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::subscription::StoreError;
    use kinshoko_core::subscription::relocate::RelocateError;

    use super::CommandError;

    impl From<StoreError> for CommandError {
        fn from(error: StoreError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }

    impl<E: Into<ErrorKind> + fmt::Display> From<RelocateError<E>> for CommandError {
        fn from(error: RelocateError<E>) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }
}

// Importing a tagging model package (#875).
mod tagging {
    use kinshoko_core::tagging::ImportError;

    use super::CommandError;

    impl From<ImportError> for CommandError {
        fn from(error: ImportError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }
}

// Shell settings, startup registration, diagnostics and the run log (#866).
mod shell {
    use kinshoko_core::SettingsError;
    use kinshoko_core::error_projection::ErrorKind;

    use super::CommandError;

    impl CommandError {
        /// A rejection caused by `cause`: `kind` receives the cause's code, `text` its log text.
        pub(crate) fn caused_by(
            cause: impl Into<CommandError>,
            kind: impl FnOnce(Box<ErrorKind>) -> ErrorKind,
            text: impl FnOnce(&CommandError) -> String,
        ) -> Self {
            let cause = cause.into();
            let text = text(&cause);
            Self::new(kind(Box::new(cause.kind)), text)
        }
    }

    impl From<SettingsError> for CommandError {
        fn from(error: SettingsError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }
}

// Library content failures behind the image and source actions (#859).
mod library {
    use kinshoko_core::library::Error;

    use super::CommandError;

    impl From<Error> for CommandError {
        fn from(error: Error) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }

    #[cfg(test)]
    mod tests {
        use std::path::PathBuf;

        use super::{CommandError, Error};

        fn wire<E: serde::Serialize + std::fmt::Display>(error: E) -> (serde_json::Value, String) {
            (serde_json::to_value(&error).unwrap(), error.to_string())
        }

        /// The shell keeps the code, fields and log text the core wrapper gave these failures.
        #[test]
        fn library_errors_keep_their_code_and_text() {
            let errors: [fn() -> Error; 3] = [
                || Error::UnknownImage,
                || Error::SourceChanged,
                || Error::OriginalMissing(PathBuf::from(r"C:\refs\a.png")),
            ];
            for error in errors {
                assert_eq!(
                    wire(CommandError::from(error())),
                    wire(kinshoko_core::CommandError::from(error()))
                );
            }
            assert_eq!(
                wire(CommandError::from(Error::UnknownImage)),
                (
                    serde_json::json!({ "code": "unknownImage" }),
                    Error::UnknownImage.to_string()
                )
            );
        }
    }
}
