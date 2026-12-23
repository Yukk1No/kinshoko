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
#[cfg(test)]
use std::time::Duration;
use std::time::Instant;

use kinshoko_core::Library;
use kinshoko_core::diagnostics::{LogEvent, PauseReason};
use kinshoko_core::library::LibraryEvent;
use kinshoko_core::tagging::{
    Device, ForegroundCheck, HUGGING_FACE, ModelChoice, ModelStore, ProcessTagger, Tagging,
    TaggingConfig, TaggingInput, TaggingLibraries, TaggingLog, TaggingSnapshot,
    UserNotificationState, catalog, yields_to_foreground,
};
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_dialog::DialogExt as _;

use crate::shell::ShellState;
use crate::sync::lock;

pub struct TaggingState {
    models_dir: PathBuf,
    /// 拿不到本 exe 的路径、无法启动打标子进程时为空。
    tagging: Option<Arc<Tagging>>,
    /// 画师在设置中选的硬件档；`None` 为自动。
    preferred: Mutex<Option<Device>>,
}

impl Drop for TaggingState {
    fn drop(&mut self) {
        if let Some(tagging) = &self.tagging {
            tagging.stop();
        }
    }
}

impl TaggingState {
    fn choice(&self) -> ModelChoice {
        ModelStore::new(self.models_dir.clone(), HUGGING_FACE)
            .choice(&catalog(), *lock(&self.preferred))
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

    fn on_writer_error(&self, library_id: &str) {
        crate::library::invalidate_tagging_writer(&self.app, library_id);
    }
}

/// 本机已就绪模型的词表 `selected_tags.csv`：优先画师选的硬件档，没有就绪时取任一已就绪的。
/// 迁入向导（#59）用它作外部词表；没有模型时返回 `None`。会读文件，不要在主线程上调用。
pub fn vocabulary_csv<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let state = app.state::<TaggingState>();
    let store = ModelStore::new(state.models_dir.clone(), HUGGING_FACE);
    let preferred = *lock(&state.preferred);
    let models = catalog();
    models
        .iter()
        .filter(|m| preferred == Some(m.device))
        .chain(models.iter())
        .find_map(|m| store.ready(m))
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
    app.manage(TaggingState {
        models_dir,
        tagging: tagging.clone(),
        preferred: Mutex::new(preferred),
    });
    let tagging = tagging?;
    spawn_status_relay(app.clone(), tagging);
    input
}

fn spawn_status_relay<R: Runtime>(
    app: AppHandle<R>,
    tagging: Arc<Tagging>,
) -> std::thread::JoinHandle<()> {
    std::thread::Builder::new()
        .name("kinshoko-tagging-status".into())
        .spawn(move || {
            let mut log = TaggingLog::new(None);
            let mut last = None;
            let mut seen = None;
            while let Some(status) = tagging.wait_for_change(&mut seen) {
                let library = tagging.tagging_library();
                log.set_library(library.and_then(|id| crate::library::library_no(&app, &id)));
                if let Some(event) = log.observe(&status.status, Instant::now()) {
                    crate::run_log::record(event);
                }
                if let Some(notice) = changed(&mut last, status) {
                    publish(&app, notice);
                }
            }
        })
        .expect("无法启动打标状态线程")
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
    if matches!(notice, AppNotice::RegistryChanged) {
        crate::library::invalidate_tagging_writers(app);
    }
    if matches!(
        notice,
        AppNotice::Library(
            LibraryEvent::ImagesChanged { .. }
                | LibraryEvent::ListStale { .. }
                | LibraryEvent::TaskFinished { .. }
        ) | AppNotice::LibraryWriteCommitted
            | AppNotice::RegistryChanged
            | AppNotice::WritableLibraryChanged(_)
    ) {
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
    Some(Tagging::start_with_input(
        Arc::new(libraries),
        Arc::new(tagger),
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
fn user_notification_state() -> Option<UserNotificationState> {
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
    if let Some(state) = app.try_state::<TaggingState>()
        && let Some(tagging) = state.tagging.as_deref()
    {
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
pub async fn tagging_models(state: State<'_, TaggingState>) -> Result<ModelChoice, CommandError> {
    Ok(state.choice())
}

/// 换用画师选的硬件档（`null` 为自动）：先保存到设置，再交给正在运行的打标。
#[tauri::command]
pub async fn tagging_set_device(
    state: State<'_, TaggingState>,
    shell: State<'_, ShellState>,
    device: Option<Device>,
) -> Result<ModelChoice, CommandError> {
    shell
        .0
        .lock()
        .map_err(CommandError::system)?
        .settings
        .set_tagging_device(device)
        .map_err(CommandError::from)?;
    apply_device(&state, device);
    Ok(state.choice())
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
pub async fn tagging_import_package(
    app: AppHandle,
    path: PathBuf,
) -> Result<ModelChoice, CommandError> {
    let models_dir = app.state::<TaggingState>().models_dir.clone();
    command(move || {
        Ok(ModelStore::new(models_dir, HUGGING_FACE).import_package(&path, &catalog())?)
    })
    .await?;
    wake(&app);
    Ok(app.state::<TaggingState>().choice())
}

fn apply_device(state: &TaggingState, device: Option<Device>) {
    *lock(&state.preferred) = device;
    if let Some(tagging) = state.tagging.as_deref() {
        tagging.set_device(device);
    }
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
                models_dir: dir.path().into(),
                tagging: Some(Arc::new(t)),
                preferred: Mutex::new(None),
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
        let store = ModelStore::new(dir.path().join("models"), HUGGING_FACE);
        let error = CommandError::from(store.import_package(&package, &catalog()).unwrap_err());
        let value = serde_json::to_value(&error).unwrap();
        assert_eq!(value["code"], "modelPackageNotZip", "{value}");
        let detail = value["detail"].as_str().unwrap();
        assert_eq!(value.as_object().unwrap().len(), 2, "{value}");
        assert!(error.to_string().ends_with(detail), "{error}");
    }

    #[test]
    fn status_relay_emits_immediately_without_300ms_polling_and_exits_on_stop() {
        use tauri::Listener;
        use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

        let dir = tempfile::tempdir().unwrap();
        let (t, input) = startup_fixture(dir.path());
        let tagging = Arc::new(t);
        let app = mock_builder()
            .manage(crate::app_notice::AppNotices::<MockRuntime>::new(vec![
                crate::window_events::on_notice,
            ]))
            .manage(TaggingState {
                models_dir: dir.path().into(),
                tagging: Some(tagging.clone()),
                preferred: Mutex::new(None),
            })
            .build(mock_context(noop_assets()))
            .unwrap();

        let (tx, rx) = std::sync::mpsc::channel();
        app.listen("tagging-status", move |e| {
            let _ = tx.send(e.payload().to_owned());
        });

        let relay = spawn_status_relay(app.handle().clone(), tagging.clone());

        // Initial snapshot is emitted immediately.
        let initial: serde_json::Value =
            serde_json::from_str(&rx.recv_timeout(Duration::from_secs(2)).unwrap()).unwrap();
        assert_eq!(initial["state"], "idle");

        // No spurious wakeups or events while idle.
        assert!(
            rx.recv_timeout(Duration::from_millis(100)).is_err(),
            "status relay emitted while idle"
        );

        // Dropping input closes the wave after quiet_period (20ms); relay must emit
        // immediately via condvar rather than waiting for a 300ms polling sleep.
        let started = Instant::now();
        drop(input);
        let completion_payload = loop {
            let raw = rx
                .recv_timeout(Duration::from_secs(2))
                .expect("expected tagging-status event after input drop");
            let value: serde_json::Value = serde_json::from_str(&raw).unwrap();
            if value["feedback"]["last"]["count"] == 1 {
                break value;
            }
        };
        assert_eq!(completion_payload["state"], "idle");
        assert!(
            started.elapsed() < Duration::from_millis(250),
            "expected immediate condvar status relay (<250ms), took {:?}",
            started.elapsed()
        );

        // Stopping tagging wakes the condvar and lets the status thread exit cleanly.
        tagging.stop();
        relay.join().expect("status relay thread exited cleanly");
    }

    #[test]
    fn on_notice_wakes_tagging_for_write_and_registry_events() {
        use kinshoko_core::library::LibraryInfo;
        use tauri::test::{mock_builder, mock_context, noop_assets};

        let dir = tempfile::tempdir().unwrap();
        let library = Arc::new(Library::create(&dir.path().join("library"), "test").unwrap());
        let mut spec = catalog().remove(0);
        spec.device = Device::Cpu;
        spec.ram_need = 0;
        spec.chunking = None;
        spec.size = 0;
        spec.tags_sha256 =
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855".into();
        let model = dir.path().join(&spec.key);
        std::fs::create_dir_all(&model).unwrap();
        std::fs::write(model.join("model.onnx"), []).unwrap();
        std::fs::write(model.join("model.onnx.verified"), &spec.sha256).unwrap();
        std::fs::write(model.join("selected_tags.csv"), []).unwrap();

        let mut config = TaggingConfig::new(dir.path().into(), vec![spec]);
        // Long poll interval so only notice-driven wakes can discover imported images promptly.
        config.poll_interval = Duration::from_secs(60);
        config.quiet_period = Duration::from_millis(20);
        let tagging = Arc::new(Tagging::start(
            Arc::new(vec![library.clone()]),
            Arc::new(kinshoko_core::tagging::InMemoryTagger::new()),
            config,
        ));
        let deadline = Instant::now() + Duration::from_secs(5);
        while !matches!(
            tagging.status(),
            kinshoko_core::tagging::TaggingStatus::Idle { .. }
        ) {
            assert!(Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }

        let app = mock_builder()
            .manage(TaggingState {
                models_dir: dir.path().into(),
                tagging: Some(tagging.clone()),
                preferred: Mutex::new(None),
            })
            .build(mock_context(noop_assets()))
            .unwrap();

        let info = LibraryInfo {
            id: library.info().id.clone(),
            name: "test".into(),
            root: dir.path().join("library"),
        };
        let notices = [
            AppNotice::Library(LibraryEvent::ImagesChanged {
                library_id: info.id.clone(),
                image_ids: vec!["img".into()],
            }),
            AppNotice::Library(LibraryEvent::ListStale {
                library_id: info.id.clone(),
            }),
            AppNotice::Library(LibraryEvent::TaskFinished {
                library_id: info.id.clone(),
                task_id: "t1".into(),
                report: library
                    .import(kinshoko_core::library::ImportSource { paths: Vec::new() })
                    .wait(),
            }),
            AppNotice::LibraryWriteCommitted,
            AppNotice::RegistryChanged,
            AppNotice::WritableLibraryChanged(info),
        ];

        for (idx, notice) in notices.into_iter().enumerate() {
            let expected_tagged = (idx + 1) as u32;
            let img = dir.path().join(format!("img_{idx}.png"));
            image::RgbaImage::from_pixel(4, 4, image::Rgba([idx as u8, 1, 2, 255]))
                .save(&img)
                .unwrap();
            library
                .import(kinshoko_core::library::ImportSource { paths: vec![img] })
                .wait();

            let started = Instant::now();
            on_notice(app.handle(), &notice);
            let wake_deadline = started + Duration::from_secs(2);
            while !matches!(
                tagging.status(),
                kinshoko_core::tagging::TaggingStatus::Idle { tagged, .. } if tagged == expected_tagged
            ) {
                assert!(
                    Instant::now() < wake_deadline,
                    "notice #{idx} did not wake tagging"
                );
                std::thread::sleep(Duration::from_millis(2));
            }
            assert!(
                started.elapsed() < Duration::from_millis(500),
                "notice #{idx} took {:?}",
                started.elapsed()
            );
        }
    }
}
