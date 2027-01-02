//! 订阅（#368）：定时检查线程、pixiv 登录窗口、托盘上的新图数量。领域逻辑在
//! `kinshoko_core::subscription`。
//!
//! - 只在订阅开关开着、有订阅、已登录时联网；关掉开关立即取消正在进行的检查。
//! - 订阅开关在运行时只认账号上的那一个（[`PixivAccount::enabled`]）。设置只负责保存：启动时同步一次，
//!   之后改开关或恢复偏好设置都经 [`commit_settings`]，写成了才同步。
//! - 检查线程按 `schedule` 睡到下一条订阅到期；退出期间错过的检查，重新打开后补上。
//! - 订阅记录打不开时不建线程、不联网，命令一律报不可用。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{SaveDestination, SubscriptionPage};
use kinshoko_core::subscription::image_cache::{IMAGE_CACHE_BYTES, ImageCache};
use kinshoko_core::subscription::pace::{Pacers, Priority};
use kinshoko_core::subscription::pixiv::directory::ArtistDirectory;
use kinshoko_core::subscription::pixiv::{
    LoginState, PixivAccount, PixivImages, PixivRequests, PixivSource, RequestEpoch,
};
use kinshoko_core::subscription::{
    Destination, PreviewImage, SourceError, SourceId, Store, Subscription, SubscriptionStatus,
    check, schedule,
};
use kinshoko_core::{AppSettings, SettingsError};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::app_notice::{AppNotice, publish as publish_notice};
use crate::blocking::command;
use crate::command_error::CommandError;
use crate::shell::ShellState;
use crate::sync::lock;

mod badge;
pub mod browse;
pub mod directory;
pub mod login;
pub mod profiles;
pub mod relocate;
pub mod roster;

#[cfg(test)]
mod error_tests;

pub use badge::badge;
use login::PendingLogin;

/// 订阅状态变了（检查开始或结束、登录变化、新图数量变化），载荷为 [`SubscriptionStatus`]。
/// 没有更早到期的订阅时也隔这么久醒一次，防止系统休眠或改时间后睡过头。
const MAX_SLEEP: Duration = Duration::from_secs(60 * 60);
/// 画师页每张卡片带几个作品的缩略图。
const PREVIEW_IMAGES: u32 = 4;

#[derive(Default)]
struct Wake {
    /// 有新情况（开关、登录、立即检查）：检查线程马上重新判断。
    pending: bool,
    /// 立即检查：不论是否到期，每条订阅查一次（退避中仍不查）。
    check_all: bool,
}

pub struct SubscriptionState {
    store: Arc<Store>,
    account: Arc<PixivAccount>,
    /// pixiv 的请求节拍：检查线程与查找画师、读关注共用。
    requests: Arc<PixivRequests>,
    /// 统一画师目录：关注名单与本机画师订阅。
    directory: Arc<ArtistDirectory>,
    profile_flights: profiles::Flights,
    /// 订阅数据目录：订阅记录、pixiv 登录与登录窗口的 WebView2 数据。
    dir: PathBuf,
    wake: Mutex<Wake>,
    signal: Condvar,
    /// 关掉订阅开关或退出登录时置位（[`SubscriptionState::stop_network`]），正在进行的检查在下一个请求前停下。
    cancel: Arc<AtomicBool>,
    checking: AtomicBool,
    login: Mutex<Option<Arc<PendingLogin>>>,
    /// 应用内浏览的图片转发与磁盘缓存（#461）。图片请求的取消标记就是账号上的订阅开关
    /// （[`PixivAccount::off_flag`]）：关掉时排队的图片请求不再发出。
    images: PixivImages,
}

impl SubscriptionState {
    fn poke(&self, check_all: bool) {
        let mut wake = lock(&self.wake);
        wake.pending = true;
        wake.check_all |= check_all;
        self.signal.notify_all();
    }

    /// 停下正在联网的事：检查线程的这一轮和关注名单的读取。关掉订阅开关和退出登录都走这里。
    fn stop_network(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.directory.cancel_all();
    }
}

/// Invalidate queued pximg requests without changing the saved preference.
pub(crate) fn on_exit(app: &AppHandle) {
    if let Some(state) = app.try_state::<SubscriptionState>() {
        state.account.set_enabled(false);
        state.stop_network();
    }
}

fn record_cache_failure() {
    use kinshoko_core::diagnostics::{LogEvent, PximgFailure};
    crate::run_log::record(LogEvent::PximgFailed {
        kind: PximgFailure::CacheIo,
        count: 1,
    });
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}

/// 锁内作废请求，锁外只关这次登录的窗口。期间画师可能已经重新打开订阅并登录。
#[must_use = "close the old login window after releasing the settings locks"]
pub(crate) struct LoginToClose(Option<Arc<PendingLogin>>);

impl LoginToClose {
    pub(crate) fn close<R: Runtime>(self, app: &AppHandle<R>) {
        if let Some(login) = self.0 {
            login.close(app);
        }
    }
}

/// 手动改开关与恢复偏好都在持有设置锁时提交。写失败时不动运行中的订阅和登录。
pub(crate) fn commit_settings<R: Runtime, E>(
    app: &AppHandle<R>,
    settings: &mut AppSettings,
    commit: impl FnOnce(&mut AppSettings) -> Result<(), E>,
) -> Result<LoginToClose, E> {
    commit(settings)?;
    let on = settings.subscriptions();
    let pending = app.try_state::<SubscriptionState>().and_then(|state| {
        // 与登录完成和退出登录一样，先拿登录锁，再改账号。
        let pending = {
            let mut login = lock(&state.login);
            state.account.set_enabled(on);
            if on { None } else { login.take() }
        };
        if !on {
            state.stop_network();
        }
        state.poke(false);
        pending
    });
    Ok(LoginToClose(pending))
}

/// 启动时：打开订阅记录、开始检查线程，并跟着安全模式更新托盘上的数量。
/// `subscriptions_on` 是设置里存的订阅开关，只在这里同步给账号一次。
pub fn manage<R: Runtime>(
    app: &AppHandle<R>,
    subscriptions_on: bool,
    input: Option<kinshoko_core::tagging::TaggingInput>,
) {
    let dir = crate::data_dirs::app_data(app)
        .device()
        .join("subscriptions");
    let cleanup_dirs = app
        .state::<crate::data_dirs::AppData>()
        .inner()
        .pixiv_cleanup_subscription_dirs();
    for cleanup_dir in &cleanup_dirs {
        if let Err(e) = login::prepare_login_profile(cleanup_dir) {
            crate::run_log::warn(
                "清理 pixiv 登录窗口数据失败，下次启动重试",
                format!("{}: {e}", cleanup_dir.display()),
            );
        }
        if cleanup_dir != &dir
            && let Err(e) = PixivAccount::retry_pending_removal(cleanup_dir)
        {
            crate::run_log::warn(
                "清理 pixiv 待删凭据失败，下次启动重试",
                format!("{}: {e}", cleanup_dir.display()),
            );
        }
    }
    let pacers = Arc::new(Pacers::default());
    let images = PixivImages::new(
        pacers.clone(),
        ImageCache::new(dir.join("browse-images"), IMAGE_CACHE_BYTES),
    );
    if images.finish_cache_purge().is_err() {
        // Recovery stays pending. Never log the cache path.
        record_cache_failure();
    }
    // 凭据迁移不依赖订阅记录：数据库坏了也不能把旧明文留在磁盘。
    let opened_account = PixivAccount::open_with_report(&dir, subscriptions_on);
    if let Some(e) = &opened_account.temporary_cleanup_error {
        crate::run_log::warn("清理 pixiv 临时凭据失败，下次启动重试", e);
    }
    if let Some(e) = &opened_account.pending_removal_error {
        crate::run_log::warn("清理 pixiv 待删凭据失败，下次启动重试", e);
    }
    let account = Arc::new(opened_account.account);
    let store = match Store::open(&dir) {
        Ok(store) => Arc::new(store),
        Err(e) => {
            eprintln!("订阅记录打不开，本次不检查订阅：{e}");
            return;
        }
    };
    let directory = Arc::new(ArtistDirectory::new(store.clone(), account.clone()));
    let requests = Arc::new(PixivRequests::new(
        account.clone(),
        pacers,
        store.clone(),
        now_ms,
        directory::profiles_committed(app.clone(), directory.clone()),
    ));
    // Requests already own the store. Keep only a weak reference for the
    // occasional detail lookup when the selected original cannot be verified.
    let detail_requests = Arc::downgrade(&requests);
    let detail_account = account.clone();
    store.set_work_detail_reader(move |id| {
        let requests = detail_requests.upgrade().ok_or(SourceError::Cancelled)?;
        let epoch = detail_account.request_epoch()?;
        let mut source = PixivSource::new(
            requests,
            epoch,
            Arc::new(AtomicBool::new(false)),
            Priority::Foreground,
        );
        Ok(source.work(id)?.map(|work| work.to_work()))
    });
    // 上次退出登录或换号时没删完的关注记录：只留现在保存的这个账号的。
    let saved_owner = match account.state() {
        LoginState::LoggedIn { account } | LoginState::Expired { account } => Some(account.user_id),
        LoginState::LoggedOut => None,
    };
    if let Err(e) = directory.finish_forgetting(saved_owner.as_deref(), &login::follow_marker(&dir))
    {
        eprintln!("leftover pixiv follow lists were not removed: {e}");
    }
    app.manage(SubscriptionState {
        store,
        account,
        requests,
        directory,
        profile_flights: profiles::Flights::default(),
        dir,
        wake: Mutex::new(Wake::default()),
        signal: Condvar::new(),
        cancel: Arc::new(AtomicBool::new(false)),
        checking: AtomicBool::new(false),
        login: Mutex::new(None),
        images,
    });
    let worker = app.clone();
    std::thread::Builder::new()
        .name("subscription".into())
        .spawn(move || run(&worker, input))
        .expect("建不了订阅检查线程");
    publish(app);
}

pub(crate) fn on_notice(app: &AppHandle, notice: &AppNotice) {
    if matches!(
        notice,
        AppNotice::SafeModeCommitted(_) | AppNotice::ApplicationSettingsRestored(_)
    ) {
        let app = app.clone();
        std::thread::spawn(move || publish(&app));
    }
}

fn status<R: Runtime>(app: &AppHandle<R>, state: &SubscriptionState) -> SubscriptionStatus {
    status_with_mode(app, state).0
}

/// 把这次计算新图数用的开关一起交给托盘，不改变发给界面的状态。
fn status_with_mode<R: Runtime>(
    app: &AppHandle<R>,
    state: &SubscriptionState,
) -> (SubscriptionStatus, bool) {
    #[expect(
        clippy::disallowed_methods,
        reason = "the tray count has no view lens, only the setting"
    )]
    let safe = crate::library::saved_safe_mode(app);
    let status = SubscriptionStatus {
        enabled: state.account.enabled(),
        login: state.account.state(),
        signing_in: state
            .login
            .lock()
            .map(|login| login.is_some())
            .unwrap_or(false),
        checking: state.checking.load(Ordering::SeqCst),
        new_count: state.store.new_count(!safe).unwrap_or(0),
        backoff_until: state
            .store
            .backoff(SourceId::Pixiv)
            .ok()
            .flatten()
            .map(|(until, _)| until)
            .filter(|until| *until > now_ms()),
    };
    (status, safe)
}

/// 把状态推给界面，并更新托盘上的数量。
fn publish<R: Runtime>(app: &AppHandle<R>) {
    let Some(state) = app.try_state::<SubscriptionState>() else {
        return;
    };
    let (status, safe) = status_with_mode(app, &state);
    let count = if status.enabled { status.new_count } else { 0 };
    crate::desktop::set_tray_badge(app, count, safe);
    publish_notice(app, AppNotice::SubscriptionStatus(status));
    // 订阅名单不论从哪个入口改都会推订阅状态；目录按版本号决定要不要重读。
    if let Ok(epoch) = state.account.request_epoch() {
        directory::publish_directory(app, &state.directory, epoch);
    }
}

/// 检查线程。
fn run<R: Runtime>(app: &AppHandle<R>, mut input: Option<kinshoko_core::tagging::TaggingInput>) {
    let state = app.state::<SubscriptionState>();
    if state.images.recover_cache().is_err() {
        // The cache can be rebuilt on demand.
        record_cache_failure();
    }
    let mut sleep = Duration::ZERO;
    loop {
        let check_all = {
            let wake = lock(&state.wake);
            let (mut wake, _) = state
                .signal
                .wait_timeout_while(wake, sleep, |w| !w.pending)
                .unwrap_or_else(|e| e.into_inner());
            wake.pending = false;
            std::mem::take(&mut wake.check_all)
        };
        sleep = round(app, &state, check_all);
        drop(input.take());
    }
}

/// 一轮：查到期的订阅，返回睡多久。开关关着、没有订阅或没登录时不联网，等下一次唤醒。
fn round<R: Runtime>(app: &AppHandle<R>, state: &SubscriptionState, check_all: bool) -> Duration {
    let Ok(epoch) = state.account.request_epoch() else {
        return MAX_SLEEP;
    };
    let Ok(subscriptions) = state.store.list() else {
        return MAX_SLEEP;
    };
    if subscriptions.is_empty() {
        return MAX_SLEEP;
    }
    let backoff = state.store.backoff(SourceId::Pixiv).ok().flatten();
    let now = now_ms();
    let backed_off = |_: SourceId| backoff.is_some_and(|(until, _)| now < until);
    let due: Vec<Subscription> = if check_all && !backed_off(SourceId::Pixiv) {
        subscriptions.clone()
    } else {
        schedule::due(&subscriptions, now, backed_off)
            .into_iter()
            .cloned()
            .collect()
    };
    if !due.is_empty() {
        let _input = crate::tagging::begin_input(app);
        state.cancel.store(false, Ordering::SeqCst);
        state.checking.store(true, Ordering::SeqCst);
        publish(app);
        check_each(app, state, &due, epoch);
        state.checking.store(false, Ordering::SeqCst);
        publish(app);
    }
    let subscriptions = state.store.list().unwrap_or_default();
    let now = now_ms();
    let next = match state.store.backoff(SourceId::Pixiv).ok().flatten() {
        Some((until, _)) if until > now => Some(until),
        _ => schedule::next_due(&subscriptions, now),
    };
    next.map_or(MAX_SLEEP, |at| {
        Duration::from_millis((at - now).max(1_000) as u64).min(MAX_SLEEP)
    })
}

fn check_each<R: Runtime>(
    app: &AppHandle<R>,
    state: &SubscriptionState,
    due: &[Subscription],
    epoch: RequestEpoch,
) {
    let mut source = PixivSource::new(
        state.requests.clone(),
        epoch,
        state.cancel.clone(),
        Priority::Background,
    );
    let destination = Libraries(app.clone());
    for subscription in due {
        if source.validate().is_err() {
            break;
        }
        match check(
            &state.store,
            subscription,
            &mut source,
            &destination,
            &now_ms,
            &state.cancel,
        ) {
            Ok(report) => {
                if report.collected > 0 {
                    publish(app);
                }
            }
            Err(SourceError::RateLimited | SourceError::LoginExpired) => break,
            Err(SourceError::Cancelled) if state.cancel.load(Ordering::SeqCst) => break,
            Err(_) => {}
        }
    }
}

/// 收进资料库：按订阅选的资料库，放在未归类。
struct Libraries<R: Runtime>(AppHandle<R>);

impl<R: Runtime> Destination for Libraries<R> {
    fn import(
        &self,
        library_id: &str,
        page: SubscriptionPage,
        bytes: &[u8],
    ) -> Result<String, String> {
        let destination = SaveDestination {
            library_id: library_id.to_owned(),
            folder_id: None,
        };
        crate::library::with_destination(&self.0, &destination, |library| {
            Ok(library.import_from_subscription(page, bytes)?)
        })
        .map_err(|e| e.to_string())
    }
}

/// Capture the store before queuing work and notify readers only after a successful write.
async fn write_store<T: Send + 'static>(
    app: AppHandle,
    write: impl FnOnce(&Store, &AppHandle) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        let result = write(&store, &app)?;
        publish(&app);
        Ok(result)
    })
    .await
}

fn require<R: Runtime>(app: &AppHandle<R>) -> Result<State<'_, SubscriptionState>, CommandError> {
    app.try_state::<SubscriptionState>().ok_or_else(unavailable)
}

/// 同 [`require`]，订阅开关关着时报已关。
fn require_on<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<State<'_, SubscriptionState>, CommandError> {
    let state = require(app)?;
    if !state.account.enabled() {
        return Err(switched_off());
    }
    Ok(state)
}

/// 订阅记录打不开。
fn unavailable() -> CommandError {
    CommandError::new(
        ErrorKind::SubscriptionsUnavailable,
        "subscription records could not be opened",
    )
}

/// 设置里关掉了订阅功能。
fn switched_off() -> CommandError {
    CommandError::new(
        ErrorKind::SubscriptionsOff,
        "subscriptions are switched off",
    )
}

/// 开关订阅时设置没能保存。
fn settings_not_saved(error: SettingsError) -> CommandError {
    let text = error.to_string();
    CommandError::new(error.into(), text)
}

#[tauri::command]
pub async fn subscription_status(app: AppHandle) -> Result<SubscriptionStatus, CommandError> {
    command(move || {
        let state = require(&app)?;
        Ok(status(&app, &state))
    })
    .await
}

/// 设置里的订阅开关。关掉时取消正在进行的检查，之后不再联网。
#[tauri::command]
pub async fn set_subscriptions_enabled(
    app: AppHandle,
    on: bool,
) -> Result<SubscriptionStatus, CommandError> {
    command(move || {
        require(&app)?;
        let old_login = {
            let shell = app.state::<ShellState>();
            let mut shell = crate::sync::command_lock(&shell.0)?;
            commit_settings(&app, &mut shell.settings, |settings| {
                settings.set_subscriptions(on)
            })
            .map_err(settings_not_saved)?
        };
        old_login.close(&app);
        publish(&app);
        let state = require(&app)?;
        Ok(status(&app, &state))
    })
    .await
}

/// 立即检查全部订阅（退避中仍不查）。
#[tauri::command]
pub async fn subscription_check_now(app: AppHandle) -> Result<(), CommandError> {
    require_on(&app)?.poke(true);
    Ok(())
}

#[tauri::command]
pub async fn subscriptions(app: AppHandle) -> Result<Vec<Subscription>, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || store.list().map_err(CommandError::from)).await
}

/// 每条订阅收进来的图的概况（画师页的卡片用）。安全模式开着时不含成人作品：来源标为成人的，
/// 以及在图库里按有效分级落在安全模式范围内的（与缩略图的放行规则一致）。过滤掉的图不出现在
/// 缩略图里，张数照算。`safe_mode` 与设置里的安全模式有一个开着就按开着过滤。
#[tauri::command]
pub async fn subscription_previews(
    app: AppHandle,
    safe_mode: bool,
) -> Result<Vec<kinshoko_core::subscription::SubscriptionPreview>, CommandError> {
    let store = require(&app)?.store.clone();
    let safe = crate::library::effective_safe_mode(&app, safe_mode).on;
    command(move || {
        let mut previews = store.previews(PREVIEW_IMAGES).map_err(CommandError::from)?;
        if safe {
            for preview in &mut previews {
                preview.images.retain(|i: &PreviewImage| {
                    !i.explicit && crate::library::image_shown(&app, &i.library_id, &i.image_id)
                });
            }
        }
        Ok(previews)
    })
    .await
}

/// 画师打开了订阅页：新图标为已看，入口与托盘上的数量清零。
#[tauri::command]
pub async fn subscription_mark_seen(app: AppHandle) -> Result<(), CommandError> {
    write_store(app, |store, _| store.mark_seen().map_err(Into::into)).await
}

#[cfg(test)]
mod command_event_tests;
#[cfg(test)]
mod startup_tests;
