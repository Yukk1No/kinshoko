//! Wire error codes and parameters ([`ErrorKind`]).

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::ShortcutAction;
use crate::reference_groups::{MemberUnavailable, UnavailableReason};
use crate::shortcuts::HotkeyFailure;

/// 命令失败的原因。`code` 决定文案，其余字段是文案里的参数。前端看到的类型名是 `CommandError`。
///
/// `detail` 是系统或底层库给出的原文（例如磁盘错误），按原样附在文案后面。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(
    tag = "code",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[ts(export, rename = "CommandError")]
pub enum ErrorKind {
    /// 还没有错误代码的错误：`message` 按原样显示。
    Message {
        message: String,
    },
    /// 系统或底层库的错误（窗口、线程、剪贴板等）：`detail` 是它们给出的原文，按原样显示。
    System {
        detail: String,
    },

    // 资料库（`library::Error`）。
    InvalidLibraryName,
    TagDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    NotEmpty {
        path: String,
    },
    NotALibrary {
        path: String,
    },
    UnknownImage,
    SourceChanged,
    UnknownFolder,
    FolderCycle,
    FolderReceivingImport,
    InvalidCursor,
    CursorExpired,
    InvalidDisplaySize,
    UnknownTag,
    UnknownTagGroup,
    InvalidTagName,
    AmbiguousTag {
        name: String,
    },
    DuplicateTagName {
        name: String,
    },
    ExternalTaken {
        name: String,
    },
    SameTag,
    UnknownEagleSource,
    EagleLocationTaken,
    LensChanged,
    OutdatedLibrary,
    PackageImage {
        cause: Box<ErrorKind>,
    },
    PackageImageUnsupported,
    MergeTargetGone,
    NamespaceGroup,
    NotInTrash,
    DeletePreviewStale,
    ReferenceGroupsUnchecked {
        cause: Box<ErrorKind>,
    },
    Io {
        detail: String,
    },
    Database {
        detail: String,
    },
    Migration {
        detail: String,
    },
    ImageDecode {
        detail: String,
    },
    Undecodable {
        detail: String,
    },
    OriginalMissing {
        path: String,
    },
    ClipboardImage {
        cause: Box<ErrorKind>,
    },

    // 本设备的资料库登记（`DeviceLibraryError`、`WriterWaitError`）。
    Registry {
        detail: String,
    },
    UnknownLibrary,
    StaleLibrary,
    IdentityChanged {
        root: String,
    },
    /// 登记的资料库打不开；`reason` 是打不开的原因。
    LibraryUnavailable {
        root: String,
        reason: Box<ErrorKind>,
    },
    /// 这些资料库的导入一直没有收尾，整理没有执行。
    OrganizeTimedOut {
        libraries: Vec<String>,
    },

    // 统一标签目录（`CatalogError`）。
    CatalogIo {
        detail: String,
    },
    CatalogStorage {
        detail: String,
    },
    CatalogData {
        detail: String,
    },
    CatalogInvalidDefinition {
        cause: Box<ErrorKind>,
    },
    CatalogInvalidGroupMembers,
    CatalogUnknownGroup,
    CatalogUnknownTag,
    CatalogUnknownMapping,
    CatalogNamespaceMismatch,
    CatalogInvalidName,
    CatalogStaleApproxConflict,
    CatalogStaleNameMigration,
    CatalogIncompleteNameMigration,
    CatalogUnsupportedFormat,

    // 参考组（`GroupError`）。
    GroupIo {
        detail: String,
    },
    UnknownGroup,
    InvalidGroupName,
    GroupNoMembers,
    GroupUnsupportedVersion {
        version: u32,
    },
    GroupInvalid {
        cause: Box<ErrorKind>,
    },
    GroupMembersUnavailable {
        members: Vec<MemberUnavailable>,
    },
    NotAPackage,
    PackageDamaged {
        cause: Box<ErrorKind>,
    },

    // 备份（`BackupError`）。
    BackupTargetUnavailable {
        path: String,
    },
    UnknownSnapshot,
    SnapshotIncomplete {
        cause: Box<ErrorKind>,
    },
    BackupIo {
        detail: String,
    },
    BackupUnfinished,
    ManifestUnreadable {
        detail: String,
    },
    ManifestDamaged {
        detail: String,
    },
    NotABackup,
    BackupFolderRequired,
    SnapshotManifestMismatch,
    BackupFromNewerVersion {
        version: u32,
    },
    SnapshotDatabaseKey,
    SnapshotLibraryMismatch {
        name: String,
    },
    SnapshotDefinitionsConflict {
        cause: Box<ErrorKind>,
    },
    SnapshotGroupUnreadable {
        name: String,
        detail: String,
    },
    SnapshotGroupMismatch {
        name: String,
    },
    SnapshotCapturesMismatch {
        name: String,
    },
    RestoreRoundTripMismatch,
    RestoreRollbackIncomplete {
        cause: Box<ErrorKind>,
        rollback: Box<ErrorKind>,
    },
    RestoreJournalDamaged {
        detail: String,
    },
    RestoreJournalMismatch,
    RestoreJournalLocation,
    RestoreStageNotOwned,
    RestoreResultLocation,
    RestoreLibraryMismatch,
    RestoreGroupMismatch,
    /// 上次恢复没有回退完，`cause` 是回退时的错误。
    RestorePendingRollback {
        cause: Box<ErrorKind>,
    },
    /// 恢复出的原文件与快照记录不符；`file` 是原图键。
    RestoredOriginalMismatch {
        file: String,
    },
    /// 只读打开的资料库不能写入。
    LibraryReadOnly,
    /// 资料库已取消登记，保存目标不可用。
    DestinationRevoked,
    /// 此来源的原图文件不在，要连接原资料库。
    SourceOriginalMissing,
    // 一次备份没能备份的部分（#359）：`name` 是参考组或资料库的名称。
    /// 这次备份不完整，`problems` 逐条列出。
    BackupProblems {
        problems: Vec<ErrorKind>,
    },
    BackupGroupProblem {
        name: String,
        cause: Box<ErrorKind>,
    },
    BackupGroupNewLibrary {
        name: String,
    },
    BackupLibraryUnreadable {
        name: String,
        cause: Box<ErrorKind>,
    },
    BackupLibraryDefinitions {
        name: String,
        cause: Box<ErrorKind>,
    },
    BackupOriginalProblem {
        name: String,
        file: String,
        cause: Box<ErrorKind>,
    },
    BackupOriginalChanged,
    BackupOriginalUnreadable {
        detail: String,
    },
    BackupTargetDiskFull,
    BackupTargetWriteFailed,
    BackupLibraryNotRegistered,
    // 单文件包（`PackageError`）；`missing` 是还差的字节数。最后一项：组缺依赖的图库。
    NotAKinshokoFile,
    FileNeedsUpdate,
    FileDamaged {
        detail: String,
    },
    FileNoSpace {
        #[ts(type = "number")]
        missing: u64,
    },
    FileTooLargeForDrive,
    FileExportCancelled,
    FileWriteFailed {
        detail: String,
    },
    RestoreGroupNeedsLibrary {
        group: String,
        library: String,
    },
    // 恢复后往返检查发现的问题（`RoundTripCheck`）。
    CheckLibraryProblem {
        name: String,
        cause: Box<ErrorKind>,
    },
    CheckLibraryUnreadable {
        name: String,
        cause: Box<ErrorKind>,
    },
    CheckGroupMismatch {
        name: String,
    },
    CheckMemberMismatch {
        name: String,
        member: String,
    },
    CheckMemberSizeMismatch {
        name: String,
        member: String,
    },
    CheckMemberUnreadable {
        name: String,
        member: String,
        cause: Box<ErrorKind>,
    },
    CheckCaptureMismatch {
        name: String,
        member: String,
    },
    CheckOriginalMissing {
        file: String,
    },
    CheckOriginalMismatch {
        file: String,
    },
    CheckOriginalUnreadable {
        file: String,
        detail: String,
    },
    CheckOriginalCount {
        #[ts(type = "number")]
        snapshot: u64,
        #[ts(type = "number")]
        restored: u64,
    },
    /// 整理信息的一张表与快照不一致；`sameContent` 为真时只是行数不同。
    CheckTableMismatch {
        table: String,
        #[ts(type = "number")]
        snapshot: u64,
        #[ts(type = "number")]
        restored: u64,
        same_content: bool,
    },

    // 设置、快捷键与界面缩放。
    SettingsIo {
        detail: String,
    },
    SettingsBackupIncompatible,
    SettingsBackupNoLocation,
    SettingsPackageIncompatible,
    SettingsPackageSharedShortcut,
    SettingsBackupUnreadable {
        detail: String,
    },
    SettingsBackupInvalid {
        detail: String,
    },
    SettingsBackupExtension,
    SettingsBackupChanged,
    SettingsRestoreUnfinished,
    SettingsRestorePending {
        cause: Box<ErrorKind>,
    },
    SettingsRollbackIncomplete {
        cause: Box<ErrorKind>,
        rollback: Box<ErrorKind>,
        journal_kept: bool,
    },
    ShortcutUsedBy {
        action: ShortcutAction,
    },
    ShortcutUnavailable {
        reason: HotkeyFailure,
    },
    ShortcutTwoMainKeys,
    ShortcutNoMainKey,
    ShortcutHindersTyping,
    TagThresholdsInvalid,
    UiScaleUnsupported {
        percent: u16,
    },
    UiScaleIo {
        detail: String,
    },

    // 订阅（#368）：订阅记录打不开，或设置里关掉了。
    SubscriptionsUnavailable,
    SubscriptionsOff,
    /// 订阅画师（#369）：输入认不出是 pixiv 画师主页链接或 ID。
    ArtistUnrecognized,
    /// pixiv 上没有这位画师。
    ArtistNotFound,
    /// 已经订阅了同一个对象。
    AlreadySubscribed,
    /// 向订阅来源请求时没成，原因同检查没完成的原因。
    SubscriptionSource {
        reason: crate::subscription::SourceError,
    },
    /// 订阅记录读写或升级失败（`StoreError`）。
    SubscriptionStore {
        detail: String,
    },
    SubscriptionStoreUpgrade {
        detail: String,
    },
    SubscriptionUnknown,
    /// 要移到的库已经收过这个作品（`StoreError::AlreadyReceived`）。
    SubscriptionWorkTaken,
    /// 已收作品的记录在这之后又变过（`StoreError::MovedElsewhere`）。
    SubscriptionRecordsChanged,

    // 截图与钉图（`CaptureError`、`HistoryError`、`PinError`）。
    EmptySelection,
    CaptureSourceUnavailable {
        reason: UnavailableReason,
    },
    CaptureSourceChanged,
    CaptureSealed,
    CapturePixels {
        detail: String,
    },
    CaptureUnknown,
    CollectFailed {
        cause: Box<ErrorKind>,
    },
    CaptureNotAccepted,
    /// 删除的撤销凭据已过期、已用过或被更新的删除顶替（`HistoryError::UndoExpired`）。
    CaptureUndoExpired,
    /// 换位置做不了：凭据已失效、这张图的归属变了，或不能把它整张安全地移走（#149）。
    CaptureMoveConflict,
    /// 换位置已经决定、还没做完：要等恢复或等图库接回来，按同一次请求再取进度（#149）。
    CaptureMovePending,
    CaptureIo {
        detail: String,
    },
    CaptureSave {
        detail: String,
    },
    CropOutsideImage,

    // 以下是 Tauri 命令层自己的错误。
    /// 本设备还没有登记任何资料库。
    NoLibrary,
    /// 直存截图找不到能写的图库：没有登记，或登记的都不可用（#149）。`NoLibrary` 只说“还没有图库”。
    NoAvailableSaveDestination,
    LibraryNotOpen,
    ReferenceGroupsNotReady,
    /// 导入或保存任务认领的资料库与这次的保存目标不一致。
    SaveTargetMismatch,
    UnknownInterfaceLanguage {
        lang: String,
    },
    /// 保存设置里选的界面语言失败（#358）。
    InterfaceLanguageIo {
        detail: String,
    },
    AutostartFailed {
        cause: Box<ErrorKind>,
    },
    ClearRunLogFailed {
        detail: String,
    },
    RunLogNotOpen,
    DiagnosticsSaveFailed {
        cause: Box<ErrorKind>,
    },
    WebView2PageFailed,
    /// 不是 Windows 时打不开下载页，只能请画师自己去。
    VisitWebView2Page,
    OpenExplorerFailed {
        detail: String,
    },
    /// 不是 Windows 时打不开文件管理器，只能请画师自己去。
    OpenInFileManager {
        path: String,
    },
    NoMonitor,
    UpdateNotPending,
    /// 已经有一次安装在下载，另一处又点了安装。
    UpdateInstalling,
    UpdateCheckFailed,
    UpdateManual,
    UpdateNoPublicKey,
    UpdateNoEndpoint,
    UpdateUnknownStage,
    UpdateSignatureInvalid,
    UpdateInstallFailed,

    // 安全模式在操作途中变了。
    TagMappingSafeModeChanged,
    TagNamesSafeModeChanged,
    NameMigrationSafeModeChanged,

    // 内容已保存，但资料库里的标签定义没有跟着更新。
    DefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    MappingDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    TagEditDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    SourceTagDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    PackageDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    ProcessedDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    SavedDefinitionsNotSaved {
        cause: Box<ErrorKind>,
    },
    /// 导入任务已启动，但收尾发布标签定义的线程没能启动。
    ImportPublicationNotStarted {
        cause: Box<ErrorKind>,
    },

    // 恢复程序设置后没有完全生效的部分。
    AutostartNotSynced {
        cause: Box<ErrorKind>,
    },
    SafeModeScopeIncomplete {
        cause: Box<ErrorKind>,
    },
    LibraryNamesNotRefreshed {
        cause: Box<ErrorKind>,
    },
    LibraryListNotRefreshed {
        cause: Box<ErrorKind>,
    },

    // 备份与恢复的操作。
    NoBackupTarget,
    BackupTargetMissing {
        path: String,
    },
    BackupRunning,
    BackupOrRestoreRunning,

    // 框选截图。
    NoCaptureInProgress,
    CaptureSessionExpired,
    CaptureSourceClosed,
    CaptureSourceMoving,
    CaptureSafeModeChanged,
    CaptureSourceBoundsInvalid,
    CaptureMainWindowRebuilt,
    CaptureSourcesUnconfirmed,

    // 钉图、参考组与剪贴板。
    PinClosed,
    PinLocked,
    PinVeiledNoCopy,
    /// 截图钉图对应的截图已不在截图历史中。
    PinCaptureGone,
    ClipboardNoImage,
    DroppedImageUnsupported,
    ClipboardImageUnrecognized,
    CopiedImageEmpty,
    CopiedImageTooWide,
    CopiedImageTooTall,
    CopiedImageTooLarge,
    CopiedImageNoMemory,
    CopyPrepareFailed {
        detail: String,
    },
    ClipboardNoWindow,
    ClipboardFormatUnavailable,
    ClipboardOpenFailed {
        detail: String,
    },
    ClipboardWriteFailed {
        detail: String,
    },
    ClipboardPartlyWritten {
        detail: String,
    },

    // 标签定义不合要求的地方。
    DuplicateTagMapping,
    ConflictingTagDefinitions,
    TagNamespaceMismatch,
    SnapshotNamespaceMismatch,
    IdentityNamespaceConflict,
    InvalidTagIdentity,
    InvalidDefaultNames,
    InvalidTagAlias,
    InvalidExternalMapping,
    ClipboardImageEmpty,
    VocabularyNoNameColumn,
    SettingsTagReferences,

    // 参考组文件与参考组包不合要求的地方。
    GroupNameMissing,
    GroupMemberDuplicate {
        member: String,
    },
    GroupMemberScale {
        member: String,
    },
    GroupMemberRotation {
        member: String,
    },
    GroupMemberCaptureFile {
        member: String,
    },
    GroupMemberPin {
        member: String,
        cause: Box<ErrorKind>,
    },
    GroupIdentityExists,
    MemberCaptureFileInvalid,
    MemberCaptureMissing,
    GroupFileMismatch,
    NotAGroup,
    WrongFormatVersion,
    CaptureFileInvalid {
        file: String,
    },
    GroupCaptureUnreadable {
        file: String,
        detail: String,
    },
    GroupUnreadable {
        name: String,
        cause: Box<ErrorKind>,
    },
    PackageOriginalMismatch {
        path: String,
    },
    PackageNoDefinitions,
    PackageNoLocalMappings,
    PackageDefinitionNamespace,
    PackageConflictingDefinitions,
    PackageCaptureDuplicate {
        file: String,
    },
    PackageMemberNoImage {
        member: String,
    },
    PackageCaptureMissing {
        file: String,
    },
    PackageCaptureMismatch {
        file: String,
    },
    PackageImageMissing {
        file: String,
    },
    PackageImageMismatch {
        file: String,
    },
    /// 包导入做完 `done` 项后，第 `number` 项失败。
    PackageImportStopped {
        done: usize,
        total: usize,
        number: usize,
        cause: Box<ErrorKind>,
    },
    SharePackageNotAPackage,
    SharePackageNeedsUpdate,
    SharePackageNoSpace {
        needed: u64,
        free: u64,
    },
    SharePackageTooLargeForVolume {
        size: u64,
        limit: u64,
    },
    /// 分享包内容不符合格式；`detail` 是给日志看的定位，界面只说明已损坏。
    SharePackageDamaged {
        detail: String,
    },
    SharePackageOriginalChanged {
        path: String,
    },
    SharePackageImportStopped {
        file: String,
        cause: Box<ErrorKind>,
    },
    SharePackageCancelled,

    // 导入一项没有成功的原因。
    ImportWriteFailed {
        cause: Box<ErrorKind>,
    },
    ImportTargetUnavailable {
        cause: Box<ErrorKind>,
    },
    ImportItemCrashed,
    ImportCancelled,
    ImportBackupFolder,
    ImportEmptyFile,
    ImportUndecodable {
        detail: String,
    },
    StagedFileMismatch,
    OriginalContentMismatch,
    OriginalChangedDuringImport,
    PackageShaMismatch,
    DeletionMemoryUnreadable {
        detail: String,
    },
    EagleMetadataInvalid {
        detail: String,
    },
    EagleRelocationUnconfirmed,
    EagleFoldersInvalid,
    EagleItemPathInvalid,
    EagleItemFieldInvalid {
        field: String,
    },
    EagleItemIdMismatch,
    EagleItemSizeOrTags,
    EagleItemUnknownFolder {
        folder: String,
    },
    EagleItemSizeMismatch,
    EagleOriginalMissing,

    // 自动标签（#359）：本机条件不满足某个模型的原因。`need` 是给画师看的大小，例如 `2.3 GB`。
    TaggingNoGpu,
    TaggingGpuUnreliable,
    TaggingVramShort {
        gpu: String,
        need: String,
    },
    TaggingRamShort {
        need: String,
    },
    TaggingNoModel,
    // 自动标签出错（稍后自动重试）。
    TaggingQueueUnreadable {
        cause: Box<ErrorKind>,
    },
    TaggingOriginalUnreadable {
        cause: Box<ErrorKind>,
    },
    TaggingStartFailed {
        cause: Box<ErrorKind>,
    },
    TaggingWriteFailed {
        cause: Box<ErrorKind>,
    },
    // 打标子进程报来的失败（`TagFailure`）；`detail` 是子进程给出的原因。
    TaggingBadImage {
        detail: String,
    },
    TaggingCrashed {
        detail: String,
    },
    TaggingDeviceLost {
        detail: String,
    },
    // 准备模型：下载、校验、改写为分块注意力，以及从文件导入模型包。`model` 是模型名称。
    ModelDirFailed {
        detail: String,
    },
    ModelUnreadable {
        detail: String,
    },
    ModelChecksumFailed {
        model: String,
    },
    ModelTagsChecksumFailed {
        model: String,
    },
    ModelIncomplete {
        model: String,
    },
    ModelRewriteFailed {
        model: String,
        detail: String,
    },
    ModelRewriteMismatch {
        model: String,
    },
    ModelPackageUnopenable {
        detail: String,
    },
    ModelPackageNotZip {
        detail: String,
    },
    ModelPackageUnreadable {
        detail: String,
    },
    ModelPackageManyModels,
    ModelPackageNoModel,
    ModelPackageNoTags {
        file: String,
    },
    ModelPackageTagsInvalid {
        file: String,
    },
    ModelPackageUnsupported {
        file: String,
    },
    ModelPackageUnpackFailed {
        detail: String,
    },
    ModelPackageDamaged {
        file: String,
    },
    ModelPackageTagsMismatch {
        file: String,
        model: String,
    },
    ModelInstallFailed {
        detail: String,
    },
    ModelImportIncomplete {
        model: String,
    },
    DownloadRefused {
        status: u16,
    },
    /// `detail` 是网络库给的错误种类与说明（英文）。
    DownloadFailed {
        detail: String,
    },
    DownloadStopped,
    DownloadInterrupted {
        detail: String,
    },
    DownloadIncomplete {
        #[ts(type = "number")]
        done: u64,
        #[ts(type = "number")]
        total: u64,
    },

    /// 还原度门槛实验（开发用）不认识的取图方式。
    UnknownFidelitySample {
        what: String,
    },
}
