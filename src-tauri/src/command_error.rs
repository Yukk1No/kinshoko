//! Rejections owned by the application shell. Only the shared error data goes over IPC.

use std::fmt;

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::session::WorkspaceLensError;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(transparent)]
pub(crate) struct CommandError {
    kind: ErrorKind,
    #[serde(skip)]
    text: String,
}

impl CommandError {
    /// The shared error data, for a shell branch that reacts to one code (no image on the clipboard…).
    pub(crate) fn kind(&self) -> &ErrorKind {
        &self.kind
    }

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

impl fmt::Display for CommandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text)
    }
}

impl std::error::Error for CommandError {}

// Registry, catalog and transition failures from the workspace session (#853).
mod registry {
    use std::fmt;

    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::session::TransitionCommitError;
    use kinshoko_core::tag_catalog::CatalogError;
    use kinshoko_core::{DeviceLibraryError, WriterWaitError};

    use super::CommandError;

    impl From<CatalogError> for CommandError {
        fn from(error: CatalogError) -> Self {
            let text = error.to_string();
            Self {
                kind: error.into(),
                text,
            }
        }
    }

    impl From<DeviceLibraryError> for CommandError {
        fn from(error: DeviceLibraryError) -> Self {
            let text = error.to_string();
            Self {
                kind: error.into(),
                text,
            }
        }
    }

    /// Waiting for a library's writer: the wait's own failure or the registry's.
    impl<E: Into<ErrorKind> + fmt::Display> From<WriterWaitError<E>> for CommandError {
        fn from(error: WriterWaitError<E>) -> Self {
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

// Library share package export and import failures.
mod share_package {
    use kinshoko_core::library::SharePackageError;

    use super::CommandError;

    impl From<SharePackageError> for CommandError {
        fn from(error: SharePackageError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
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
    use kinshoko_core::subscription::pixiv::directory::DirectoryError;
    use kinshoko_core::subscription::relocate::RelocateError;

    use super::CommandError;

    impl From<StoreError> for CommandError {
        fn from(error: StoreError) -> Self {
            let text = error.to_string();
            Self::new(error.into(), text)
        }
    }

    impl From<DirectoryError> for CommandError {
        fn from(error: DirectoryError) -> Self {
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

// Shell setting commands and the application settings backup (#873).
mod settings {
    use kinshoko_core::application_settings_backup::SettingsBackupError;
    use kinshoko_core::interface_lang::InterfaceLanguageError;
    use kinshoko_core::{ShortcutError, UiScaleError};

    use super::CommandError;

    macro_rules! from_settings_error {
        ($($error:ty),*) => {$(
            impl From<$error> for CommandError {
                fn from(error: $error) -> Self {
                    let text = error.to_string();
                    Self::new(error.into(), text)
                }
            }
        )*};
    }

    from_settings_error!(
        SettingsBackupError,
        ShortcutError,
        UiScaleError,
        InterfaceLanguageError
    );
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

        use kinshoko_core::error_projection::ErrorKind;

        use super::{CommandError, Error};

        fn wire<E: serde::Serialize + std::fmt::Display>(error: E) -> (serde_json::Value, String) {
            (serde_json::to_value(&error).unwrap(), error.to_string())
        }

        /// The shared projection of a domain error: its code and parameters, and its log text.
        fn projected<E: Into<ErrorKind> + std::fmt::Display>(
            error: E,
        ) -> (serde_json::Value, String) {
            let text = error.to_string();
            (serde_json::to_value(error.into()).unwrap(), text)
        }

        /// The shell keeps the shared projection's code, fields and log text for these failures.
        #[test]
        fn library_errors_keep_their_code_and_text() {
            let errors: [fn() -> Error; 3] = [
                || Error::UnknownImage,
                || Error::SourceChanged,
                || Error::OriginalMissing(PathBuf::from(r"C:\refs\a.png")),
            ];
            for error in errors {
                assert_eq!(wire(CommandError::from(error())), projected(error()));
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

// Capture, capture history and dropped images (#878); pins and the clipboard (#879).
mod desktop {
    use kinshoko_core::capture_move::CaptureMoveError;
    use kinshoko_core::desktop::{CaptureError, HistoryError, PinError};
    use kinshoko_core::library::DroppedImageError;

    use super::CommandError;

    macro_rules! from_desktop_error {
        ($($error:ty),*) => {$(
            impl From<$error> for CommandError {
                fn from(error: $error) -> Self {
                    let text = error.to_string();
                    Self::new(error.into(), text)
                }
            }
        )*};
    }

    from_desktop_error!(
        CaptureError,
        HistoryError,
        PinError,
        DroppedImageError,
        CaptureMoveError
    );

    #[cfg(test)]
    mod tests {
        use kinshoko_core::error_projection::ErrorKind;
        use kinshoko_core::reference_groups::UnavailableReason;

        use super::*;

        fn wire<E: serde::Serialize + std::fmt::Display>(error: E) -> (serde_json::Value, String) {
            (serde_json::to_value(&error).unwrap(), error.to_string())
        }

        /// The shared projection of a domain error: its code and parameters, and its log text.
        fn projected<E: Into<ErrorKind> + std::fmt::Display>(
            error: E,
        ) -> (serde_json::Value, String) {
            let text = error.to_string();
            (serde_json::to_value(error.into()).unwrap(), text)
        }

        /// The shell keeps the shared projection's code, fields and log text for these failures.
        #[test]
        fn capture_errors_keep_their_code_and_text() {
            let errors: [fn() -> CaptureError; 6] = [
                || CaptureError::EmptySelection,
                || CaptureError::SourceUnavailable(UnavailableReason::ImageMissing),
                || CaptureError::SourceChanged,
                || CaptureError::Sealed,
                || CaptureError::Pixels("crop".into()),
                || CaptureError::History(HistoryError::NotAccepted),
            ];
            for error in errors {
                assert_eq!(wire(CommandError::from(error())), projected(error()));
            }
            // The source check used to convert the reason itself; it now goes through CaptureError.
            assert_eq!(
                wire(CommandError::from(CaptureError::SourceUnavailable(
                    UnavailableReason::ImageMissing
                ))),
                (
                    serde_json::to_value(ErrorKind::CaptureSourceUnavailable {
                        reason: UnavailableReason::ImageMissing
                    })
                    .unwrap(),
                    UnavailableReason::ImageMissing.to_string()
                )
            );
            assert_eq!(
                wire(CommandError::from(PinError::CropOutsideImage)),
                projected(PinError::CropOutsideImage)
            );
            assert_eq!(
                wire(CommandError::from(CaptureError::History(
                    HistoryError::NotAccepted
                ))),
                (
                    serde_json::json!({ "code": "collectFailed", "cause": { "code": "captureNotAccepted" } }),
                    "收藏失败：资料库没有收下这张截图".to_owned()
                )
            );
            // 过期、已用过或被顶替的撤销凭据：代码给界面，原文只进日志。
            assert_eq!(
                wire(CommandError::from(HistoryError::UndoExpired)),
                (
                    serde_json::json!({ "code": "captureUndoExpired" }),
                    "删除已不能撤销".to_owned()
                )
            );
            // 同一次收藏请求换了截图或目标（#149）。
            assert_eq!(
                wire(CommandError::from(HistoryError::RequestReused)),
                (
                    serde_json::json!({ "code": "saveTargetMismatch" }),
                    "同一次收藏请求换了截图或保存目标".to_owned()
                )
            );
            // 换位置（#149 PR 4）：归属变了是移动冲突；取不到资料库时带着那个原因。
            assert_eq!(
                wire(CommandError::from(CaptureMoveError::Conflict)),
                projected(CaptureMoveError::Conflict)
            );
            assert_eq!(
                serde_json::to_value(CommandError::from(CaptureMoveError::Conflict)).unwrap(),
                serde_json::json!({ "code": "captureMoveConflict" })
            );
            assert_eq!(
                serde_json::to_value(CommandError::from(CaptureMoveError::Library(
                    kinshoko_core::library::Error::CaptureMoveConflict
                )))
                .unwrap(),
                serde_json::json!({ "code": "captureMoveConflict" })
            );
            // 直存截图没有能写的图库（#149）：不同于“还没有图库”。
            assert_eq!(
                wire(CommandError::from(
                    kinshoko_core::DeviceLibraryError::NoAvailableSaveDestination
                )),
                (
                    serde_json::json!({ "code": "noAvailableSaveDestination" }),
                    "没有可以直接收下截图的图库：没有登记图库，或登记的图库都不可用".to_owned()
                )
            );
        }

        #[test]
        fn dropped_image_errors_keep_their_code_and_text() {
            let errors: [fn() -> DroppedImageError; 3] = [
                || DroppedImageError::Empty,
                || DroppedImageError::Decode("unexpected end of file".into()),
                || DroppedImageError::Unsupported,
            ];
            for error in errors {
                assert_eq!(
                    wire(CommandError::from(error())),
                    (
                        serde_json::to_value(ErrorKind::from(error())).unwrap(),
                        error().to_string()
                    )
                );
            }
            assert_eq!(
                wire(CommandError::from(DroppedImageError::Empty)),
                (
                    serde_json::json!({ "code": "importEmptyFile" }),
                    "Empty file".to_owned()
                )
            );
        }
    }
}
