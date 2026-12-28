//! pixiv 登录窗口（#368）：打开、画师自己关掉或取消、换到会话后关掉，以及退出登录。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use crate::blocking::command;
use crate::command_error::CommandError;
use crate::sync::lock;
use kinshoko_core::subscription::SubscriptionStatus;
use kinshoko_core::subscription::pixiv::{LoginRequest, callback_code};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

use super::{SubscriptionState, publish, require, status, switched_off};

/// 每次登录有自己的窗口名。旧窗口还在等主线程关闭时，新请求也能立即建窗。
pub(super) struct PendingLogin {
    label: String,
    request: LoginRequest,
    captured: AtomicBool,
}

impl PendingLogin {
    fn is_current(self: &Arc<Self>, state: &SubscriptionState) -> bool {
        lock(&state.login)
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, self))
    }

    pub(super) fn clear_if_current(self: &Arc<Self>, state: &SubscriptionState) -> bool {
        lock(&state.login)
            .take_if(|current| Arc::ptr_eq(current, self))
            .is_some()
    }

    pub(super) fn close<R: Runtime>(&self, app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window(&self.label) {
            let _ = window.close();
        }
    }
}

fn destroy_login<R: Runtime>(app: &AppHandle<R>, login: Option<Arc<PendingLogin>>) {
    if let Some(login) = login
        && let Some(window) = app.get_webview_window(&login.label)
    {
        let _ = window.destroy();
    }
}

/// 登录窗口的 WebView2 数据目录：与主窗口分开，退出登录时连同 cookie 一起删掉。
fn login_profile(dir: &Path) -> PathBuf {
    dir.join("pixiv-webview")
}

pub(super) fn prepare_login_profile(dir: &Path) -> std::io::Result<()> {
    let marker = profile_marker(dir);
    match std::fs::symlink_metadata(&marker) {
        Ok(_) => remove_login_profile(dir)?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    Ok(())
}

fn profile_marker(dir: &Path) -> PathBuf {
    dir.join("pixiv-webview.remove")
}

// The app has one Pixiv WebView profile. Never hold the pending-login lock
// across window creation or destruction: window callbacks also take it.
static PROFILE_ACCESS: Mutex<()> = Mutex::new(());

/// 关注记录没删完的记号：退出登录或换号时删别的账号的关注（含非公开关注）没删成，
/// 下次启动、登录或退出登录时再删。
pub(super) fn follow_marker(dir: &Path) -> PathBuf {
    dir.join("pixiv-follow.forget")
}

// Write the retry intent before invalidating the session, so even an
// interrupted logout cannot leave an unmarked profile behind.
fn mark_profile_for_removal(dir: &Path) -> std::io::Result<()> {
    match std::fs::File::create_new(profile_marker(dir)) {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e),
    }
}

fn remove_login_profile(dir: &Path) -> std::io::Result<()> {
    let profile = login_profile(dir);
    match std::fs::symlink_metadata(&profile) {
        Ok(meta) if meta.is_dir() => std::fs::remove_dir_all(&profile)?,
        Ok(_) => return Err(std::io::ErrorKind::NotADirectory.into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
    }
    std::fs::remove_file(profile_marker(dir))
}

/// 打开 pixiv 登录窗口。`title` 是界面按语言给的窗口标题。
#[tauri::command]
pub async fn subscription_login<R: Runtime>(
    app: AppHandle<R>,
    title: String,
) -> Result<(), CommandError> {
    command(move || open_login(app, title)).await
}

fn open_login<R: Runtime>(app: AppHandle<R>, title: String) -> Result<(), CommandError> {
    let state = require(&app)?;
    let _access = lock(&PROFILE_ACCESS);
    let (pending, url) = {
        let mut login = state.login.lock().map_err(CommandError::system)?;
        if !state.account.enabled() {
            return Err(switched_off());
        }
        if let Some(current) = login.as_ref() {
            let label = current.label.clone();
            drop(login);
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.set_focus();
            }
            return Ok(());
        }
        prepare_login_profile(&state.dir).map_err(|error| {
            CommandError::system(format!("pixiv login profile cleanup failed: {error}"))
        })?;
        let request = LoginRequest::new();
        let url = request.url().parse().map_err(CommandError::system)?;
        let pending = Arc::new(PendingLogin {
            label: format!("pixiv-login-{}", uuid::Uuid::new_v4()),
            request,
            captured: AtomicBool::new(false),
        });
        *login = Some(pending.clone());
        (pending, url)
    };
    let handle = app.clone();
    let navigation = pending.clone();
    let window = WebviewWindowBuilder::new(&app, &pending.label, WebviewUrl::External(url))
        .title(title)
        .inner_size(480.0, 760.0)
        .data_directory(login_profile(&state.dir))
        .on_navigation(move |url| {
            let Some(code) = callback_code(url.as_str()) else {
                return true;
            };
            if !navigation.captured.swap(true, Ordering::SeqCst) {
                let app = handle.clone();
                let request = navigation.clone();
                std::thread::spawn(move || finish_login(&app, request, &code));
            }
            false
        })
        .build()
        .inspect_err(|_| {
            pending.clear_if_current(&state);
        })
        .map_err(CommandError::system)?;
    // 画师自己关掉登录窗口：这次登录作废，订阅页回到未登录。已截到 code 的由 finish_login 收尾。
    let handle = app.clone();
    let closed = pending.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed)
            && !closed.captured.load(Ordering::SeqCst)
            && let Some(state) = handle.try_state::<SubscriptionState>()
            && closed.clear_if_current(&state)
        {
            publish(&handle);
        }
    });
    // 建窗必须在锁外。期间已取消或停用时，先前的关窗动作可能没找到它。
    if !pending.is_current(&state) {
        let _ = window.destroy();
        return Ok(());
    }
    publish(&app);
    Ok(())
}

/// 订阅页的“取消”：关掉登录窗口，这次登录作废。
#[tauri::command]
pub async fn subscription_cancel_login<R: Runtime>(
    app: AppHandle<R>,
) -> Result<SubscriptionStatus, CommandError> {
    command(move || {
        let state = require(&app)?;
        let pending = lock(&state.login).take();
        destroy_login(&app, pending);
        publish(&app);
        Ok(status(&app, &state))
    })
    .await
}

/// 用截到的 code 换登录会话，关掉登录窗口，检查线程随即按需开始。
/// 换会话期间画师退出了登录（或又开了一次登录）时，这次的结果作废。
fn finish_login<R: Runtime>(app: &AppHandle<R>, pending: Arc<PendingLogin>, code: &str) {
    let Some(state) = app.try_state::<SubscriptionState>() else {
        return;
    };
    if !pending.is_current(&state) {
        return;
    }
    let result = pending.request.finish(code);
    {
        // 与退出登录同一把锁：核对这次登录仍有效和保存会话之间，退出登录插不进来。
        let mut login = lock(&state.login);
        if login
            .take_if(|current| Arc::ptr_eq(current, &pending))
            .is_none()
        {
            return;
        }
        match result {
            Ok(session) => {
                let user_id = session.account.user_id.clone();
                if let Err(e) = state.account.logged_in(session) {
                    eprintln!("pixiv 登录没能保存：{e}");
                } else if let Err(e) = state
                    .directory
                    .forget_others(Some(&user_id), &follow_marker(&state.dir))
                {
                    // 记号留着，下次启动或登录、退出登录时再删。
                    eprintln!("follow lists of other pixiv accounts were not removed: {e}");
                }
            }
            Err(e) => eprintln!("pixiv 登录没能完成：{e:?}"),
        }
    }
    pending.close(app);
    state.poke(false);
    publish(app);
}

/// 退出登录的几项本地清理都已经独立尝试过；只有一项失败时保留它原来的错误类型，
/// 多项失败时汇成一条不含凭据内容的系统错误。
fn cleanup_result(
    account: std::io::Result<()>,
    forgotten: Result<(), kinshoko_core::subscription::pixiv::directory::DirectoryError>,
    profile: std::io::Result<()>,
    cache_prepare: std::io::Result<()>,
    cache_finish: std::io::Result<()>,
) -> Result<(), CommandError> {
    let mut failures = Vec::new();
    if let Err(e) = account {
        failures.push(format!("pixiv account cleanup failed: {e}"));
    }
    let forgotten_error = forgotten.err();
    if let Some(e) = &forgotten_error {
        failures.push(format!("pixiv follow cleanup failed: {e}"));
    }
    if let Err(e) = profile {
        failures.push(format!("pixiv login profile cleanup failed: {e}"));
    }
    if let Err(e) = cache_prepare {
        failures.push(format!("pixiv image cache purge could not start: {e}"));
    }
    if let Err(e) = cache_finish {
        failures.push(format!("pixiv image cache purge could not finish: {e}"));
    }
    match (failures.len(), forgotten_error) {
        (0, _) => Ok(()),
        (1, Some(e)) => Err(e.into()),
        (1, _) => Err(CommandError::system(failures.into_iter().next().unwrap())),
        (_, _) => Err(CommandError::system(failures.join("; "))),
    }
}

/// 退出 pixiv 登录：删掉本机保存的登录与登录窗口的 cookie，取消正在进行的检查。
pub(super) async fn logout<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<SubscriptionStatus, CommandError> {
    let app = app.clone();
    command(move || {
        let state = require(&app)?;
        let _access = lock(&PROFILE_ACCESS);
        let marker = follow_marker(&state.dir);
        // 先把“全删”合并进记号并落盘，再让退出生效。记号写不下时退出作废：
        // 不能留下上一回换号的 `keep:<账号>`，让重登同号时误保上一代非公开关注。
        state.directory.prepare_forgetting(None, &marker)?;
        mark_profile_for_removal(&state.dir).map_err(CommandError::system)?;
        let (pending, cache_prepare, account_cleanup) = {
            // 作废还在换会话的登录，免得它晚到的结果把登录写回来。
            let mut login = lock(&state.login);
            let pending = login.take();
            let cache_prepare = state.images.prepare_cache_purge();
            let account_cleanup = state.account.log_out();
            (pending, cache_prepare, account_cleanup)
        };
        destroy_login(&app, pending);
        // 退出登录：停下正在进行的检查和正在读的关注名单，删掉本机记着的关注（订阅名单不动）。
        // 登录已经作废，之后开始的请求过不了代次核对，所以停在这里而不是更早。各类清理互相独立：
        // 一类删不掉不能跳过其余清理；最后把失败一起交给界面。关注记录删不掉时留着记号，
        // 下次启动或登录、退出登录时再删。
        state.stop_network();
        let forgotten = state.directory.forget_others(None, &marker);
        let profile_cleanup = remove_login_profile(&state.dir);
        publish(&app);
        let cache_finish = state.images.finish_cache_purge();
        cleanup_result(
            account_cleanup,
            forgotten,
            profile_cleanup,
            cache_prepare,
            cache_finish,
        )?;
        Ok(status(&app, &state))
    })
    .await
}

#[tauri::command]
pub async fn subscription_logout(app: AppHandle) -> Result<SubscriptionStatus, CommandError> {
    logout(&app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preparing_a_login_retries_cookie_cleanup_before_reusing_the_profile() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("pixiv-webview");
        let marker = dir.path().join("pixiv-webview.remove");
        std::fs::create_dir(&profile).unwrap();
        std::fs::write(profile.join("Cookies"), "old").unwrap();
        std::fs::write(&marker, "").unwrap();
        prepare_login_profile(dir.path()).unwrap();
        assert!(!profile.exists());
        assert!(!marker.exists());
    }

    #[test]
    fn cleanup_failure_blocks_login_until_the_old_profile_can_be_removed() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("pixiv-webview");
        std::fs::write(&profile, "not a directory").unwrap();
        mark_profile_for_removal(dir.path()).unwrap();
        assert!(remove_login_profile(dir.path()).is_err());
        assert!(prepare_login_profile(dir.path()).is_err());
        assert!(profile_marker(dir.path()).exists());
        std::fs::remove_file(&profile).unwrap();
        prepare_login_profile(dir.path()).unwrap();
        assert!(!profile_marker(dir.path()).exists());
    }

    #[test]
    fn unmarked_profile_is_preserved_and_a_stuck_marker_blocks_login() {
        let dir = tempfile::tempdir().unwrap();
        let profile = dir.path().join("pixiv-webview");
        std::fs::create_dir(&profile).unwrap();
        std::fs::write(profile.join("Cookies"), "current").unwrap();
        prepare_login_profile(dir.path()).unwrap();
        assert!(profile.join("Cookies").exists());
        std::fs::create_dir(profile_marker(dir.path())).unwrap();
        assert!(prepare_login_profile(dir.path()).is_err());
        assert!(!profile.exists());
    }
}
