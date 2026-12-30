//! 领域错误换成错误代码。

use std::path::Path;

use super::ErrorKind;
use crate::backup::{BackupError, RestoreProblem, RoundTripProblem, SourceProblem, StoreProblem};
use crate::desktop::{CaptureError, PinError};
use crate::interface_lang::InterfaceLanguageError;
use crate::library::{
    ColorQueryError, Error as LibraryError, OriginalCheckProblem, SharePackageError,
    TableCheckProblem,
};
use crate::palette_cache::CacheError;
use crate::reference_groups::GroupError;
use crate::session::{PaletteAccessError, WorkspaceLensError};
use crate::shortcuts::ShortcutProblem;
use crate::subscription::StoreError;
use crate::subscription::pixiv::ProfileError;
use crate::tag_catalog::CatalogError;
use crate::{
    DeviceLibraryError, LibraryMoveError, SettingsError, ShortcutError, UiScaleError,
    WriterWaitError,
};

#[macro_use]
mod project;

mod capture;
mod eagle;
mod import;
mod permanent_delete;
mod reference_package;
mod settings_backup;
mod subscription;
mod tag_definitions;
mod tagging;

fn path(p: &Path) -> String {
    p.display().to_string()
}

fn check_library(name: String, cause: impl Into<ErrorKind>) -> ErrorKind {
    ErrorKind::CheckLibraryProblem {
        name,
        cause: Box::new(cause.into()),
    }
}

project_error!(WorkspaceLensError as E {
    forward { Device, Catalog, Palettes }
    map {
        E::LensStale(stale) => LibraryError::from(stale).into(),
        E::CursorExpired => LibraryError::CursorExpired.into(),
    }
});

project_error!(PaletteAccessError as E { forward { Workspace, Cache } });

/// 色卡缓存可以重建：不论打不开、读不出还是写不进，界面都只说暂时用不了。
impl From<CacheError> for ErrorKind {
    fn from(error: CacheError) -> Self {
        Self::PalettesUnavailable {
            detail: error.to_string(),
        }
    }
}

project_error!(ColorQueryError as E {
    map {
        E::TooMany { limit, .. } => Self::TooManyColors { limit },
        // 没有颜色时调用方跳过筛选，不会走到这里。
        e @ E::Empty => Self::Message { message: e.to_string() },
    }
});

project_error!(LibraryError as E {
    unit {
        InvalidLibraryFileName => InvalidLibraryFileName,
        InvalidName => InvalidLibraryName, InvalidFolderName => InvalidFolderName,
        UnknownImage => UnknownImage, SourceChanged => SourceChanged,
        UnknownFolder => UnknownFolder, FolderCycle => FolderCycle,
        UnknownSmartFolder => UnknownSmartFolder, SmartFolderCycle => SmartFolderCycle,
        SmartFolderChanged => SmartFolderChanged,SmartFolderScopeCycle => SmartFolderScopeCycle,
 SmartFolderUndoStale => SmartFolderUndoStale,
        FolderReceivingImport => FolderReceivingImport, InvalidCursor => InvalidCursor,
        CursorExpired => CursorExpired, InvalidDisplaySize => InvalidDisplaySize,
        UnknownTag => UnknownTag, UnknownTagGroup => UnknownTagGroup, InvalidTagName => InvalidTagName,
        NamespaceGroup => NamespaceGroup, SameTag => SameTag,
        UnknownEagleSource => UnknownEagleSource, EagleLocationTaken => EagleLocationTaken,
        LensChanged => LensChanged, OutdatedLibrary => OutdatedLibrary,
        NewerLibrary => NewerLibrary, LibraryUpgradeVerification => LibraryUpgradeVerification,
        MergeTargetGone => MergeTargetGone,
        NotInTrash => NotInTrash, DeletePreviewStale => DeletePreviewStale,
        ReadOnlyProvider => LibraryReadOnly, DestinationRevoked => DestinationRevoked,
        CaptureMoveConflict => CaptureMoveConflict,
    }
    detail { Io => Io, Db => Database, Migration => Migration, Image => ImageDecode, Undecodable => Undecodable }
    boxed_cause {
        TagDefinitions => TagDefinitionsNotSaved, PackageImage => PackageImage,
        ReferenceGroups => ReferenceGroupsUnchecked, ClipboardImage => ClipboardImage,
    }
    path { NotEmpty => NotEmpty, NotALibrary => NotALibrary, OriginalMissing => OriginalMissing }
    field {
        name: AmbiguousTag => AmbiguousTag, name: DuplicateTagName => DuplicateTagName,
        name: ExternalTaken => ExternalTaken, file: RestoredOriginalMismatch => RestoredOriginalMismatch,
        version: SmartFolderQueryVersion => SmartFolderQueryVersion,
    }
    map {
        E::SmartFolderQuery(_) => Self::SmartFolderQuery,
        // 只在订阅检查线程里出现，不经命令交给界面；错误代码随订阅界面的文案再加（#368）。
        e @ E::SubscriptionImage(_) => Self::Message { message: e.to_string() },
    }
});

project_error!(LibraryMoveError as E {
    unit {
        Busy => LibraryMoveBusy, Target => LibraryMoveTarget, Name => LibraryMoveName,
        Occupied => LibraryMoveOccupied,
        Changed => LibraryMoveChanged, Verification => LibraryMoveVerification,
        Cancelled => LibraryMoveCancelled,
    }
    fields { NoSpace => FileNoSpace { missing } }
    forward { Library }
    map { E::NotSwitched(_) => Self::LibraryMoveNotSwitched }
});

project_error!(DeviceLibraryError as E {
    unit {
        UnknownLibrary => UnknownLibrary, StaleLibrary => StaleLibrary,
        NoAvailableSaveDestination => NoAvailableSaveDestination,
    }
    detail { Registry => Registry }
    forward { Library, Move }
    map {
        E::IdentityChanged { root } => Self::IdentityChanged { root: path(&root) },
        E::Unavailable { root, reason } => Self::LibraryUnavailable { root: path(&root), reason: Box::new(reason.into()) },
    }
});

impl<E: Into<ErrorKind>> From<WriterWaitError<E>> for ErrorKind {
    fn from(error: WriterWaitError<E>) -> Self {
        match error {
            WriterWaitError::Request(error) => error.into(),
            WriterWaitError::TimedOut(notice) => Self::OrganizeTimedOut {
                libraries: notice.finishing,
            },
        }
    }
}

project_error!(CatalogError as E {
    unit {
        UnknownTag => CatalogUnknownTag, UnknownGroup => CatalogUnknownGroup,
        InvalidGroupMembers => CatalogInvalidGroupMembers, UnknownMapping => CatalogUnknownMapping,
        NamespaceMismatch => CatalogNamespaceMismatch, UnsupportedFormat => CatalogUnsupportedFormat,
        InvalidName => CatalogInvalidName, StaleNameMigration => CatalogStaleNameMigration,
        StaleApproxConflict => CatalogStaleApproxConflict, IncompleteNameMigration => CatalogIncompleteNameMigration,
    }
    detail { Io => CatalogIo, Storage => CatalogStorage, Data => CatalogData }
    cause { InvalidDefinition => CatalogInvalidDefinition }
    forward { Library }
    map {
        E::Device(error) => (*error).into(),
        E::Projected(error) => error.kind,
        E::ConflictingDefinitions => Self::CatalogInvalidDefinition { cause: Box::new(Self::ConflictingTagDefinitions) },
        E::SettingsTagReferences => Self::CatalogInvalidDefinition { cause: Box::new(Self::SettingsTagReferences) },
    }
});

project_error!(GroupError as E {
    unit { UnknownGroup => UnknownGroup, InvalidName => InvalidGroupName, NoMembers => GroupNoMembers, NotAPackage => NotAPackage, Moving => CaptureMoveConflict }
    detail { Io => GroupIo }
    map {
        E::UnsupportedVersion(version) => Self::GroupUnsupportedVersion { version },
        E::Invalid(cause) => Self::GroupInvalid { cause: Box::new(cause.kind) },
        E::MembersUnavailable(members) => Self::GroupMembersUnavailable { members },
        E::PackageDamaged(damage) => Self::PackageDamaged { cause: Box::new(damage.into()) },
        E::PackageImportStopped { done, total, cause } => Self::PackageImportStopped {
            done, total, number: done + 1, cause: Box::new(cause.kind),
        },
        E::Library(cause) => cause.kind,
        // 与参考组文件的其他毛病一样归在 GroupInvalid 下（同 usage 与 get 的投影）。
        E::Unreadable { name, cause } => Self::GroupInvalid {
            cause: Box::new(Self::GroupUnreadable { name, cause: Box::new(cause.kind) }),
        },
        E::FileMismatch => Self::GroupInvalid { cause: Box::new(Self::GroupFileMismatch) },
    }
});

impl From<SharePackageError> for ErrorKind {
    fn from(error: SharePackageError) -> Self {
        match error {
            // 容器层的错误与备份包共用同一组 file* 代码，不另造重复的。
            SharePackageError::Package(error) => error.into(),
            SharePackageError::Library(error) => error.into(),
            SharePackageError::Catalog(error) => error.into(),
            SharePackageError::ContentTooLarge => Self::ShareContentTooLarge,
            SharePackageError::Damaged(detail) => Self::SharePackageDamaged { detail },
            SharePackageError::OriginalChanged { path } => Self::SharePackageOriginalChanged {
                path: path.display().to_string(),
            },
            SharePackageError::ImageNotImported { file, cause } => {
                Self::SharePackageImportStopped {
                    file,
                    cause: Box::new(cause.into()),
                }
            }
            SharePackageError::Io(error) => Self::Io {
                detail: error.to_string(),
            },
        }
    }
}

project_error!(BackupError as E {
    unit {
        UnknownSnapshot => UnknownSnapshot, BackupFolderRequired => BackupFolderRequired,
        RestoreIntoBackup => RestoreIntoBackup
    }
    detail { Io => BackupIo }
    boxed_cause { Incomplete => SnapshotIncomplete }
    path { TargetUnavailable => BackupTargetUnavailable }
    forward { Library, Group, Package }
    map {
        E::GroupNeedsLibrary { group, library } => Self::RestoreGroupNeedsLibrary { group, library },
        E::LibraryNameTaken { name } => Self::RestoreLibraryNameTaken { name },
        E::Cancelled => Self::RestoreCancelled,
        E::Problems(problems) => Self::BackupProblems {
            problems: problems.into_iter().map(|p| p.kind).collect(),
        },
        E::TargetWrite(error) => {
            if error.kind() == std::io::ErrorKind::StorageFull {
                Self::BackupTargetDiskFull
            } else {
                Self::BackupTargetWriteFailed
            }
        }
    }
});

impl From<crate::package::PackageError> for ErrorKind {
    fn from(error: crate::package::PackageError) -> Self {
        use crate::package::PackageError as E;
        match error {
            E::NotAPackage => Self::NotAKinshokoFile,
            E::NeedsUpdate => Self::FileNeedsUpdate,
            E::Damaged(detail) => Self::FileDamaged { detail },
            E::NoSpace { needed, free } => Self::FileNoSpace {
                missing: needed.saturating_sub(free),
            },
            E::TooLargeForVolume { limit, .. } => Self::FileSizeLimit { limit },
            E::Cancelled => Self::FileExportCancelled,
            E::Write(error) if error.kind() == std::io::ErrorKind::StorageFull => {
                Self::BackupTargetDiskFull
            }
            E::Write(error) => Self::FileWriteFailed {
                detail: error.to_string(),
            },
            E::Io(error) => Self::BackupIo {
                detail: error.to_string(),
            },
        }
    }
}

project_error!(StoreProblem as E {
    unit { Changed => BackupOriginalChanged } detail { Unreadable => BackupOriginalUnreadable }
    forward { Target }
});

project_error!(RestoreProblem as E {
    unit {
        Unfinished => BackupUnfinished, NotABackup => NotABackup,
        ManifestIdMismatch => SnapshotManifestMismatch,
        RoundTripMismatch => RestoreRoundTripMismatch,
        JournalMismatch => RestoreJournalMismatch, JournalLocation => RestoreJournalLocation,
        StageNotOwned => RestoreStageNotOwned, ResultLocation => RestoreResultLocation,
        LibraryNotOwned => RestoreLibraryMismatch, GroupNotOwned => RestoreGroupMismatch,
    }
    detail { ManifestUnreadable => ManifestUnreadable, ManifestDamaged => ManifestDamaged, JournalDamaged => RestoreJournalDamaged }
    cause { DefinitionsConflict => SnapshotDefinitionsConflict }
    field { version: NewerVersion => BackupFromNewerVersion }
    fields {
        LibraryMismatch => SnapshotLibraryMismatch { name }, GroupMismatch => SnapshotGroupMismatch { name },
        CapturesMismatch => SnapshotCapturesMismatch { name },
    }
    map {
        E::GroupUnreadable { name, error } => Self::SnapshotGroupUnreadable { name, detail: error.to_string() },
        E::OriginalMissing { name, file } => Self::CheckLibraryProblem {
            name, cause: Box::new(Self::CheckOriginalMissing { file }),
        },
        E::RollbackIncomplete { cause, rollback } => Self::RestoreRollbackIncomplete {
            cause: Box::new((*cause).into()), rollback: Box::new((*rollback).into()),
        },
    }
});

project_error!(RoundTripProblem as E {
    fields {
        GroupMismatch => CheckGroupMismatch { name }, MemberMismatch => CheckMemberMismatch { name, member },
        CaptureMismatch => CheckCaptureMismatch { name, member }, MemberSizeMismatch => CheckMemberSizeMismatch { name, member },
    }
    map {
        E::Original { name, problem } => check_library(name, problem),
        E::Curation { name, problem } => check_library(name, problem),
        E::LibraryUnchecked { name, error } => check_library(name, error),
        E::LibraryUnreadable { name, error } => Self::CheckLibraryUnreadable { name, cause: Box::new(error.into()) },
        E::GroupUnreadable { name, error } => Self::BackupGroupProblem { name, cause: Box::new(error.into()) },
        E::MemberUnreadable { name, member, error } => Self::CheckMemberUnreadable {
            name, member, cause: Box::new(error.into()),
        },
    }
});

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

project_error!(SourceProblem as E {
    unit { Unregistered => BackupLibraryNotRegistered } forward { Library }
});

project_error!(OriginalCheckProblem as E {
    field { file: Missing => CheckOriginalMissing, file: Mismatch => CheckOriginalMismatch }
    fields { Count => CheckOriginalCount { snapshot, restored } }
    map {
        E::Unreadable { file, error } => Self::CheckOriginalUnreadable { file, detail: error.to_string() },
    }
});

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

project_error!(StoreError as E {
    unit {
        UnknownSubscription => SubscriptionUnknown, AlreadyReceived => SubscriptionWorkTaken,
        MovedElsewhere => SubscriptionRecordsChanged, AlreadySubscribed => AlreadySubscribed,
    }
    detail { Io => SubscriptionStore, Sqlite => SubscriptionStore, Migration => SubscriptionStoreUpgrade }
    map {
        E::InvalidWorkPages => Self::SubscriptionSource { reason: crate::subscription::SourceError::Unsupported },
    }
});

project_error!(SettingsError as E {
    unit { TagThresholds => TagThresholdsInvalid } detail { Io => SettingsIo }
});

project_error!(ShortcutError as E {
    field { action: UsedBy => ShortcutUsedBy, reason: Unavailable => ShortcutUnavailable }
    forward { Settings }
    map {
        E::Invalid(ShortcutProblem::TwoMainKeys) => Self::ShortcutTwoMainKeys,
        E::Invalid(ShortcutProblem::NoMainKey) => Self::ShortcutNoMainKey,
        E::Invalid(ShortcutProblem::HindersTyping) => Self::ShortcutHindersTyping,
    }
});

project_error!(UiScaleError as E {
    detail { Io => UiScaleIo } field { percent: Unsupported => UiScaleUnsupported }
});

project_error!(InterfaceLanguageError as E {
    detail { Io => InterfaceLanguageIo } field { lang: Unsupported => UnknownInterfaceLanguage }
});

project_error!(CaptureError as E {
    unit { EmptySelection => EmptySelection, SourceChanged => CaptureSourceChanged, Sealed => CaptureSealed }
    detail { Pixels => CapturePixels }
    field { reason: SourceUnavailable => CaptureSourceUnavailable }
    forward { History }
});

project_error!(PinError as E { unit { CropOutsideImage => CropOutsideImage } });

project_error!(ProfileError as E {
    unit { NotFound => ArtistNotFound } field { reason: Source => SubscriptionSource }
});
