//! 打标调度：选模型档位、下载与准备模型、逐张打标并按模型来源写入、暂停时结束会话归还显存、
//! 会话崩溃后重启。全部在一个后台线程里，不占用调用方线程；打标没完成时资料库照常读写。
//!
//! 全设备一个调度（ADR-0008 修订，#414）：同一时间只有一个打标会话；画师正在整理的库先打，其余按登记
//! 顺序轮流。调度器空闲时自己逐个询问各库，写入方不必通知它；叫醒只为早点开始。

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::Duration;

use serde::Serialize;
use ts_rs::TS;

use crate::library::{
    CRASHED_REASON, Error as LibraryError, FactSource, FailedTagging, Library, RetryTagging,
    TaggingOutcome,
};
use crate::session::PublicationGate;

use super::libraries::TaggingLibraries;

use super::interpret::interpret;
use super::models::{HUGGING_FACE, ModelSpec, ModelStore, PrepareStage, catalog};
mod reason;
mod retry;
mod worker;

pub use reason::TaggingProblem;
pub(crate) use reason::{Fault, Shortfall};

use super::foreground::ForegroundCheck;
use super::port::{
    Device, DeviceInfo, PreparedModel, SessionStopper, TagFailure, Tagger, TaggerSession,
};

/// CPU 档要给系统其他部分留下的内存。
const RAM_MARGIN: u64 = 1_500_000_000;
/// 一次从资料库取多少张待打标的图。
const BATCH: u32 = 16;
/// Upper bound for exponential idle polling backoff (ADR-0008 fallback scan).
const IDLE_BACKOFF_MAX: Duration = Duration::from_secs(60);

/// Capped exponential backoff schedule for truly idle polling cycles.
#[derive(Debug, Default, Clone, Copy)]
struct IdleBackoff {
    step: u32,
}

impl IdleBackoff {
    fn delay(&self, base: Duration) -> Duration {
        let cap = base.max(IDLE_BACKOFF_MAX);
        let factor = 1u32.checked_shl(self.step).unwrap_or(u32::MAX);
        base.saturating_mul(factor).min(cap)
    }

    fn advance(&mut self, base: Duration) {
        if self.delay(base) < base.max(IDLE_BACKOFF_MAX) {
            self.step = self.step.saturating_add(1);
        }
    }

    fn reset(&mut self) {
        self.step = 0;
    }
}

/// 调度配置。
#[derive(Debug, Clone)]
pub struct TaggingConfig {
    /// 本设备的模型目录（与资料库无关）。
    pub models_dir: PathBuf,
    /// 可用的模型，按优先顺序；取第一个本机条件满足的。
    pub models: Vec<ModelSpec>,
    /// 模型下载地址前缀。
    pub base_url: String,
    /// 下载失败、会话启动失败或崩溃后，等多久再试。
    pub retry_delay: Duration,
    /// 没有待打标的图时，隔多久再查一次资料库。
    pub poll_interval: Duration,
    /// Minimum silence between the first empty scan and a fresh verification.
    pub quiet_period: Duration,
    /// 同一张图让会话崩溃这么多次后记为打不上标；本次运行不再重试，下次启动时重试一次（#475）。
    pub max_crashes_per_image: u32,
    /// 显卡被重置或会话在显卡上启动失败这么多次后，本次运行不再用显卡，退到 CPU 档。
    pub max_gpu_failures: u32,
    /// 画师在设置中选的硬件档：只用这一档的模型，本机条件不满足时不退到别的档。
    /// `None` 表示自动：按 `models` 的顺序取第一个本机条件满足的（显卡不可用时退到 CPU 档）。
    pub preferred: Option<Device>,
    /// Optional application publication boundary. Only result writes acquire it;
    /// model loading and inference stay outside. Stop/join callers must release it first.
    pub publication_gate: Option<PublicationGate>,
    /// 有全屏程序或演示模式时让出打标（#212）：返回真时结束会话、归还显存，每隔 `poll_interval`
    /// 再看一次，恢复后继续。为空时不检查。
    pub foreground: Option<ForegroundCheck>,
}

impl TaggingConfig {
    pub fn new(models_dir: PathBuf, models: Vec<ModelSpec>) -> TaggingConfig {
        TaggingConfig {
            models_dir,
            models,
            base_url: HUGGING_FACE.into(),
            retry_delay: Duration::from_secs(30),
            poll_interval: Duration::from_secs(1),
            quiet_period: Duration::from_secs(3),
            max_crashes_per_image: 2,
            max_gpu_failures: 2,
            preferred: None,
            publication_gate: None,
            foreground: None,
        }
    }

    /// 内置模型、默认下载地址。
    pub fn with_catalog(models_dir: PathBuf) -> TaggingConfig {
        TaggingConfig::new(models_dir, catalog())
    }
}

mod round;
pub use round::{
    TaggingCompletion, TaggingFeedback, TaggingInput, TaggingSnapshot, TaggingStatus, TaggingWave,
};

impl Control {
    fn set(&mut self, status: TaggingStatus) {
        if self.status != status {
            self.status = status;
            self.round.status_changed();
            self.status_seq = self.status_seq.wrapping_add(1);
        }
    }
}

#[derive(Default)]
struct Control {
    status: TaggingStatus,
    round: round::Round,
    paused: bool,
    stop: bool,
    /// 这一轮开始之后有人叫醒过后台线程。通知只有正在等的线程收得到，所以先记在这里：
    /// 后台线程睡下前看它，赶在睡下之前的叫醒也不会丢。
    woken: bool,
    /// Monotonic counter incremented on every [`Shared::wake`] call to reset idle backoff.
    wake_seq: u64,
    /// Monotonic counter incremented on observable status, feedback, active-library, or stop changes.
    status_seq: u64,
    /// 画师确认了下载（对当前选的模型；换硬件档或自动档退到另一个模型后要重新确认）。
    download: bool,
    /// 画师取消了下载（#213）；再确认下载时清掉。
    cancelled: bool,
    /// 见 [`TaggingConfig::preferred`]。
    preferred: Option<Device>,
    /// 画师正在整理的资料库，先打；见 [`Tagging::prefer`]。
    library: Option<String>,
    /// 画师要重试打不上标的图；见 [`Tagging::retry_failed`]。
    retry_failed: bool,
}

#[derive(Default)]
struct Shared {
    control: Mutex<Control>,
    /// 后台线程睡在上面。只经 [`Shared::wake`] 通知。
    woken: Condvar,
    /// Notified whenever `control.status_seq` advances or `control.stop` becomes true.
    status_changed: Condvar,

    /// 打断正在进行的下载（暂停、取消下载或停止时），已下载的部分保留。在持有 `control` 时置位，
    /// 后台线程也在持有 `control` 并确认可以下载后才清掉，不会漏掉一次打断。
    cancel: AtomicBool,
    /// 当前会话的结束开关；暂停或停止时立即结束会话，不等手上那张图。
    stopper: Mutex<Option<SessionStopper>>,
    /// 正在打的这一批属于哪个资料库；没有在打时为空。
    tagging: Mutex<Option<String>>,
    /// `tagging` 变化时通知，[`Tagging::release`] 在上面等这一批放下资料库。
    tagging_changed: Condvar,
    /// 这一批的资料库取消了登记（[`Tagging::release`]）：和暂停一样中止这一批，不算出错。
    released: AtomicBool,
}

impl Shared {
    /// 立即结束当前会话（若有）。
    fn stop_session(&self) {
        let stopper = self
            .stopper
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(stop) = stopper {
            stop();
        }
    }

    fn set_stopper(&self, stopper: Option<SessionStopper>) {
        *self.stopper.lock().unwrap_or_else(|e| e.into_inner()) = stopper;
    }

    /// 登记新会话的结束开关（会话开始加载之前）。已经暂停或停止时立即结束它：暂停先置位再取开关，
    /// 这里先占住开关再看是否已暂停，两边至少有一边会按到开关，不会漏掉。
    fn register_stopper(&self, stopper: SessionStopper) {
        let mut slot = self.stopper.lock().unwrap_or_else(|e| e.into_inner());
        if self.interrupted() {
            drop(slot);
            stopper();
        } else {
            *slot = Some(stopper);
        }
    }

    fn control(&self) -> MutexGuard<'_, Control> {
        self.control.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn update_control<R>(&self, change: impl FnOnce(&mut Control) -> R) -> R {
        let mut c = self.control();
        let before = (c.status_seq, c.round.revision(), c.stop);
        let result = change(&mut c);
        let changed = (c.status_seq, c.round.revision(), c.stop) != before;
        if changed && c.status_seq == before.0 {
            c.status_seq = c.status_seq.wrapping_add(1);
        }
        drop(c);
        if changed {
            self.status_changed.notify_all();
        }
        result
    }

    fn set(&self, status: TaggingStatus) {
        self.update_control(|c| {
            if !matches!(
                status,
                TaggingStatus::Running { .. } | TaggingStatus::Starting { .. }
            ) {
                c.round.invalidate();
            }
            c.set(status);
        });
    }

    fn set_tagging(&self, library_id: Option<String>) {
        let mut tagging = self.tagging.lock().unwrap_or_else(|e| e.into_inner());
        let changed = *tagging != library_id;
        *tagging = library_id;
        self.released.store(false, Ordering::SeqCst);
        drop(tagging);
        self.tagging_changed.notify_all();
        if changed {
            let mut c = self.control();
            c.status_seq = c.status_seq.wrapping_add(1);
            drop(c);
            self.status_changed.notify_all();
        }
    }

    /// 改控制并叫醒后台线程。改动与 `woken` 在同一段锁里写下：后台线程要么这一轮就读到改动，
    /// 要么睡下前看到 `woken`。
    fn wake(&self, change: impl FnOnce(&mut Control)) {
        let mut control = self.control();
        let before = (control.status_seq, control.round.revision(), control.stop);
        change(&mut control);
        control.woken = true;
        control.wake_seq = control.wake_seq.wrapping_add(1);
        let status_changed = (control.status_seq, control.round.revision(), control.stop) != before;
        if status_changed && control.status_seq == before.0 {
            control.status_seq = control.status_seq.wrapping_add(1);
        }
        drop(control);
        self.woken.notify_all();
        if status_changed {
            self.status_changed.notify_all();
        }
    }

    /// 后台线程开始新的一轮，返回是否要停止、是否暂停着。之前的叫醒都由这一轮处理，从此刻起的留给
    /// 这一轮末尾的 [`Shared::sleep`]。
    fn begin_pass(&self) -> (bool, bool) {
        let mut control = self.control();
        control.woken = false;
        (control.stop, control.paused)
    }

    /// 等到被叫醒或超时；这一轮里已经有人叫醒过时立即返回。返回时可能已暂停或停止。
    fn sleep(&self, timeout: Duration) {
        drop(
            self.woken
                .wait_timeout_while(self.control(), timeout, |c| !c.woken),
        );
    }

    /// 等到恢复或停止。
    fn wait_while_paused(&self) {
        drop(
            self.woken
                .wait_while(self.control(), |c| c.paused && !c.stop),
        );
    }

    /// 改控制并置位 `cancel`，打断正在进行的下载，再叫醒后台线程。
    fn interrupt(&self, change: impl FnOnce(&mut Control)) {
        self.wake(|control| {
            change(control);
            control.round.invalidate();
            self.cancel.store(true, Ordering::Relaxed);
        });
    }

    /// 暂停、停止，或这一批的资料库取消了登记。
    fn interrupted(&self) -> bool {
        let c = self.control();
        c.stop || c.paused || self.released.load(Ordering::SeqCst)
    }
}

/// 自动标签服务，覆盖 `libraries` 给出的全部资料库。丢弃即停止（结束会话、取消下载）。
pub struct Tagging {
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

impl Tagging {
    /// 在后台开始为 `libraries` 里的资料库打标。
    pub fn start<L: TaggingLibraries + 'static>(
        libraries: Arc<L>,
        tagger: Arc<dyn Tagger>,
        config: TaggingConfig,
    ) -> Tagging {
        Self::launch(libraries, tagger, config, false).0
    }

    /// Reserve startup input before the worker can observe an existing backlog.
    pub fn start_with_input<L: TaggingLibraries + 'static>(
        libraries: Arc<L>,
        tagger: Arc<dyn Tagger>,
        config: TaggingConfig,
    ) -> (Self, TaggingInput) {
        let (tagging, input) = Self::launch(libraries, tagger, config, true);
        (tagging, input.expect("reserved startup input"))
    }

    fn launch<L: TaggingLibraries + 'static>(
        libraries: Arc<L>,
        tagger: Arc<dyn Tagger>,
        config: TaggingConfig,
        reserve: bool,
    ) -> (Self, Option<TaggingInput>) {
        let shared = Arc::new(Shared {
            control: Mutex::new(Control {
                preferred: config.preferred,
                ..Control::default()
            }),
            ..Shared::default()
        });
        let input = reserve.then(|| TaggingInput::new(&shared));
        let worker = Worker {
            store: ModelStore::new(config.models_dir.clone(), &config.base_url),
            shared: shared.clone(),
            libraries,
            tagger,
            config,
            device_info: None,
            gpu_failures: 0,
            crashes: HashMap::new(),
            crash_retried: HashSet::new(),
            retry_asked: HashSet::new(),
            session: None,
            tagged: 0,
            done: 0,
            remaining: 0,
            chosen: None,
            idle_backoff: IdleBackoff::default(),
            last_wake_seq: 0,
        };
        let thread = std::thread::Builder::new()
            .name("kinshoko-tagging".into())
            .spawn(move || worker.run())
            .expect("无法启动打标调度线程");
        (
            Tagging {
                shared,
                thread: Some(thread),
            },
            input,
        )
    }

    pub fn status(&self) -> TaggingStatus {
        self.shared.control().status.clone()
    }

    pub fn snapshot(&self) -> TaggingSnapshot {
        let c = self.shared.control();
        c.round.snapshot(c.status.clone())
    }

    /// Blocks until the tagging snapshot or active library changes after `seen`, returning the new
    /// snapshot and updating `seen`. Pass `None` initially to receive the current snapshot
    /// immediately. Returns `None` once the scheduler has stopped.
    pub fn wait_for_change(&self, seen: &mut Option<u64>) -> Option<TaggingSnapshot> {
        let mut control = self.shared.control();
        loop {
            if control.stop {
                return None;
            }
            if *seen != Some(control.status_seq) {
                *seen = Some(control.status_seq);
                return Some(control.round.snapshot(control.status.clone()));
            }
            control = self
                .shared
                .status_changed
                .wait(control)
                .unwrap_or_else(|e| e.into_inner());
        }
    }

    /// Signals the scheduler and any status waiters to stop without blocking on thread join.
    pub fn stop(&self) {
        self.shared.interrupt(|c| c.stop = true);
        self.shared.stop_session();
    }

    /// Hold through the last possible write. Scanning continues while this is held.
    pub fn begin_input(&self) -> TaggingInput {
        TaggingInput::new(&self.shared)
    }

    /// 画师确认后开始下载模型（可续传）。之后模型缺失时会自动重新下载。
    pub fn download(&self) {
        self.shared.wake(|c| {
            c.download = true;
            c.cancelled = false;
        });
    }

    /// 暂停打标：立即结束会话（打标子进程），归还显存。打到一半的那张恢复后重打。
    /// 正在下载模型时停下下载，已下的部分保留，恢复后从断点续传（#213）。
    pub fn pause(&self) {
        self.shared.interrupt(|c| c.paused = true);
        self.shared.stop_session();
    }

    /// 取消下载（#213）：停下下载，回到等画师确认的需要下载；已下的部分保留，再确认时从断点续传。
    pub fn cancel_download(&self) {
        self.shared.interrupt(|c| {
            c.download = false;
            c.cancelled = true;
        });
    }

    /// 换用画师在设置中选的硬件档（`None` 为自动）。这一档的模型还没下载时先显示大小，等画师确认；
    /// 已经打过的图不重打（同一模型的不同硬件档共用一个来源）。
    pub fn set_device(&self, device: Option<Device>) {
        self.shared.wake(|c| {
            if c.preferred != device {
                c.round.invalidate();
                c.preferred = device;
                c.download = false;
            }
        });
    }

    pub fn resume(&self) {
        self.shared.wake(|c| c.paused = false);
    }

    /// 有新图时立即检查，不等下一次轮询。不调用也不会漏，只是晚一点开始。
    pub fn wake(&self) {
        self.shared.wake(|_| {});
    }

    /// 画师要重试打不上标的图（#475）：当前模型在各库打不上标的图（两类都算）重新成为待打标的图，
    /// 各打一次；再打不上时照常记下。不打断手上这一批。
    pub fn retry_failed(&self) {
        self.shared.wake(|c| {
            c.retry_failed = true;
            c.round.invalidate();
        });
    }

    /// 画师正在整理这个库：下一批先从它取（不打断手上这一批）。不调用也会轮到它。
    pub fn prefer(&self, library_id: &str) {
        if self.shared.control().library.as_deref() != Some(library_id) {
            self.shared
                .wake(|c| c.library = Some(library_id.to_owned()));
        }
    }

    /// 资料库取消了登记：正在打它的这一批立即中止（结束会话，打到一半的结果不写），等到调度器放下
    /// 它的句柄再返回，之后它的文件夹可以移动。调用方先从登记表里移除它，并放开发布闸门；
    /// 调度器不会再列出它。没在打这个库时立即返回。
    pub fn release(&self, library_id: &str) {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        let mut tagging = self
            .shared
            .tagging
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if tagging.as_deref() != Some(library_id) {
            return;
        }
        self.shared.released.store(true, Ordering::SeqCst);
        self.shared.stop_session();
        while tagging.as_deref() == Some(library_id) {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                return;
            }
            tagging = self
                .shared
                .tagging_changed
                .wait_timeout(tagging, left)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }

    /// 正在打的这一批属于哪个资料库（记运行日志用）；没有在打时为空。
    pub fn tagging_library(&self) -> Option<String> {
        self.shared
            .tagging
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

impl Drop for Tagging {
    fn drop(&mut self) {
        self.stop();
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// 调度器只看拿不拿得到可写句柄：打不开的库跳过，原因留在来源那里。
trait Libraries: Send + Sync {
    fn library_ids(&self) -> Result<Vec<String>, Unopened>;
    fn writer(&self, library_id: &str) -> Result<Arc<Library>, Unopened>;
    fn on_writer_error(&self, library_id: &str);
}

/// 来源暂时打不开这个库。
struct Unopened;

impl<L: TaggingLibraries> Libraries for L {
    fn library_ids(&self) -> Result<Vec<String>, Unopened> {
        TaggingLibraries::library_ids(self).map_err(|_| Unopened)
    }

    fn writer(&self, library_id: &str) -> Result<Arc<Library>, Unopened> {
        TaggingLibraries::writer(self, library_id).map_err(|_| Unopened)
    }

    fn on_writer_error(&self, library_id: &str) {
        TaggingLibraries::on_writer_error(self, library_id);
    }
}

struct Worker {
    shared: Arc<Shared>,
    libraries: Arc<dyn Libraries>,
    tagger: Arc<dyn Tagger>,
    config: TaggingConfig,
    store: ModelStore,
    device_info: Option<DeviceInfo>,
    gpu_failures: u32,
    /// （资料库, 参考图）→ 让会话崩溃过几次。
    crashes: HashMap<(String, String), u32>,
    /// 本次运行已经重试过反复崩溃的图的（资料库, 模型来源）：每次启动只重试一轮（#475）。
    crash_retried: HashSet<(String, String)>,
    /// 画师要求重试、还没清掉失败记录的（资料库, 模型来源）（#475）。
    retry_asked: HashSet<(String, String)>,
    session: Option<(String, Box<dyn TaggerSession>)>,
    tagged: u32,
    /// 见 [`TaggingStatus::Running`]。
    done: u32,
    remaining: u32,
    /// 上一次选中的模型 key；自动档换到另一个模型时，之前的下载确认不再算数。
    chosen: Option<String>,
    idle_backoff: IdleBackoff,
    last_wake_seq: u64,
}

/// 这一步从各库取到的：要打的一批（资料库与参考图）、各库未打标张数合计、数不出来的库个数、
/// 各库打不上标的张数合计。
#[derive(Default)]
struct Pick {
    batch: Option<(Arc<Library>, Vec<String>)>,
    remaining: u32,
    unknown: u32,
    failed: FailedTagging,
}

/// 选中的模型；`fallback` 是自动档跳过前面模型的原因。
struct Choice {
    spec: ModelSpec,
    fallback: Option<Vec<TaggingProblem>>,
}

#[cfg(test)]
#[path = "scheduler/wake_tests.rs"]
mod wake_tests;
