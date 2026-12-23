//! 资料库的命令层（内联插件 `library`）：只做转发、类型转换和事件推送，领域逻辑在
//! `kinshoko_core::library`。前端以 `plugin:library|<命令>` 调用。
//!
//! - 命令都是 async，阻塞工作经 `verbs` 或 `blocking::command` 调度，不占用主线程；
//! - 本设备可登记多个资料库，同一时间一个活动资料库（#49）。保存命令固定库和目录；来源整理命令带明确来源。浏览命令带界面正在操作的
//!   资料库 id，切换后旧请求得到错误，不会落到新库上；
//! - 界面上没有“当前资料库”（ADR-0008，#112）：整理命令（文件夹、放入、回收站、标签）带资料库身份，
//!   由 [`writable`] 把活动资料库按需切过去（同一个资料库始终只有一个可写句柄，ADR-0008 修订）；
//!   该库或当前持有者有导入在收尾时等它结束再执行，并推送 `organize-waiting` 作为轻提示；
//! - 资料库事件转发为窗口事件 `library-event`，按来源身份转发；导入回执独立保留任务所属库和目录；
//! - 缩略图走自定义协议 `thumb`：`<资料库 id>/<参考图 id>/<像素档位>`，缓存缺失时现场生成；
//! - 安全模式（#60）：开关保存在应用壳设置里，打开资料库与切换时设给活动资料库。这里的命令都是
//!   浏览视角；参考视角的句柄在装配（打开资料库）时取走，只交给参考组与桌面钉图，不经命令给前端。

use crate::command_error::CommandError;
use kinshoko_core::error_projection::ErrorKind;

mod approx;
mod groups;
mod import_preview;
mod name_migration;
mod names;
mod portable;
mod save_destination;
mod selection_commands;
mod settings_backup;
mod share_package;
pub use portable::{
    content_definitions, content_definitions_with_groups,
    export_package as export_reference_package, import_package as import_reference_package,
    publish_definition_dependencies,
};
pub use settings_backup::{has_custom_preferences, settings_package_bytes};
use share_package::*;
mod smart_folders;
mod source_actions;
pub use save_destination::{
    fixed_capture_destination, import_destination, library_for_move, publish_collected,
    remember_capture_destination, under_one_generation, with_destination,
};
mod access;
mod lens;
use lens::Hold;
mod workspace;
pub use access::*;
mod import_commands;
use import_commands::*;
mod organize_commands;
use organize_commands::*;
mod maintenance;
use maintenance::*;
mod registry_commands;
use registry_commands::*;
mod search_commands;
use search_commands::*;
mod tag_commands;
use tag_commands::*;
mod thumbnails;
pub use thumbnails::*;
mod forward;
mod verbs;
use forward::forward_events;
pub(crate) use verbs::commit_image;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use kinshoko_core::approx::{ApproxRelation, BuiltinApproxTable};
use kinshoko_core::diagnostics::{LibraryNo, LogEvent};
use kinshoko_core::library::{
    EagleDiscoveryOptions, EagleLibraryCandidate, EagleTagMapping, ExternalVocabulary, ImageDetail,
    ImageEdit, ImportOptions, ImportSource, LibraryEvent, LibraryInfo, MappedExternal,
    PermanentDeletePreview, RecoveryReport, ReferenceLens, SafeMode, SafeModeScope, Sidebar,
    TagAlias, TagEdit, TagGroupView, TagNamespace, TagTranslations, Vocabulary,
    discover_eagle_libraries as discover_eagle,
};
use kinshoko_core::library_batch::{
    LibraryBatchFailure, LibraryDeletePreview, LibraryDeleteToken, LibraryTarget, each_library,
    group_by_library,
};
use kinshoko_core::reference_groups::{DetachedLenses, References};
use kinshoko_core::safe_mode::{LensStale, SafeModeState};
use kinshoko_core::search::{
    Candidate, CatalogSearch, ConditionTree, RatingCandidate, SearchInput,
};
use kinshoko_core::tag_catalog::{
    CatalogCorrection, CatalogError, CatalogImageTags, TagCatalog, TagCatalogWorkspace,
};
use kinshoko_core::{
    AppSettings, DeviceLibraries, DeviceLibraryError, DeviceRegistry, Library, LibraryRegistration,
    SettingsError, WriterAccess, wait_for_writer,
};
use tauri::http::{Response, StatusCode, header};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::DialogExt;

use crate::app_notice::{AppNotice, publish};
use crate::blocking;
use crate::shell::ShellState;
use crate::sync::lock;
use std::panic::Location;

use kinshoko_core::WorkspaceSession;
use kinshoko_core::session::{LibrariesGuard, WorkspaceLensError};

/// 连续的列表、图片与词表变化合并推送的窗口（#142）。
const EVENT_COALESCE: std::time::Duration = std::time::Duration::from_millis(500);
/// 等导入收尾时每次最多等这么久，然后重新检查（收尾结束会立即唤醒）。
const ORGANIZE_RECHECK: std::time::Duration = std::time::Duration::from_millis(500);
/// 等导入收尾的总上限：收尾一直不结束时，整理报错给界面，不让请求永远挂着。
const ORGANIZE_LIMIT: std::time::Duration = std::time::Duration::from_secs(120);

/// 资料库插件的状态。锁、安全模式与取锁顺序都在 [`WorkspaceSession`] 里；这里只放命令壳
/// 自己的事：事件转发、参考视角、翻译表与迁入向导的缓存。
struct LibraryState {
    session: WorkspaceSession,
    moving: LibraryMoves,
    /// 已在转发事件的活动资料库句柄；同一句柄只装配一次。
    forwarded: Mutex<Option<Weak<Library>>>,
    forwarded_handles: Mutex<Vec<Weak<Library>>>,
    workspace_wake: workspace::MonitorWake,
    /// 活动资料库参考视角的句柄，装配时取走（每个打开的资料库一次）。只交给参考组（#66）
    /// 与桌面钉图（#65），不经任何命令交给前端。
    reference: Mutex<Option<ReferenceLens>>,
    /// 未激活资料库的只读参考视角（参考组跨库引用，#66）。切换、登记变化时清掉，释放数据库文件。
    detached: DetachedLenses,
    /// 随软件分发的翻译表（见 [`bundled_translations`]）：资料库首次进库的外部名称取它的
    /// 各语言名称，迁入向导也按它匹配 Eagle 标签。
    translations: Arc<TagTranslations>,
    /// 迁入向导的外部词表及它读自哪份模型词表；模型变了才重读。
    external_vocabulary: Mutex<Option<(Option<PathBuf>, ExternalVocabulary)>>,
    /// Tracks whether an already-open live writer handle can be reused by auto-tagging
    /// without re-running `DeviceLibraries::library_folder` SQLite inspection.
    tagging_writers: TaggingWriterValidation,
}

#[derive(Default)]
struct TaggingWriterValidation {
    registry_gen: AtomicU64,
    checked_gen: Mutex<HashMap<String, u64>>,
    dirty: Mutex<HashSet<String>>,
    #[cfg(test)]
    inspect_calls: std::sync::atomic::AtomicUsize,
}

impl TaggingWriterValidation {
    fn current_gen(&self) -> u64 {
        self.registry_gen.load(Ordering::Acquire)
    }

    fn needs_inspect(&self, library_id: &str, generation: u64) -> bool {
        if lock(&self.dirty).contains(library_id) {
            return true;
        }
        generation != 0 && lock(&self.checked_gen).get(library_id).copied() != Some(generation)
    }

    fn mark_verified(&self, library_id: &str, generation: u64) {
        lock(&self.dirty).remove(library_id);
        lock(&self.checked_gen).insert(library_id.to_owned(), generation);
    }

    fn on_registry_changed(&self) {
        self.registry_gen.fetch_add(1, Ordering::AcqRel);
    }

    fn on_writer_error(&self, library_id: &str) {
        lock(&self.dirty).insert(library_id.to_owned());
    }
}

impl LibraryState {
    fn new(device_dir: PathBuf, safe_mode: SafeMode) -> LibraryState {
        let translations = bundled_translations();
        let search = CatalogSearch::new(
            device_dir.clone(),
            translations.clone(),
            BuiltinApproxTable::bundled(),
        );
        LibraryState {
            session: WorkspaceSession::new(device_dir, safe_mode, search),
            moving: LibraryMoves::default(),
            forwarded: Mutex::new(None),
            forwarded_handles: Mutex::new(Vec::new()),
            workspace_wake: workspace::MonitorWake::default(),
            reference: Mutex::new(None),
            detached: DetachedLenses::default(),
            translations: Arc::new(translations),
            external_vocabulary: Mutex::new(None),
            tagging_writers: TaggingWriterValidation::default(),
        }
    }

    /// 本设备安全模式的权威状态（#272），只读：改动经可见性许可（[`lens::commit_safe_mode`]）。
    fn safe_mode(&self) -> &SafeModeState {
        self.session.safe_mode()
    }

    /// 统一标签目录与其上的查找（#76、#272）：词表或图片变化、安全模式切换、切换资料库时
    /// 清掉查找缓存，下次查找时重建。
    fn search(&self) -> &Arc<CatalogSearch> {
        self.session.search()
    }

    fn device_dir(&self) -> &Path {
        self.session.device_dir()
    }

    /// Configure shared writer policy before application actions: initial names, the
    /// same final visibility gate used by package/copy rating publication, and the saved
    /// safe mode switch (#932). Every writable handle is assembled here; call it under the
    /// transition lock.
    fn configure_library(&self, library: &Library) {
        library.use_translations_for_new_tags((*self.translations).clone());
        self.session.configure_library(library);
    }

    /// 放掉只读打开的资料库（参考视角与缩略图放行的句柄）：切换、登记变化、设置整份替换时。
    fn release_readers(&self) {
        self.detached.clear();
        self.session.release_readers();
    }

    /// 活动资料库，不核对身份。只给不经界面请求的入口用（缩略图协议、安全模式开关）。
    #[track_caller]
    fn active(&self) -> Result<Arc<Library>, CommandError> {
        lock_libraries(self)
            .as_ref()
            .and_then(DeviceLibraries::current)
            .ok_or_else(|| CommandError::new(ErrorKind::LibraryNotOpen, "还没有打开资料库"))
    }
}

#[cfg(test)]
pub(crate) fn manage_library_state_for_test<R: Runtime>(app: &AppHandle<R>, device_dir: PathBuf) {
    app.manage(LibraryState::new(device_dir, SafeMode::from(false)));
}

#[cfg(test)]
pub(crate) fn create_library_for_test<R: Runtime>(
    app: &AppHandle<R>,
    root: &Path,
    name: &str,
) -> String {
    app.state::<LibraryState>()
        .session
        .with_libraries(|device| device.create(root, name))
        .expect("create a test library")
        .info()
        .id
        .clone()
}

/// 取资源期间安全模式变了：通用的视角失效（`lensChanged`）。
fn lens_changed(stale: LensStale) -> CommandError {
    WorkspaceLensError::from(stale).into()
}

/// 检查标签对应期间安全模式变了。
fn mapping_safe_mode_changed() -> CommandError {
    CommandError::new(
        ErrorKind::TagMappingSafeModeChanged,
        "安全模式已变化，请重新检查标签对应",
    )
}

pub(crate) fn groups_not_ready() -> CommandError {
    CommandError::new(ErrorKind::ReferenceGroupsNotReady, "参考组还没有准备好")
}

#[track_caller]
fn with_libraries<T>(
    state: &LibraryState,
    action: impl FnOnce(&mut DeviceLibraries) -> Result<T, DeviceLibraryError>,
) -> Result<T, CommandError> {
    state
        .session
        .with_libraries_at(Location::caller(), action)
        .map_err(CommandError::from)
}

/// 登记表的锁，等锁、持锁久了记进运行日志（#337）。
#[track_caller]
fn lock_libraries(state: &LibraryState) -> LibrariesGuard<'_> {
    state.session.lock_libraries_at(Location::caller())
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("library")
        .invoke_handler(command_registry!(library, command_handler))
        .setup(|app, _api| {
            let dirs = crate::data_dirs::app_data(app);
            let device_dir = dirs.device().to_path_buf();
            kinshoko_core::application_settings_backup::ApplicationSettingsBackup::recover(
                &device_dir,
                dirs.settings(),
            )
            .map_err(std::io::Error::other)?;
            let saved = AppSettings::open(dirs.settings()).ok();
            // 读不到设置时按 SafeModeState 的默认值：开启，默认范围。
            let safe_mode = saved.as_ref().map_or_else(
                || SafeModeState::default().current(),
                |s| SafeMode::new(s.safe_mode(), s.safe_mode_scope()),
            );
            let state = LibraryState::new(device_dir, safe_mode);
            state.detached.set_safe_mode_scope(safe_mode.scope);
            app.manage(state);
            app.manage(BootSettings(Mutex::new(saved)));
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().trim_start_matches('/').to_owned();
            let origin = request
                .headers()
                .get(header::ORIGIN)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            #[expect(
                clippy::disallowed_methods,
                reason = "protocol callback, not a command"
            )]
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(thumbnail_response(&app, &path, origin.as_deref()));
            });
        })
        .build()
}

/// 启动时读好的应用壳设置：资料库插件装配时读一次，应用壳（`shell::start`）接着用，不再读第二遍。
struct BootSettings(Mutex<Option<AppSettings>>);

/// 启动时的应用壳设置：取走资料库插件装配时读好的那份（只给一次）；没有时从磁盘读。
pub(crate) fn boot_settings<R: Runtime>(app: &AppHandle<R>) -> Result<AppSettings, SettingsError> {
    let boot = app.try_state::<BootSettings>();
    take_or_open(boot.as_deref(), crate::data_dirs::app_data(app).settings())
}

fn take_or_open(boot: Option<&BootSettings>, dir: &Path) -> Result<AppSettings, SettingsError> {
    match boot.and_then(|boot| lock(&boot.0).take()) {
        Some(settings) => Ok(settings),
        None => AppSettings::open(dir),
    }
}

/// 设置里的安全模式（[`SafeModeState`]）；资料库插件还没装配时按其默认值。
/// 开始自动标签与工作区监视。在资料库状态登记好（发布闸门取自它）、运行日志打开之后调用一次：
/// 打标子进程的显存额度与标准错误要记进运行日志，打标一开始就要用到它。
pub fn start_background<R: Runtime>(
    app: &AppHandle<R>,
) -> Option<kinshoko_core::tagging::TaggingInput> {
    let dirs = crate::data_dirs::app_data(app);
    // 硬件档保存在应用壳设置里，取应用壳已读好的那份；之后由设置命令同步。
    let held = app
        .try_state::<ShellState>()
        .and_then(|shell| shell.0.lock().ok().map(|s| s.settings.tagging_device()));
    let preferred = held.unwrap_or_else(|| {
        AppSettings::open(dirs.settings())
            .ok()
            .and_then(|s| s.tagging_device())
    });
    let input = crate::tagging::setup(app, dirs.models().to_path_buf(), preferred);
    workspace::monitor(app.clone());
    input
}

pub(crate) use names::refresh_search_on_notice;
pub(crate) use workspace::wake_on_notice;

fn saved_mode<R: Runtime>(app: &AppHandle<R>) -> SafeMode {
    app.try_state::<LibraryState>().map_or_else(
        || SafeModeState::default().current(),
        |state| state.safe_mode().current(),
    )
}

/// 这张图此刻能不能显示（已登记、没被安全模式隐藏），与 `thumb` 协议同一套放行。
pub(crate) fn image_shown<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
    image_id: &str,
) -> bool {
    app.state::<LibraryState>()
        .session
        .authorize_image(library_id, image_id)
        .is_ok()
}

/// 设置里的安全模式开关，只给不带界面视角的入口用：只读打开（`access::readable`）、
/// 参考视角（`access::with_references`）与订阅的托盘数量。可写句柄的开关经
/// `LibraryState::configure_library` 装配；`src-tauri/clippy.toml` 守着调用处（#932）。
pub(crate) fn saved_safe_mode<R: Runtime>(app: &AppHandle<R>) -> bool {
    saved_mode(app).on
}

/// 界面传来的视角 `view_on` 与设置取并集后的安全模式（[`SafeModeState::effective`]）。
/// 调用方不自己取“或”（#932）；还没有资料库状态时按开着算。
pub(crate) fn effective_safe_mode<R: Runtime>(app: &AppHandle<R>, view_on: bool) -> SafeMode {
    app.try_state::<LibraryState>().map_or_else(
        || SafeModeState::default().effective(view_on),
        |state| state.safe_mode().effective(view_on),
    )
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod boot_settings_tests {
    use super::*;

    #[test]
    fn boot_settings_are_handed_over_once_then_read_from_disk() {
        let dir = tempfile::tempdir().unwrap();
        let mut saved = AppSettings::open(dir.path()).unwrap();
        saved.set_safe_mode(false).unwrap();
        let boot = BootSettings(Mutex::new(Some(AppSettings::open(dir.path()).unwrap())));
        // 读好以后磁盘上的设置又变了：第一次拿到的是读好的那份，没有重读。
        saved.set_safe_mode(true).unwrap();
        assert!(!take_or_open(Some(&boot), dir.path()).unwrap().safe_mode());
        // 已经取走：之后从磁盘读。
        assert!(take_or_open(Some(&boot), dir.path()).unwrap().safe_mode());
        // 没装配（或当时没读到）：也从磁盘读。
        assert!(take_or_open(None, dir.path()).unwrap().safe_mode());
        let empty = BootSettings(Mutex::new(None));
        assert!(take_or_open(Some(&empty), dir.path()).unwrap().safe_mode());
    }
}
