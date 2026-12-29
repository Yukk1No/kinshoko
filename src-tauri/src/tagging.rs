//! 自动标签的命令层：全设备一个 `kinshoko_core::tagging::Tagging`，覆盖本设备登记的所有资料库
//! （ADR-0008 修订，#414）；打标子进程是本 exe 的 `tagger` 子命令（ADR-0004）。状态变化推送为窗口事件
//! `tagging-status`，是所有资料库的合计。
//!
//! 硬件档、模型目录与暂停属于本设备，不按资料库区分。画师整理某个库时只把它设为优先（[`prefer`]），
//! 不挂上、拆下打标；订阅等后台写入不必通知，调度器空闲时自己去各库找未打标的图。
//! 开始、结束、暂停、出错与子进程的显存额度、标准错误记进运行日志（#219）。

use crate::app_notice::{AppNotice, publish};
use crate::blocking::command;
use crate::command_error::CommandError;
use crate::ui_text::{Text, text};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use kinshoko_core::diagnostics::{LogEvent, PauseReason};
use kinshoko_core::library::LibraryEvent;
use kinshoko_core::tagging::{
    Device, ForegroundCheck, HUGGING_FACE, ModelChoice, ModelStore, ProcessTagger, Tagging,
    TaggingConfig, TaggingInput, TaggingLibraries, TaggingLog, TaggingSnapshot,
    UserNotificationState, catalog, yields_to_foreground,
};
use kinshoko_core::{AppSettings, Library};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::DialogExt as _;

use crate::shell::ShellState;
use crate::sync::lock;

pub struct TaggingState {
    models: ModelStore,
    /// 拿不到本 exe 的路径、无法启动打标子进程时为空。
    tagging: Option<Arc<Tagging>>,
}

// Only registered when start_background had to read the device without a usable shell.
struct StartupDevice(Option<Device>);

fn selected_device<R: Runtime>(app: &AppHandle<R>) -> Option<Device> {
    if let Some(startup) = app.try_state::<StartupDevice>() {
        return startup.0;
    }
    // A later poison still permits reading this committed field, including after an import.
    let shell = app.state::<ShellState>();
    lock(&shell.0).settings.tagging_device()
}

impl TaggingState {
    fn register<R: Runtime>(self, app: &AppHandle<R>, preferred: Option<Device>) {
        let shell = app.try_state::<ShellState>();
        if shell.is_none_or(|s| s.0.is_poisoned()) {
            app.manage(StartupDevice(preferred));
        }
        app.manage(self);
    }

    fn choice(&self, selected: Option<Device>) -> ModelChoice {
        self.models.choice(&catalog(), selected)
    }

    /// Keep the shell lock through the handoff so a later save cannot overtake it.
    fn select_device(
        &self,
        settings: &mut AppSettings,
        device: Option<Device>,
    ) -> Result<(), CommandError> {
        settings.set_tagging_device(device)?;
        if let Some(tagging) = &self.tagging {
            tagging.set_device(device);
        }
        Ok(())
    }

    fn tagging(&self) -> Result<&Tagging, CommandError> {
        self.tagging
            .as_deref()
            .ok_or_else(|| CommandError::system("auto-tagging is not running"))
    }
}

/// 打标的资料库来源：本设备的登记与可写句柄（`DeviceLibraries`，经资料库模块的入口）。
struct DeviceTaggingLibraries<R: Runtime> {
    app: AppHandle<R>,
    /// 已经设好译名表与闸门的句柄；新打开的句柄第一次交给打标时设一次。
    configured: Mutex<Vec<Weak<Library>>>,
}

impl<R: Runtime> TaggingLibraries for DeviceTaggingLibraries<R> {
    type Error = crate::command_error::CommandError;

    fn library_ids(&self) -> Result<Vec<String>, Self::Error> {
        crate::library::registered_library_ids(&self.app)
    }

    fn writer(&self, library_id: &str) -> Result<Arc<Library>, Self::Error> {
        crate::library::tagging_writer(&self.app, library_id, |library| {
            let mut configured = lock(&self.configured);
            configured.retain(|handle| handle.strong_count() > 0);
            let weak = Arc::downgrade(library);
            if configured.iter().any(|handle| Weak::ptr_eq(handle, &weak)) {
                return false;
            }
            configured.push(weak);
            true
        })
    }
}

/// 本机已就绪模型的词表 `selected_tags.csv`：优先画师选的硬件档，没有就绪时取任一已就绪的。
/// 迁入向导（#59）用它作外部词表；没有模型时返回 `None`。会读文件，不要在主线程上调用。
pub fn vocabulary_csv<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let state = app.state::<TaggingState>();
    let preferred = selected_device(app);
    let models = catalog();
    models
        .iter()
        .filter(|m| preferred == Some(m.device))
        .chain(models.iter())
        .find_map(|m| state.models.ready(m))
        .map(|m| m.tags_csv)
}

/// 应用启动时开始自动标签并推送状态变化。`preferred` 是设置里保存的硬件档。资料库状态
/// （`LibraryState`）要先登记好：发布闸门取自它。
pub fn setup<R: Runtime>(
    app: &AppHandle<R>,
    models_dir: PathBuf,
    preferred: Option<Device>,
) -> Option<TaggingInput> {
    let (tagging, input) = start(app, &models_dir, preferred)
        .map(|(t, i)| (Arc::new(t), i))
        .unzip();
    TaggingState {
        models: ModelStore::new(models_dir, HUGGING_FACE),
        tagging: tagging.clone(),
    }
    .register(app, preferred);
    let tagging = tagging?;
    let app = app.clone();
    std::thread::Builder::new()
        .name("kinshoko-tagging-status".into())
        .spawn(move || {
            let mut log = TaggingLog::new(None);
            let mut last = None;
            loop {
                let status = tagging.snapshot();
                let library = tagging.tagging_library();
                log.set_library(library.and_then(|id| crate::library::library_no(&app, &id)));
                if let Some(event) = log.observe(&status.status, Instant::now()) {
                    crate::run_log::record(event);
                }
                if let Some(notice) = changed(&mut last, status) {
                    publish(&app, notice);
                }
                std::thread::sleep(Duration::from_millis(300));
            }
        })
        .expect("无法启动打标状态线程");
    input
}

pub(crate) fn with_tagging<R: Runtime>(app: &AppHandle<R>, action: impl FnOnce(&Tagging)) {
    if let Some(state) = app.try_state::<TaggingState>()
        && let Some(tagging) = &state.tagging
    {
        action(tagging);
    }
}

fn changed(last: &mut Option<TaggingSnapshot>, snapshot: TaggingSnapshot) -> Option<AppNotice> {
    if last.as_ref() == Some(&snapshot) {
        return None;
    }
    *last = Some(snapshot.clone());
    Some(AppNotice::TaggingStatus(snapshot))
}

pub(crate) fn begin_input<R: Runtime>(app: &AppHandle<R>) -> Option<TaggingInput> {
    Some(
        app.try_state::<TaggingState>()?
            .tagging
            .as_ref()?
            .begin_input(),
    )
}

pub(crate) fn on_notice<R: Runtime>(app: &AppHandle<R>, notice: &AppNotice) {
    if matches!(notice, AppNotice::Library(LibraryEvent::ListStale { .. })) {
        wake(app);
    }
}

fn start<R: Runtime>(
    app: &AppHandle<R>,
    models_dir: &Path,
    preferred: Option<Device>,
) -> Option<(Tagging, TaggingInput)> {
    let exe = std::env::current_exe().ok()?;
    let mut tagger = ProcessTagger::new(exe, vec![kinshoko_tagger::SUBCOMMAND.into()]);
    if let Some(log) = crate::run_log::log() {
        tagger = tagger.log_to(log.clone());
    }
    let mut config = TaggingConfig::with_catalog(models_dir.to_path_buf());
    config.preferred = preferred;
    config.publication_gate = Some(crate::library::visibility_publication_gate(app));
    config.foreground = Some(ForegroundCheck::new(|| {
        yields_to_foreground(user_notification_state(), foreground_is_ours())
    }));
    let libraries = DeviceTaggingLibraries {
        app: app.clone(),
        configured: Mutex::default(),
    };
    Some(Tagging::start_process_with_input(
        Arc::new(libraries),
        tagger,
        config,
    ))
}

/// 画师在整理这个库（切换了可写句柄）：下一批先打它。
pub fn prefer<R: Runtime>(app: &AppHandle<R>, library_id: &str) {
    if let Some(tagging) = app.state::<TaggingState>().tagging.as_deref() {
        tagging.prefer(library_id);
    }
}

/// 这个库取消了登记：正在打它时中止那一批，等打标放下它的句柄。调用方不能持有发布闸门。
pub fn release<R: Runtime>(app: &AppHandle<R>, library_id: &str) {
    if let Some(state) = app.try_state::<TaggingState>()
        && let Some(tagging) = state.tagging.as_deref()
    {
        tagging.release(library_id);
    }
}

/// 系统报告的通知状态（全屏程序、演示模式、忙碌等，#212；报告不了 Windows 设置里的“请勿打扰”开关）；读不到时为 `None`。
#[cfg(windows)]
#[allow(unsafe_code)]
pub(crate) fn user_notification_state() -> Option<UserNotificationState> {
    let mut state = 0;
    // SAFETY：只写入本函数持有的 `state`。
    let hr = unsafe { windows_sys::Win32::UI::Shell::SHQueryUserNotificationState(&mut state) };
    (hr >= 0)
        .then_some(state)
        .and_then(UserNotificationState::from_raw)
}

#[cfg(not(windows))]
fn user_notification_state() -> Option<UserNotificationState> {
    None
}

/// 前台窗口属于本进程（截图框选、钉图菜单等窗口打开时系统也报忙碌，不能因此让出）。
#[cfg(windows)]
fn foreground_is_ours() -> bool {
    crate::desktop::win32::foreground_window().is_some_and(|(_, pid)| pid == std::process::id())
}

#[cfg(not(windows))]
fn foreground_is_ours() -> bool {
    false
}

/// 有新图进库时立即检查。不调用也会被下一轮拉取覆盖，只是晚一点开始。
pub fn wake<R: Runtime>(app: &AppHandle<R>) {
    if let Some(tagging) = app.state::<TaggingState>().tagging.as_deref() {
        tagging.wake();
    }
}

/// 自动标签的当前状态，所有资料库合计。
#[tauri::command]
pub async fn tagging_status(
    state: State<'_, TaggingState>,
) -> Result<TaggingSnapshot, CommandError> {
    Ok(state.tagging()?.snapshot())
}

/// 画师确认后下载模型（可续传）。
#[tauri::command]
pub async fn tagging_download(state: State<'_, TaggingState>) -> Result<(), CommandError> {
    state.tagging()?.download();
    Ok(())
}

/// 取消下载模型（#213）：回到需要下载，已下的部分保留以便下次续传。
#[tauri::command]
pub async fn tagging_cancel_download(state: State<'_, TaggingState>) -> Result<(), CommandError> {
    state.tagging()?.cancel_download();
    Ok(())
}

/// 暂停打标：立即结束打标子进程，归还显存。暂停属于本设备，整理别的库时仍暂停。
#[tauri::command]
pub async fn tagging_pause(state: State<'_, TaggingState>) -> Result<(), CommandError> {
    state.tagging()?.pause();
    crate::run_log::record(LogEvent::TaggingPaused {
        reason: PauseReason::Artist,
    });
    Ok(())
}

/// 重试打不上标的图（#475）：当前模型在各库打不上标的图各再打一次。
#[tauri::command]
pub async fn tagging_retry_failed(state: State<'_, TaggingState>) -> Result<(), CommandError> {
    state.tagging()?.retry_failed();
    Ok(())
}

#[tauri::command]
pub async fn tagging_resume(state: State<'_, TaggingState>) -> Result<(), CommandError> {
    state.tagging()?.resume();
    crate::run_log::record(LogEvent::TaggingResumed);
    Ok(())
}

/// 设置中的模型一节：打标模型名称、各硬件档的显存或内存需求、大小、是否已下载，以及画师选的档。
#[tauri::command]
pub async fn tagging_models<R: Runtime>(app: AppHandle<R>) -> Result<ModelChoice, CommandError> {
    command(move || {
        let state = app.state::<TaggingState>();
        Ok(state.choice(selected_device(&app)))
    })
    .await
}

/// 换用画师选的硬件档（`null` 为自动）：先保存到设置，再交给正在运行的打标。
#[tauri::command]
pub async fn tagging_set_device(
    app: AppHandle,
    device: Option<Device>,
) -> Result<ModelChoice, CommandError> {
    command(move || {
        let state = app.state::<TaggingState>();
        let selected = {
            let shell = app.state::<ShellState>();
            let mut shell = shell.0.lock().map_err(CommandError::system)?;
            state.select_device(&mut shell.settings, device)?;
            shell.settings.tagging_device()
        };
        Ok(state.choice(selected))
    })
    .await
}

/// 选择要导入的模型包（zip）；取消时为 `null`。
#[tauri::command]
pub async fn tagging_pick_package(app: AppHandle) -> Result<Option<PathBuf>, CommandError> {
    command(move || {
        Ok(app
            .dialog()
            .file()
            .add_filter(text(Text::FilterModelPackage), &["zip"])
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

/// 从文件导入模型包并校验（没有网络时）。成功后打标随即用上，不再询问下载。
#[tauri::command]
pub async fn tagging_import_package<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
) -> Result<ModelChoice, CommandError> {
    command(move || {
        let state = app.state::<TaggingState>();
        state.models.import_package(&path, &catalog())?;
        wake(&app);
        Ok(state.choice(selected_device(&app)))
    })
    .await
}

#[cfg(test)]
pub(crate) fn startup_fixture(root: &Path) -> (Tagging, TaggingInput) {
    use kinshoko_core::tagging::{InMemoryTagger, TaggingStatus};
    let library = Arc::new(Library::create(&root.join("library"), "test").unwrap());
    let path = root.join("one.png");
    image::RgbaImage::new(4, 4).save(&path).unwrap();
    library
        .import(kinshoko_core::library::ImportSource { paths: vec![path] })
        .wait();
    let mut spec = catalog().remove(0);
    spec.device = Device::Cpu;
    spec.ram_need = 0;
    spec.chunking = None;
    spec.size = 0;
    spec.tags_sha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".into();
    let model = root.join(&spec.key);
    std::fs::create_dir_all(&model).unwrap();
    std::fs::write(model.join("model.onnx"), []).unwrap();
    std::fs::write(model.join("model.onnx.verified"), &spec.sha256).unwrap();
    std::fs::write(model.join("selected_tags.csv"), []).unwrap();
    let mut config = TaggingConfig::new(root.into(), vec![spec]);
    config.poll_interval = Duration::from_millis(10);
    config.quiet_period = Duration::from_millis(20);
    let (t, input) = Tagging::start_with_input(
        Arc::new(vec![library]),
        Arc::new(InMemoryTagger::new()),
        config,
    );
    let deadline = Instant::now() + Duration::from_secs(5);
    while !matches!(t.status(), TaggingStatus::Idle { tagged: 1, .. }) {
        assert!(Instant::now() < deadline, "{:?}", t.status());
        std::thread::sleep(Duration::from_millis(5));
    }
    (t, input)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn model_app(root: &Path, selected: Option<Device>) -> tauri::App<tauri::test::MockRuntime> {
        use tauri::test::{mock_builder, mock_context, noop_assets};

        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        TaggingState {
            models: ModelStore::new(root.join("models"), HUGGING_FACE),
            tagging: None,
        }
        .register(app.handle(), selected);
        app
    }

    fn gated_worker(root: &Path) -> (TaggingState, impl Fn() -> std::sync::mpsc::Sender<()>) {
        use kinshoko_core::tagging::InMemoryTagger;
        use std::sync::mpsc;

        let mut cpu = catalog().remove(0);
        cpu.device = Device::Cpu;
        cpu.ram_need = 0;
        let mut config = TaggingConfig::new(root.into(), vec![cpu]);
        // Hold each pass before device selection. No model is installed or downloaded.
        let (ready, passes) = mpsc::channel();
        config.foreground = Some(ForegroundCheck::new(move || {
            let (resume, wait) = mpsc::channel();
            ready.send(resume).is_err() || wait.recv().is_err()
        }));
        let tagger = Arc::new(InMemoryTagger::new());
        let libraries = Arc::new(Vec::<Arc<Library>>::new());
        let worker = Tagging::start(libraries, tagger, config);
        let state = TaggingState {
            models: ModelStore::new(root.into(), HUGGING_FACE),
            tagging: Some(Arc::new(worker)),
        };
        let next = move || passes.recv_timeout(Duration::from_secs(10)).unwrap();
        (state, next)
    }

    #[test]
    fn retry_after_settings_move_keeps_model_choice_in_step_with_the_worker() {
        use kinshoko_core::application_settings_backup::{
            ApplicationSettingsBackup, SettingsBackupError,
        };
        use kinshoko_core::tag_catalog::TagCatalog;
        use kinshoko_core::tagging::TaggingStatus;

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut settings = AppSettings::open(root).unwrap();
        let mut catalog = TagCatalog::open(root).unwrap();
        let (state, next) = gated_worker(root);
        let first = next();
        let gpu = Some(Device::DirectMl);
        state.select_device(&mut settings, gpu).unwrap();
        let previous = ApplicationSettingsBackup::export_bytes(&settings, &catalog).unwrap();
        std::fs::write(root.join("application-settings-restore.json"), &previous).unwrap();
        first.send(()).unwrap();
        let second = next();
        let worker = state.tagging().unwrap();
        assert!(matches!(worker.status(), TaggingStatus::NoDevice { .. }));

        let cpu = Some(Device::Cpu);
        state.select_device(&mut settings, cpu).unwrap();
        std::fs::rename(root.join("settings.json"), root.join("moved.json")).unwrap();
        let result = ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &previous,
            "stale",
        );
        assert!(matches!(result, Err(SettingsBackupError::Changed)));
        second.send(()).unwrap();
        let _third = next();
        assert!(matches!(
            worker.status(),
            TaggingStatus::NeedsDownload { .. }
        ));
        assert_eq!(state.choice(settings.tagging_device()).selected, cpu);
        assert_eq!(AppSettings::open(root).unwrap().tagging_device(), cpu);
    }

    #[test]
    fn only_a_saved_choice_reaches_the_scheduler() {
        use kinshoko_core::tagging::TaggingStatus;

        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::open(dir.path()).unwrap();
        let (state, next) = gated_worker(dir.path());
        let worker = state.tagging().unwrap();
        let first = next();
        let blocked = dir.path().join("settings.json");
        std::fs::create_dir(&blocked).unwrap();
        let gpu = Some(Device::DirectMl);
        let error = state.select_device(&mut settings, gpu).unwrap_err();
        assert_eq!(serde_json::to_value(error).unwrap()["code"], "settingsIo");
        assert_eq!(settings.tagging_device(), None);
        assert_eq!(state.choice(settings.tagging_device()).selected, None);
        worker.wake();
        first.send(()).unwrap();
        let second = next();
        assert!(matches!(
            worker.status(),
            TaggingStatus::NeedsDownload { .. }
        ));

        std::fs::remove_dir(blocked).unwrap();
        state.select_device(&mut settings, gpu).unwrap();
        second.send(()).unwrap();
        let third = next();
        assert!(matches!(worker.status(), TaggingStatus::NoDevice { .. }));
        assert_eq!(state.choice(settings.tagging_device()).selected, gpu);
        let saved = || AppSettings::open(dir.path()).unwrap().tagging_device();
        assert_eq!(saved(), gpu);

        // Re-selecting the same unavailable device still wakes the waiting worker.
        state.select_device(&mut settings, gpu).unwrap();
        third.send(()).unwrap();
        let fourth = next();
        assert!(matches!(worker.status(), TaggingStatus::NoDevice { .. }));

        state.select_device(&mut settings, None).unwrap();
        fourth.send(()).unwrap();
        let _fifth = next();
        assert!(matches!(
            worker.status(),
            TaggingStatus::NeedsDownload { .. }
        ));
        assert_eq!(state.choice(settings.tagging_device()).selected, None);
        assert_eq!(saved(), None);
    }

    #[test]
    fn replaying_a_settings_journal_keeps_the_last_selection_without_a_worker() {
        use kinshoko_core::application_settings_backup::{
            ApplicationSettingsBackup, SettingsBackupError,
        };
        use kinshoko_core::tag_catalog::TagCatalog;

        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::open(dir.path()).unwrap();
        let mut catalog = TagCatalog::open(dir.path()).unwrap();
        // A failed restore left its undo journal before the artist chose CPU.
        let previous = ApplicationSettingsBackup::export_bytes(&settings, &catalog).unwrap();
        let journal = dir.path().join("application-settings-restore.json");
        std::fs::write(journal, &previous).unwrap();
        settings.set_show_approx_source(true).unwrap();
        let state = TaggingState {
            models: ModelStore::new(dir.path().join("models"), HUGGING_FACE),
            tagging: None,
        };
        let cpu = Some(Device::Cpu);
        state.select_device(&mut settings, cpu).unwrap();
        let saved = || AppSettings::open(dir.path()).unwrap().tagging_device();
        assert_eq!(saved(), cpu);

        // Recovery precedes fingerprint validation, even when the retry fails.
        let result = ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &previous,
            "stale",
        );
        assert!(matches!(result, Err(SettingsBackupError::Changed)));
        let reopened = AppSettings::open(dir.path()).unwrap();
        assert!(!reopened.show_approx_source());
        assert!(!settings.show_approx_source());
        assert_eq!(reopened.tagging_device(), cpu);
        assert_eq!(settings.tagging_device(), cpu);
        assert_eq!(state.choice(settings.tagging_device()).selected, cpu);

        // A degraded startup hands the persisted choice to the model command.
        let app = model_app(dir.path(), reopened.tagging_device());
        let models = tagging_models(app.handle().clone());
        let choice = tauri::async_runtime::block_on(models).unwrap();
        assert_eq!(choice.selected, cpu);
    }

    #[test]
    fn model_choices_run_on_a_blocking_worker_without_a_tagger() {
        let dir = tempfile::tempdir().unwrap();
        let app = model_app(dir.path(), Some(Device::Cpu));
        let models = tagging_models(app.handle().clone());
        let choice = tauri::async_runtime::block_on(models).unwrap();
        assert_eq!(choice.selected, Some(Device::Cpu));
        assert!(!choice.options.is_empty());
        assert!(choice.options.iter().all(|option| !option.downloaded));
        let actions = crate::blocking::blocking_actions_for_test();
        assert!(
            actions.iter().any(|name| name.contains("::tagging_models")),
            "missing blocking dispatch for tagging_models: {actions:?}"
        );
    }

    #[test]
    fn command_and_event_share_the_idle_snapshot_even_when_only_feedback_changes() {
        use kinshoko_core::tagging::{TaggingFeedback, TaggingStatus};
        use tauri::Listener;
        use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
        let dir = tempfile::tempdir().unwrap();
        let (t, input) = startup_fixture(dir.path());
        let app = mock_builder()
            .manage(crate::app_notice::AppNotices::<MockRuntime>::new(vec![
                crate::window_events::on_notice,
            ]))
            .manage(TaggingState {
                models: ModelStore::new(dir.path().into(), HUGGING_FACE),
                tagging: Some(Arc::new(t)),
            })
            .build(mock_context(noop_assets()))
            .unwrap();
        let read = || tauri::async_runtime::block_on(tagging_status(app.state())).unwrap();
        let first = read();
        assert!(matches!(first.status, TaggingStatus::Idle { .. }));
        assert!(
            matches!(&first.feedback, Some(TaggingFeedback { wave: Some(w), .. }) if w.input_open)
        );
        let mut previous = Some(first.clone());
        let (tx, rx) = std::sync::mpsc::channel();
        app.listen("tagging-status", move |e| {
            tx.send(e.payload().to_owned()).unwrap()
        });
        drop(input);
        let deadline = Instant::now() + Duration::from_secs(5);
        while read().feedback.unwrap().last.is_none() {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
        let done = read();
        assert_eq!(first.status, done.status);
        assert!(done.feedback.as_ref().unwrap().revision > first.feedback.unwrap().revision);
        publish(app.handle(), changed(&mut previous, done).unwrap());
        let event: serde_json::Value =
            serde_json::from_str(&rx.recv_timeout(Duration::from_secs(2)).unwrap()).unwrap();
        assert_eq!(event, serde_json::to_value(read()).unwrap());
        assert_eq!(event["state"], "idle");
        assert_eq!(event["feedback"]["last"]["count"], 1);
        assert!(changed(&mut previous, read()).is_none());
    }

    /// A rejected model package reaches the interface with its own code and keeps the log text (#875).
    #[test]
    fn a_rejected_package_keeps_its_code_and_log_text() {
        let dir = tempfile::tempdir().unwrap();
        let package = dir.path().join("package.zip");
        std::fs::write(&package, b"not a zip at all").unwrap();
        let app = model_app(dir.path(), None);
        let import = tagging_import_package(app.handle().clone(), package);
        let error = tauri::async_runtime::block_on(import).unwrap_err();
        let value = serde_json::to_value(&error).unwrap();
        assert_eq!(value["code"], "modelPackageNotZip", "{value}");
        let detail = value["detail"].as_str().unwrap();
        assert_eq!(value.as_object().unwrap().len(), 2, "{value}");
        assert!(error.to_string().ends_with(detail), "{error}");
    }
}
