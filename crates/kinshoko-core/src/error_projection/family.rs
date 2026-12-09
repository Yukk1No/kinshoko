//! Recovery policy for wire errors. Persisted codes and their payloads stay in `ErrorKind`.
use super::ErrorKind;
use crate::subscription::SourceError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrorFamily {
    Stale,
    NotFound,
    Unavailable,
    Permission,
    Validation,
    RateLimited,
    AuthRequired,
    Io,
    Internal,
    Cancelled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ErrorMetadata {
    pub family: ErrorFamily,
    /// The condition can clear without changing the request. Operations that
    /// can have partially committed are deliberately not marked for retry.
    pub retryable: bool,
}

// The binding exporter reads the same exhaustive rows for old stored reasons
// and current command rejections. No metadata is serialized into either.
macro_rules! classify {
    ($value:expr, $kind:ident, {
        $($family:ident $retry:literal => [$($leaf:ident),+ $(,)?]),+ $(,)?
    }, { $($extra:pat => $result:expr),* $(,)? }) => {
        match $value {
            $($($kind::$leaf { .. })|+ => ErrorMetadata { family: ErrorFamily::$family, retryable: $retry },)+
            $($extra => $result,)*
        }
    };
}

macro_rules! http_classes {
    ($status:expr, { $($pattern:pat => $family:ident $retry:literal),+ $(,)? }) => {
        match $status {
            $($pattern => ErrorMetadata { family: ErrorFamily::$family, retryable: $retry },)+
        }
    };
}

fn http_metadata(status: u16) -> ErrorMetadata {
    http_classes!(status, {
        401 => AuthRequired false,
        403 => Permission false,
        404 => NotFound false,
        429 => RateLimited true,
        408 => Unavailable true,
        500..=599 => Unavailable true,
        _ => Unavailable false,
    })
}

fn source_metadata(reason: &SourceError) -> ErrorMetadata {
    classify!(reason, SourceError, {
        RateLimited true => [RateLimited],
        Unavailable true => [Busy, Network],
        AuthRequired false => [LoginRequired, LoginExpired],
        Validation false => [Unreadable, Unsupported],
        Io false => [Store],
        Cancelled false => [Cancelled],
    }, {
        SourceError::Status { status } => http_metadata(*status),
    })
}

impl ErrorKind {
    pub fn metadata(&self) -> ErrorMetadata {
        classify!(self, ErrorKind, {
            Stale false => [
                SourceChanged, CursorExpired, LensChanged, OutdatedLibrary, MergeTargetGone,
                DeletePreviewStale, StaleLibrary, IdentityChanged, CatalogStaleApproxConflict,
                CatalogStaleNameMigration, BackupOriginalChanged, SettingsBackupChanged,
                SubscriptionRecordsChanged, CaptureSourceChanged, TagMappingSafeModeChanged,
                TagNamesSafeModeChanged, NameMigrationSafeModeChanged, CaptureSessionExpired,
                CaptureSourceClosed, CaptureSafeModeChanged, CaptureMainWindowRebuilt,
                PinClosed, PinCaptureGone, OriginalChangedDuringImport, CaptureUndoExpired,
                CaptureMoveConflict, SharePackageOriginalChanged,
            ],
            NotFound false => [
                UnknownImage, UnknownFolder, UnknownTag, UnknownTagGroup, UnknownEagleSource,
                OriginalMissing, UnknownLibrary, CatalogUnknownGroup, CatalogUnknownTag,
                CatalogUnknownMapping, UnknownGroup, UnknownSnapshot, SourceOriginalMissing,
                BackupLibraryNotRegistered, CheckOriginalMissing, ArtistNotFound, SubscriptionUnknown,
                CaptureUnknown, NoLibrary, NoMonitor, NoBackupTarget, BackupTargetMissing,
                NoCaptureInProgress, MemberCaptureMissing, PackageCaptureMissing, PackageImageMissing,
                EagleItemUnknownFolder, EagleOriginalMissing, UnknownFidelitySample,
            ],
            Permission false => [LibraryReadOnly, DestinationRevoked, PinLocked, PinVeiledNoCopy],
            Unavailable true => [
                FolderReceivingImport, OrganizeTimedOut, LibraryUnavailable, BackupTargetUnavailable,
                NoAvailableSaveDestination, CaptureMovePending,
                ShortcutUnavailable, ReferenceGroupsNotReady, UpdateCheckFailed, BackupRunning,
                BackupOrRestoreRunning, CaptureSourceMoving, ClipboardOpenFailed, DownloadFailed,
                DownloadInterrupted, DownloadIncomplete,
            ],
            Unavailable false => [
                ReferenceGroupsUnchecked, GroupMembersUnavailable, SubscriptionsUnavailable,
                SubscriptionsOff, CaptureSourceUnavailable, LibraryNotOpen, RunLogNotOpen,
                WebView2PageFailed, VisitWebView2Page, UpdateInstalling, UpdateManual, UpdateNoPublicKey,
                UpdateNoEndpoint, CaptureSourcesUnconfirmed, CopiedImageNoMemory, ClipboardNoWindow,
                ClipboardFormatUnavailable, ImportTargetUnavailable, TaggingNoGpu, TaggingGpuUnreliable,
                TaggingVramShort, TaggingRamShort, TaggingNoModel, TaggingDeviceLost,
            ],
            Cancelled false => [ImportCancelled, DownloadStopped, FileExportCancelled, SharePackageCancelled],
            Io false => [
                TagDefinitionsNotSaved, Io, Database, Registry, CatalogIo, CatalogStorage, GroupIo,
                BackupIo, ManifestUnreadable, SnapshotGroupUnreadable, BackupLibraryUnreadable,
                BackupOriginalUnreadable, BackupTargetDiskFull, BackupTargetWriteFailed, FileNoSpace,
                FileTooLargeForDrive, FileWriteFailed,
                CheckLibraryUnreadable, CheckMemberUnreadable, CheckOriginalUnreadable, SettingsIo,
                SettingsBackupUnreadable, UiScaleIo, SubscriptionStore, InterfaceLanguageIo,
                CaptureIo, CaptureSave, ClearRunLogFailed, DiagnosticsSaveFailed, OpenExplorerFailed,
                OpenInFileManager, DefinitionsNotSaved, MappingDefinitionsNotSaved, TagEditDefinitionsNotSaved,
                SourceTagDefinitionsNotSaved, PackageDefinitionsNotSaved, ProcessedDefinitionsNotSaved,
                SavedDefinitionsNotSaved, ClipboardWriteFailed, ClipboardPartlyWritten,
                GroupCaptureUnreadable, GroupUnreadable, ImportWriteFailed, DeletionMemoryUnreadable,
                TaggingQueueUnreadable, TaggingOriginalUnreadable, TaggingWriteFailed, ModelDirFailed,
                ModelUnreadable, ModelRewriteFailed, ModelPackageUnopenable, ModelPackageUnreadable,
                ModelPackageUnpackFailed, ModelInstallFailed, SharePackageNoSpace, SharePackageTooLargeForVolume,
            ],
            Internal false => [
                Message, System, Migration, PackageImage, ClipboardImage, RestoreRoundTripMismatch,
                RestoreRollbackIncomplete, RestorePendingRollback, BackupProblems, BackupGroupProblem,
                BackupLibraryDefinitions, BackupOriginalProblem, CheckLibraryProblem, SettingsRestorePending,
                SettingsRollbackIncomplete, SubscriptionStoreUpgrade, CapturePixels, CollectFailed,
                AutostartFailed, UpdateUnknownStage, UpdateInstallFailed, ImportPublicationNotStarted,
                AutostartNotSynced, SafeModeScopeIncomplete, LibraryNamesNotRefreshed, LibraryListNotRefreshed,
                CopyPrepareFailed, PackageImportStopped, ImportItemCrashed, TaggingStartFailed, TaggingCrashed,
                SharePackageImportStopped,
            ],
            Validation false => [
                NotAKinshokoFile, FileNeedsUpdate, FileDamaged, RestoreGroupNeedsLibrary,
                InvalidLibraryName, NotEmpty, NotALibrary, FolderCycle, InvalidCursor, InvalidDisplaySize,
                InvalidTagName, AmbiguousTag, DuplicateTagName, ExternalTaken, SameTag, EagleLocationTaken,
                PackageImageUnsupported, NamespaceGroup, NotInTrash, ImageDecode, Undecodable, CatalogData,
                CatalogInvalidDefinition, CatalogInvalidGroupMembers, CatalogNamespaceMismatch, CatalogInvalidName,
                CatalogIncompleteNameMigration, CatalogUnsupportedFormat, InvalidGroupName, GroupNoMembers,
                GroupUnsupportedVersion, GroupInvalid, NotAPackage, PackageDamaged, SnapshotIncomplete,
                BackupUnfinished, ManifestDamaged, NotABackup, BackupFolderRequired, SnapshotManifestMismatch,
                BackupFromNewerVersion, SnapshotDatabaseKey,
                SnapshotLibraryMismatch, SnapshotDefinitionsConflict, SnapshotGroupMismatch, SnapshotCapturesMismatch,
                RestoreJournalDamaged, RestoreJournalMismatch, RestoreJournalLocation, RestoreStageNotOwned,
                RestoreResultLocation, RestoreLibraryMismatch, RestoreGroupMismatch, RestoredOriginalMismatch,
                BackupGroupNewLibrary, CheckGroupMismatch, CheckMemberMismatch, CheckMemberSizeMismatch,
                CheckCaptureMismatch, CheckOriginalMismatch, CheckOriginalCount, CheckTableMismatch,
                SettingsBackupIncompatible, SettingsBackupNoLocation, SettingsPackageIncompatible,
                SettingsPackageSharedShortcut, SettingsBackupInvalid, SettingsBackupExtension, SettingsRestoreUnfinished,
                ShortcutUsedBy, ShortcutTwoMainKeys, ShortcutNoMainKey, ShortcutHindersTyping, TagThresholdsInvalid,
                UiScaleUnsupported, ArtistUnrecognized, AlreadySubscribed, SubscriptionWorkTaken, EmptySelection,
                CaptureSealed, CaptureNotAccepted, CropOutsideImage, SaveTargetMismatch, UnknownInterfaceLanguage,
                UpdateNotPending, UpdateSignatureInvalid, CaptureSourceBoundsInvalid, ClipboardNoImage,
                DroppedImageUnsupported, ClipboardImageUnrecognized, CopiedImageEmpty, CopiedImageTooWide,
                CopiedImageTooTall, CopiedImageTooLarge, DuplicateTagMapping, ConflictingTagDefinitions,
                TagNamespaceMismatch, SnapshotNamespaceMismatch, IdentityNamespaceConflict, InvalidTagIdentity,
                InvalidDefaultNames, InvalidTagAlias, InvalidExternalMapping, ClipboardImageEmpty, VocabularyNoNameColumn,
                SettingsTagReferences, GroupNameMissing, GroupMemberDuplicate, GroupMemberScale, GroupMemberRotation,
                GroupMemberCaptureFile, GroupMemberPin, GroupIdentityExists, MemberCaptureFileInvalid, GroupFileMismatch,
                NotAGroup, WrongFormatVersion, CaptureFileInvalid, PackageOriginalMismatch, PackageNoDefinitions,
                PackageNoLocalMappings, PackageDefinitionNamespace, PackageConflictingDefinitions, PackageCaptureDuplicate,
                PackageMemberNoImage, PackageCaptureMismatch, PackageImageMismatch, ImportBackupFolder, ImportEmptyFile,
                ImportUndecodable, StagedFileMismatch, OriginalContentMismatch, PackageShaMismatch, EagleMetadataInvalid,
                EagleRelocationUnconfirmed, EagleFoldersInvalid, EagleItemPathInvalid, EagleItemFieldInvalid,
                EagleItemIdMismatch, EagleItemSizeOrTags, EagleItemSizeMismatch, TaggingBadImage, ModelChecksumFailed,
                ModelTagsChecksumFailed, ModelIncomplete, ModelRewriteMismatch, ModelPackageNotZip, ModelPackageManyModels,
                ModelPackageNoModel, ModelPackageNoTags, ModelPackageTagsInvalid, ModelPackageUnsupported, ModelPackageDamaged,
                ModelPackageTagsMismatch, ModelImportIncomplete, SharePackageNotAPackage, SharePackageNeedsUpdate,
                SharePackageDamaged,
            ],
        }, {
            ErrorKind::SubscriptionSource { reason } => source_metadata(reason),
            ErrorKind::DownloadRefused { status } => http_metadata(*status),
        })
    }
}
