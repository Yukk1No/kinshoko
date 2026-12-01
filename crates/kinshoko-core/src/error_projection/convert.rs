//! 领域错误换成错误代码。

use std::path::Path;

use super::ErrorKind;
use crate::backup::{BackupError, RestoreProblem, RoundTripProblem, SourceProblem, StoreProblem};
use crate::desktop::{CaptureError, HistoryError, PinError};
use crate::interface_lang::InterfaceLanguageError;
use crate::library::{ImportItemError, OriginalCheckProblem, TableCheckProblem};
use crate::reference_groups::GroupError;
use crate::session::WorkspaceLensError;
use crate::shortcuts::ShortcutProblem;
use crate::subscription::StoreError;
use crate::tag_catalog::CatalogError;
use crate::{
    DeviceLibraryError, SettingsError, ShortcutError, UiScaleError, WriterWaitError, library,
};

fn path(p: &Path) -> String {
    p.display().to_string()
}

impl From<WorkspaceLensError> for ErrorKind {
    fn from(error: WorkspaceLensError) -> Self {
        match error {
            WorkspaceLensError::LensStale(stale) => library::Error::from(stale).into(),
            WorkspaceLensError::CursorExpired => library::Error::CursorExpired.into(),
            WorkspaceLensError::Device(error) => error.into(),
            WorkspaceLensError::Catalog(error) => error.into(),
        }
    }
}

impl From<library::Error> for ErrorKind {
    fn from(e: library::Error) -> Self {
        use library::Error as E;
        match e {
            E::InvalidName => ErrorKind::InvalidLibraryName,
            E::TagDefinitions(cause) => ErrorKind::TagDefinitionsNotSaved {
                cause: Box::new(cause.kind),
            },
            E::NotEmpty(p) => ErrorKind::NotEmpty { path: path(&p) },
            E::NotALibrary(p) => ErrorKind::NotALibrary { path: path(&p) },
            E::UnknownImage => ErrorKind::UnknownImage,
            E::SourceChanged => ErrorKind::SourceChanged,
            E::UnknownFolder => ErrorKind::UnknownFolder,
            E::FolderCycle => ErrorKind::FolderCycle,
            E::FolderReceivingImport => ErrorKind::FolderReceivingImport,
            E::InvalidCursor => ErrorKind::InvalidCursor,
            E::CursorExpired => ErrorKind::CursorExpired,
            E::InvalidDisplaySize => ErrorKind::InvalidDisplaySize,
            E::UnknownTag => ErrorKind::UnknownTag,
            E::UnknownTagGroup => ErrorKind::UnknownTagGroup,
            E::InvalidTagName => ErrorKind::InvalidTagName,
            E::AmbiguousTag(name) => ErrorKind::AmbiguousTag { name },
            // 只在订阅检查线程里出现，不经命令交给界面；错误代码随订阅界面的文案再加（#368）。
            e @ E::SubscriptionImage(_) => ErrorKind::Message {
                message: e.to_string(),
            },
            E::DuplicateTagName(name) => ErrorKind::DuplicateTagName { name },
            E::ExternalTaken(name) => ErrorKind::ExternalTaken { name },
            E::NamespaceGroup => ErrorKind::NamespaceGroup,
            E::SameTag => ErrorKind::SameTag,
            E::UnknownEagleSource => ErrorKind::UnknownEagleSource,
            E::EagleLocationTaken => ErrorKind::EagleLocationTaken,
            E::LensChanged => ErrorKind::LensChanged,
            E::OutdatedLibrary => ErrorKind::OutdatedLibrary,
            E::PackageImage(cause) => ErrorKind::PackageImage {
                cause: Box::new(cause.kind),
            },
            E::MergeTargetGone => ErrorKind::MergeTargetGone,
            E::NotInTrash => ErrorKind::NotInTrash,
            E::DeletePreviewStale => ErrorKind::DeletePreviewStale,
            E::ReferenceGroups(cause) => ErrorKind::ReferenceGroupsUnchecked {
                cause: Box::new(cause.kind),
            },
            E::Io(e) => ErrorKind::Io {
                detail: e.to_string(),
            },
            E::Db(e) => ErrorKind::Database {
                detail: e.to_string(),
            },
            E::Migration(e) => ErrorKind::Migration {
                detail: e.to_string(),
            },
            E::Image(e) => ErrorKind::ImageDecode {
                detail: e.to_string(),
            },
            E::Undecodable(detail) => ErrorKind::Undecodable { detail },
            E::OriginalMissing(p) => ErrorKind::OriginalMissing { path: path(&p) },
            E::RestoredOriginalMismatch(file) => ErrorKind::RestoredOriginalMismatch { file },
            E::ReadOnlyProvider => ErrorKind::LibraryReadOnly,
            E::DestinationRevoked => ErrorKind::DestinationRevoked,
            E::ClipboardImage(cause) => ErrorKind::ClipboardImage {
                cause: Box::new(cause.kind),
            },
        }
    }
}

impl From<ImportItemError> for ErrorKind {
    fn from(error: ImportItemError) -> Self {
        use ImportItemError as E;
        match error {
            E::TargetUnavailable(e) => Self::ImportTargetUnavailable {
                cause: Box::new(e.into()),
            },
            E::WriteFailed(e) => Self::ImportWriteFailed {
                cause: Box::new(e.into()),
            },
            // 写 pending 记录的数据库原文按系统错误原样附上，不经资料库错误的代码。
            E::PendingNotWritten(e) => Self::ImportWriteFailed {
                cause: Box::new(Self::System {
                    detail: e.to_string(),
                }),
            },
            E::Crashed => Self::ImportItemCrashed,
            E::Cancelled => Self::ImportCancelled,
            E::Undecodable(detail) => Self::ImportUndecodable { detail },
            E::EagleOriginalMissing => Self::EagleOriginalMissing,
            E::Io(e) => Self::System {
                detail: e.to_string(),
            },
            E::EagleSizeMismatch => Self::EagleItemSizeMismatch,
            E::PackageShaMismatch => Self::PackageShaMismatch,
            E::DeletionMemoryUnreadable(e) => Self::DeletionMemoryUnreadable {
                detail: e.to_string(),
            },
            E::StagedFileMismatch => Self::StagedFileMismatch,
            E::OriginalContentMismatch => Self::OriginalContentMismatch,
            E::OriginalChanged => Self::OriginalChangedDuringImport,
            E::BackupFolder => Self::ImportBackupFolder,
        }
    }
}

impl From<DeviceLibraryError> for ErrorKind {
    fn from(e: DeviceLibraryError) -> Self {
        match e {
            DeviceLibraryError::Registry(e) => ErrorKind::Registry {
                detail: e.to_string(),
            },
            DeviceLibraryError::Library(e) => e.into(),
            DeviceLibraryError::UnknownLibrary => ErrorKind::UnknownLibrary,
            DeviceLibraryError::StaleLibrary => ErrorKind::StaleLibrary,
            DeviceLibraryError::IdentityChanged { root } => {
                ErrorKind::IdentityChanged { root: path(&root) }
            }
            DeviceLibraryError::Unavailable { root, reason } => ErrorKind::LibraryUnavailable {
                root: path(&root),
                reason: Box::new(reason.into()),
            },
        }
    }
}

impl<E: Into<ErrorKind>> From<WriterWaitError<E>> for ErrorKind {
    fn from(e: WriterWaitError<E>) -> Self {
        match e {
            WriterWaitError::Request(e) => e.into(),
            WriterWaitError::TimedOut(notice) => ErrorKind::OrganizeTimedOut {
                libraries: notice.finishing,
            },
        }
    }
}

impl From<CatalogError> for ErrorKind {
    fn from(e: CatalogError) -> Self {
        match e {
            CatalogError::Io(e) => ErrorKind::CatalogIo {
                detail: e.to_string(),
            },
            CatalogError::Storage(e) => ErrorKind::CatalogStorage {
                detail: e.to_string(),
            },
            CatalogError::Data(e) => ErrorKind::CatalogData {
                detail: e.to_string(),
            },
            CatalogError::Library(e) => e.into(),
            CatalogError::UnknownTag => ErrorKind::CatalogUnknownTag,
            CatalogError::Command(e) => e.kind,
            CatalogError::InvalidDefinition(cause) => ErrorKind::CatalogInvalidDefinition {
                cause: Box::new(cause.kind),
            },
            CatalogError::UnknownGroup => ErrorKind::CatalogUnknownGroup,
            CatalogError::InvalidGroupMembers => ErrorKind::CatalogInvalidGroupMembers,
            CatalogError::UnknownMapping => ErrorKind::CatalogUnknownMapping,
            CatalogError::NamespaceMismatch => ErrorKind::CatalogNamespaceMismatch,
            CatalogError::UnsupportedFormat => ErrorKind::CatalogUnsupportedFormat,
            CatalogError::InvalidName => ErrorKind::CatalogInvalidName,
            CatalogError::StaleNameMigration => ErrorKind::CatalogStaleNameMigration,
            CatalogError::StaleApproxConflict => ErrorKind::CatalogStaleApproxConflict,
            CatalogError::IncompleteNameMigration => ErrorKind::CatalogIncompleteNameMigration,
        }
    }
}

impl From<GroupError> for ErrorKind {
    fn from(e: GroupError) -> Self {
        match e {
            GroupError::Io(detail) => ErrorKind::GroupIo { detail },
            GroupError::UnknownGroup => ErrorKind::UnknownGroup,
            GroupError::InvalidName => ErrorKind::InvalidGroupName,
            GroupError::NoMembers => ErrorKind::GroupNoMembers,
            GroupError::UnsupportedVersion(version) => {
                ErrorKind::GroupUnsupportedVersion { version }
            }
            GroupError::Invalid(cause) => ErrorKind::GroupInvalid {
                cause: Box::new(cause.kind),
            },
            GroupError::MembersUnavailable(members) => {
                ErrorKind::GroupMembersUnavailable { members }
            }
            GroupError::NotAPackage => ErrorKind::NotAPackage,
            GroupError::PackageDamaged(cause) => ErrorKind::PackageDamaged {
                cause: Box::new(cause.kind),
            },
            GroupError::Library(cause) => cause.kind,
        }
    }
}

impl From<BackupError> for ErrorKind {
    fn from(e: BackupError) -> Self {
        match e {
            BackupError::TargetUnavailable(p) => {
                ErrorKind::BackupTargetUnavailable { path: path(&p) }
            }
            BackupError::UnknownSnapshot => ErrorKind::UnknownSnapshot,
            BackupError::Incomplete(cause) => ErrorKind::SnapshotIncomplete {
                cause: Box::new((*cause).into()),
            },
            BackupError::Io(e) => ErrorKind::BackupIo {
                detail: e.to_string(),
            },
            BackupError::TargetWrite(e) if e.kind() == std::io::ErrorKind::StorageFull => {
                ErrorKind::BackupTargetDiskFull
            }
            BackupError::TargetWrite(_) => ErrorKind::BackupTargetWriteFailed,
            BackupError::Library(e) => e.into(),
            BackupError::Group(e) => e.into(),
        }
    }
}

impl From<StoreProblem> for ErrorKind {
    fn from(problem: StoreProblem) -> Self {
        match problem {
            StoreProblem::Changed => Self::BackupOriginalChanged,
            StoreProblem::Unreadable(e) => Self::BackupOriginalUnreadable {
                detail: e.to_string(),
            },
            StoreProblem::Target(e) => e.into(),
        }
    }
}

impl From<RestoreProblem> for ErrorKind {
    fn from(problem: RestoreProblem) -> Self {
        use RestoreProblem as P;
        match problem {
            P::Unfinished => Self::BackupUnfinished,
            P::ManifestUnreadable(e) => Self::ManifestUnreadable {
                detail: e.to_string(),
            },
            P::ManifestDamaged(e) => Self::ManifestDamaged {
                detail: e.to_string(),
            },
            P::NotABackup => Self::NotABackup,
            P::NewerVersion(version) => Self::BackupFromNewerVersion { version },
            P::DatabaseKey => Self::SnapshotDatabaseKey,
            P::LibraryMismatch { name } => Self::SnapshotLibraryMismatch { name },
            P::DefinitionsConflict(e) => Self::SnapshotDefinitionsConflict {
                cause: Box::new(e.into()),
            },
            P::GroupUnreadable { name, error } => Self::SnapshotGroupUnreadable {
                name,
                detail: error.to_string(),
            },
            P::GroupMismatch { name } => Self::SnapshotGroupMismatch { name },
            P::CapturesMismatch { name } => Self::SnapshotCapturesMismatch { name },
            P::RoundTripMismatch => Self::RestoreRoundTripMismatch,
            P::RollbackIncomplete { cause, rollback } => Self::RestoreRollbackIncomplete {
                cause: Box::new((*cause).into()),
                rollback: Box::new((*rollback).into()),
            },
            P::JournalDamaged(e) => Self::RestoreJournalDamaged {
                detail: e.to_string(),
            },
            P::JournalMismatch => Self::RestoreJournalMismatch,
            P::JournalLocation => Self::RestoreJournalLocation,
            P::StageNotOwned => Self::RestoreStageNotOwned,
            P::ResultLocation => Self::RestoreResultLocation,
            P::LibraryNotOwned => Self::RestoreLibraryMismatch,
            P::GroupNotOwned => Self::RestoreGroupMismatch,
        }
    }
}

impl From<RoundTripProblem> for ErrorKind {
    fn from(problem: RoundTripProblem) -> Self {
        use RoundTripProblem as P;
        let library = |name, cause: ErrorKind| Self::CheckLibraryProblem {
            name,
            cause: Box::new(cause),
        };
        match problem {
            P::Original { name, problem } => library(name, problem.into()),
            P::Curation { name, problem } => library(name, problem.into()),
            P::LibraryUnchecked { name, error } => library(name, error.into()),
            P::LibraryUnreadable { name, error } => Self::CheckLibraryUnreadable {
                name,
                cause: Box::new(error.into()),
            },
            P::GroupUnreadable { name, error } => Self::BackupGroupProblem {
                name,
                cause: Box::new(error.into()),
            },
            P::GroupMismatch { name } => Self::CheckGroupMismatch { name },
            P::MemberMismatch { name, member } => Self::CheckMemberMismatch { name, member },
            P::CaptureMismatch { name, member } => Self::CheckCaptureMismatch { name, member },
            P::MemberSizeMismatch { name, member } => {
                Self::CheckMemberSizeMismatch { name, member }
            }
            P::MemberUnreadable {
                name,
                member,
                error,
            } => Self::CheckMemberUnreadable {
                name,
                member,
                cause: Box::new(error.into()),
            },
        }
    }
}

#[cfg(all(test, windows))]
#[test]
fn backup_reports_windows_disk_full() {
    for code in [112, 39] {
        let error = std::io::Error::from_raw_os_error(code);
        let kind = ErrorKind::from(BackupError::TargetWrite(error));
        assert_eq!(
            serde_json::to_value(kind).unwrap()["code"],
            "backupTargetDiskFull"
        );
    }
}

impl From<SourceProblem> for ErrorKind {
    fn from(error: SourceProblem) -> Self {
        match error {
            SourceProblem::Unregistered => Self::BackupLibraryNotRegistered,
            SourceProblem::Library(error) => error.into(),
        }
    }
}

impl From<OriginalCheckProblem> for ErrorKind {
    fn from(problem: OriginalCheckProblem) -> Self {
        match problem {
            OriginalCheckProblem::Missing(file) => Self::CheckOriginalMissing { file },
            OriginalCheckProblem::Mismatch(file) => Self::CheckOriginalMismatch { file },
            OriginalCheckProblem::Unreadable { file, error } => Self::CheckOriginalUnreadable {
                file,
                detail: error.to_string(),
            },
            OriginalCheckProblem::Count { snapshot, restored } => {
                Self::CheckOriginalCount { snapshot, restored }
            }
        }
    }
}

impl From<TableCheckProblem> for ErrorKind {
    fn from(problem: TableCheckProblem) -> Self {
        Self::CheckTableMismatch {
            table: problem.table,
            snapshot: problem.snapshot,
            restored: problem.restored,
            same_content: problem.same_content,
        }
    }
}

impl From<StoreError> for ErrorKind {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::Io(e) => ErrorKind::SubscriptionStore {
                detail: e.to_string(),
            },
            StoreError::Sqlite(e) => ErrorKind::SubscriptionStore {
                detail: e.to_string(),
            },
            StoreError::Migration(e) => ErrorKind::SubscriptionStoreUpgrade {
                detail: e.to_string(),
            },
            StoreError::UnknownSubscription => ErrorKind::SubscriptionUnknown,
            StoreError::AlreadyReceived => ErrorKind::SubscriptionWorkTaken,
            StoreError::MovedElsewhere => ErrorKind::SubscriptionRecordsChanged,
        }
    }
}

impl From<SettingsError> for ErrorKind {
    fn from(e: SettingsError) -> Self {
        match e {
            SettingsError::Io(e) => ErrorKind::SettingsIo {
                detail: e.to_string(),
            },
            SettingsError::TagThresholds => ErrorKind::TagThresholdsInvalid,
        }
    }
}

impl From<ShortcutError> for ErrorKind {
    fn from(e: ShortcutError) -> Self {
        match e {
            ShortcutError::Invalid(ShortcutProblem::TwoMainKeys) => ErrorKind::ShortcutTwoMainKeys,
            ShortcutError::Invalid(ShortcutProblem::NoMainKey) => ErrorKind::ShortcutNoMainKey,
            ShortcutError::Invalid(ShortcutProblem::HindersTyping) => {
                ErrorKind::ShortcutHindersTyping
            }
            ShortcutError::UsedBy(action) => ErrorKind::ShortcutUsedBy { action },
            ShortcutError::Unavailable(reason) => ErrorKind::ShortcutUnavailable { reason },
            ShortcutError::Settings(e) => e.into(),
        }
    }
}

impl From<UiScaleError> for ErrorKind {
    fn from(e: UiScaleError) -> Self {
        match e {
            UiScaleError::Unsupported(percent) => ErrorKind::UiScaleUnsupported { percent },
            UiScaleError::Io(e) => ErrorKind::UiScaleIo {
                detail: e.to_string(),
            },
        }
    }
}

impl From<InterfaceLanguageError> for ErrorKind {
    fn from(e: InterfaceLanguageError) -> Self {
        match e {
            InterfaceLanguageError::Unsupported(lang) => {
                ErrorKind::UnknownInterfaceLanguage { lang }
            }
            InterfaceLanguageError::Io(e) => ErrorKind::InterfaceLanguageIo {
                detail: e.to_string(),
            },
        }
    }
}

impl From<CaptureError> for ErrorKind {
    fn from(e: CaptureError) -> Self {
        match e {
            CaptureError::EmptySelection => ErrorKind::EmptySelection,
            CaptureError::SourceUnavailable(reason) => {
                ErrorKind::CaptureSourceUnavailable { reason }
            }
            CaptureError::SourceChanged => ErrorKind::CaptureSourceChanged,
            CaptureError::Sealed => ErrorKind::CaptureSealed,
            CaptureError::Pixels(detail) => ErrorKind::CapturePixels { detail },
            CaptureError::History(e) => e.into(),
        }
    }
}

impl From<HistoryError> for ErrorKind {
    fn from(e: HistoryError) -> Self {
        match e {
            HistoryError::Unknown => ErrorKind::CaptureUnknown,
            HistoryError::Collect(cause) => ErrorKind::CollectFailed {
                cause: Box::new(cause.kind),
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

impl From<PinError> for ErrorKind {
    fn from(e: PinError) -> Self {
        match e {
            PinError::CropOutsideImage => ErrorKind::CropOutsideImage,
        }
    }
}
