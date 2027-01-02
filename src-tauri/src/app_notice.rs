//! In-process notifications. Only the window adapter translates them to Tauri events.

use kinshoko_core::backup::BackupStatus;
use kinshoko_core::library::{LibraryEvent, LibraryInfo, SafeMode};
use kinshoko_core::subscription::SubscriptionStatus;
use kinshoko_core::subscription::pixiv::directory::DirectoryChange;
use kinshoko_core::tagging::TaggingSnapshot;
use kinshoko_core::workspace::WorkspaceStatus;
use kinshoko_core::{OrganizeWaiting, UpdateProgress};
use tauri::{AppHandle, Manager, Runtime};

pub(crate) enum AppNotice {
    Library(LibraryEvent),
    WritableLibraryChanged(LibraryInfo),
    OrganizeWaiting(OrganizeWaiting),
    RegistryChanged,
    LibraryWriteCommitted,
    TagGroupsChanged,
    PersonalApproxChanged,
    CatalogLabelsChanged(Option<VocabularyRevision>),
    MainWindowActivated,
    GuideActivityChanged,
    GuideProgressChanged,
    WorkspaceChanged(WorkspaceStatus),
    SafeModeCommitted(SafeMode),
    ApplicationSettingsRestored(SafeMode),
    ReferenceGroupsChanged,
    DeskChanged,
    DeskGroupStarted {
        group_id: String,
        previous_id: String,
    },
    /// 截图历史或它的收藏事实变了：失效通知，不带列表（列表按资料库事实重读）。
    CaptureHistoryChanged,
    /// 截图收藏或换位置同次提交了图库写入与截图历史变化：唤醒工作区并只广播一次 `capture-history` 失效与旧空载事件。
    CaptureCollectionCommitted,
    OpenInKinshokoRequested,
    /// 双击的 Kinshoko 文件排进了队列，主窗口去取（#1143）。
    OpenFilesRequested,
    CaptureCollectionRequested,
    InterfaceLanguageChanged(String),
    BackupStatus(Box<BackupStatus>),
    SubscriptionStatus(SubscriptionStatus),
    ArtistDirectoryChanged(DirectoryChange),
    TaggingStatus(TaggingSnapshot),
    UpdateChannelChanged,
    /// 在后台注册快捷键后，哪些键没注册上与之前不同（ADR 0027）。
    ShortcutProblemsChanged,
    UpdateProgress(UpdateProgress),
    /// 后台补色有进展或停下了：失效通知，不带张数（张数按读取时的安全模式给）。
    PaletteFillChanged,
}

pub(crate) struct VocabularyRevision {
    pub(crate) library_id: String,
    pub(crate) revision: i64,
}

type Subscriber<R> = fn(&AppHandle<R>, &AppNotice);

pub(crate) struct AppNotices<R: Runtime>(Vec<Subscriber<R>>);

impl<R: Runtime> AppNotices<R> {
    pub(crate) fn new(subscribers: Vec<Subscriber<R>>) -> Self {
        Self(subscribers)
    }
}

/// Deliver in registration order. Publishers keep responsibility for commit and lock
/// boundaries. Subscribers that need to read from disk or wait on the publisher's
/// locks must dispatch that work off-thread. A subscriber may publish another notice.
pub(crate) fn publish<R: Runtime>(app: &AppHandle<R>, notice: AppNotice) {
    for subscriber in &app.state::<AppNotices<R>>().0 {
        subscriber(app, &notice);
    }
}
