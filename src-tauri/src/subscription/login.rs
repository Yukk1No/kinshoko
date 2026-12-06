//! pixiv 登录窗口（#368）：打开、画师自己关掉或取消、换到会话后关掉，以及退出登录。

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::blocking::command;
use crate::command_error::CommandError;
use crate::sync::lock;
use kinshoko_core::subscription::SubscriptionStatus;
use kinshoko_core::subscription::pixiv::{LoginRequest, callback_code};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

use super::{SubscriptionState, enabled, publish, require, status, switched_off};

pub(super) const LOGIN_WINDOW: &str = "pixiv-login";

/// 登录窗口的 WebView2 数据目录：与主窗口分开，退出登录时连同 cookie 一起删掉。
fn login_profile(dir: &Path) -> PathBuf {
    dir.join("pixiv-webview")
}

/// 关注记录没删完的记号：退出登录或换号时删别的账号的关注（含非公开关注）没删成，
/// 下次启动、登录或退出登录时再删。
pub(super) fn follow_marker(dir: &Path) -> PathBuf {
    dir.join("pixiv-follow.forget")
}

/// 删登录窗口的数据目录；还被占用（窗口刚关）时留个记号，下次启动再删。
/// 返回删除是否成功；调用方不能因为别处的清理失败而跳过这一步。
pub(super) fn remove_login_profile(dir: &Path) -> std::io::Result<()> {
    let profile = login_profile(dir);
    let marker = dir.join("pixiv-webview.remove");
    let removed = match std::fs::remove_dir_all(&profile) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    };
    match removed {
        Ok(()) => match std::fs::remove_file(&marker) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        },
        Err(e) => {
            if let Err(marker_error) = std::fs::write(&marker, b"") {
                return Err(std::io::Error::other(format!(
                    "{e}; cleanup retry marker could not be written: {marker_error}"
                )));
            }
            Err(e)
        }
    }
}
/// 打开 pixiv 登录窗口。`title` 是界面按语言给的窗口标题。
#[tauri::command]
pub async fn subscription_login(app: AppHandle, title: String) -> Result<(), CommandError> {
    let state = require(&app)?;
    if !enabled(&app) {
        return Err(switched_off());
    }
    if let Some(window) = app.get_webview_window(LOGIN_WINDOW) {
        let _ = window.set_focus();
        return Ok(());
    }
    let request = Arc::new(LoginRequest::new());
    *state.login.lock().map_err(CommandError::system)? = Some(request.clone());
    let url = request.url().parse().map_err(CommandError::system)?;
    let handle = app.clone();
    let captured = Arc::new(AtomicBool::new(false));
    let closed = (app.clone(), request.clone(), captured.clone());
    let window = WebviewWindowBuilder::new(&app, LOGIN_WINDOW, WebviewUrl::External(url))
        .title(title)
        .inner_size(480.0, 760.0)
        .data_directory(login_profile(&state.dir))
        .on_navigation(move |url| {
            let Some(code) = callback_code(url.as_str()) else {
                return true;
            };
            if !captured.swap(true, Ordering::SeqCst) {
                let app = handle.clone();
                let request = request.clone();
                std::thread::spawn(move || finish_login(&app, request, &code));
            }
            false
        })
        .build()
        .map_err(CommandError::system)?;
    // 画师自己关掉登录窗口：这次登录作废，订阅页回到未登录。已截到 code 的由 finish_login 收尾。
    window.on_window_event(move |event| {
        if !matches!(event, tauri::WindowEvent::Destroyed) || closed.2.load(Ordering::SeqCst) {
            return;
        }
        let (app, request, _) = &closed;
        if let Some(state) = app.try_state::<SubscriptionState>() {
            let mut login = lock(&state.login);
            if login
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, request))
            {
                *login = None;
            }
        }
        publish(app);
    });
    command(move || {
        publish(&app);
        Ok(())
    })
    .await
}

/// 订阅页的“取消”：关掉登录窗口，这次登录作废。
#[tauri::command]
pub async fn subscription_cancel_login(app: AppHandle) -> Result<SubscriptionStatus, CommandError> {
    command(move || {
        let state = require(&app)?;
        lock(&state.login).take();
        if let Some(window) = app.get_webview_window(LOGIN_WINDOW) {
            let _ = window.destroy();
        }
        publish(&app);
        Ok(status(&app, &state))
    })
    .await
}

/// 用截到的 code 换登录会话，关掉登录窗口，检查线程随即按需开始。
/// 换会话期间画师退出了登录（或又开了一次登录）时，这次的结果作废。
fn finish_login(app: &AppHandle, request: Arc<LoginRequest>, code: &str) {
    let Some(state) = app.try_state::<SubscriptionState>() else {
        return;
    };
    let result = request.finish(code);
    {
        // 与退出登录同一把锁：核对这次登录仍有效和保存会话之间，退出登录插不进来。
        let mut login = lock(&state.login);
        if !login
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &request))
        {
            return;
        }
        *login = None;
        // 只关这次登录的窗口：作废后新开的登录窗口不受影响。
        if let Some(window) = app.get_webview_window(LOGIN_WINDOW) {
            let _ = window.close();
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
        let marker = follow_marker(&state.dir);
        // 先把“全删”合并进记号并落盘，再让退出生效。记号写不下时退出作废：
        // 不能留下上一回换号的 `keep:<账号>`，让重登同号时误保上一代非公开关注。
        state.directory.prepare_forgetting(None, &marker)?;
        state.cancel.store(true, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window(LOGIN_WINDOW) {
            let _ = window.destroy();
        }
        let (cache_prepare, account_cleanup) = {
            // 作废还在换会话的登录，免得它晚到的结果把登录写回来。
            let mut login = lock(&state.login);
            *login = None;
            let cache_prepare = state.images.prepare_cache_purge();
            let account_cleanup = state.account.log_out();
            (cache_prepare, account_cleanup)
        };
        // 退出登录：停下正在读的关注名单，删掉本机记着的关注（订阅名单不动）。各类清理互相独立：
        // 一类删不掉不能跳过其余清理；最后把失败一起交给界面。关注记录删不掉时留着记号，
        // 下次启动或登录、退出登录时再删。
        state.directory.cancel_all();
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
