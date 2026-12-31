//! 自动更新（#70）：Tauri updater 从 GitHub Releases 的 `latest.json` 检查新版本，下载安装包、
//! 用 `tauri.conf.json` 里的公钥校验签名，再以 NSIS 被动模式安装并重启。
//! 入口按画师的更新通道选（#204）：正式版通道读 GitHub latest，测试版通道读 `channel-beta` Release。
//!
//! 私有阶段只用安装包手动更新。公开阶段必须明确声明原仓库已公开，并有原仓库入口与更新公钥。
//! 签名私钥只在 GitHub 仓库的 Actions secret 里，不进仓库（见 docs/validation/release-checklist.md）。

use crate::app_notice::{AppNotice, publish};
use crate::command_error::CommandError;
use kinshoko_core::tagging::Tagging;
use std::fmt;
use std::time::Duration;

use kinshoko_core::{
    SettingsError, ShellSettingsView, UpdateChannel, UpdatePolicy, UpdateProgress, UpdateStatus,
    UpdateUnavailable, offers_update,
};
use tauri::{AppHandle, Manager, Runtime, State, Url};
use tauri_plugin_updater::{Update, UpdaterBuilder, UpdaterExt as _};

use flow::{CheckResult, InstallRefused, UpdateFlow};

pub struct UpdaterState {
    flow: UpdateFlow<Update>,
}

impl UpdaterState {
    pub fn new<R: Runtime>(app: &AppHandle<R>) -> Self {
        UpdaterState {
            flow: UpdateFlow::new(update_policy(app).initial_status()),
        }
    }
}

/// 更新命令被拒绝或失败的原因；交给界面时转成错误代码（见 `command_error`）。
#[derive(Debug)]
pub(crate) enum UpdateRejection {
    /// 构建条件不允许自动更新。
    Unavailable(UpdateUnavailable),
    /// 已经有一次安装在下载。
    Installing,
    /// 没有查到可以安装的更新。
    NotPending,
    SignatureInvalid,
    InstallFailed,
    /// 更新通道没有存进设置。
    Settings(SettingsError),
}

// 不上界面：界面按错误代码取文案，这里的说明只进日志
impl fmt::Display for UpdateRejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unavailable(reason) => reason.fmt(f),
            Self::Installing => f.write_str("正在下载更新，请等这次完成。"),
            Self::NotPending => f.write_str("没有可以安装的更新，请先检查更新。"),
            Self::SignatureInvalid => f.write_str("更新包签名不对，已放弃安装。"),
            Self::InstallFailed => f.write_str("下载或安装更新失败，请稍后重试。"),
            Self::Settings(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for UpdateRejection {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Unavailable(reason) => Some(reason),
            Self::Settings(error) => Some(error),
            _ => None,
        }
    }
}

/// 每个动作读取当前构建条件；阶段配置与插件的签名、下载配置共用一个入口。
fn update_policy<R: Runtime>(app: &AppHandle<R>) -> UpdatePolicy {
    let updater = app.config().plugins.0.get("updater");
    let stage = updater
        .and_then(|u| u.get("releaseStage"))
        .map(|s| s.as_str().unwrap_or_default());
    let pubkey = updater
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str());
    let endpoints = updater
        .and_then(|u| u.get("endpoints"))
        .and_then(|e| e.as_array())
        .map(|e| {
            e.iter()
                .map(|url| url.as_str().unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    UpdatePolicy::for_build(stage, pubkey, &endpoints)
}
/// 上次检查的结果；还没检查过时为 `unchecked`。
#[tauri::command]
pub async fn update_status(state: State<'_, UpdaterState>) -> Result<UpdateStatus, CommandError> {
    Ok(state.flow.status())
}

struct UpdateTimeouts {
    connect: Duration,
    check: Duration,
    read_idle: Duration,
}

const TIMEOUTS: UpdateTimeouts = UpdateTimeouts {
    connect: Duration::from_secs(10),
    check: Duration::from_secs(30),
    read_idle: Duration::from_secs(60),
};

// In 2.13.1 check() creates an Update with timeout: None. Both clients
// inherit configure_client, so a progressing download has no total deadline.
fn with_timeouts(builder: UpdaterBuilder, timeouts: UpdateTimeouts) -> UpdaterBuilder {
    builder
        .timeout(timeouts.check)
        .configure_client(move |client| {
            client
                .connect_timeout(timeouts.connect)
                .read_timeout(timeouts.read_idle)
        })
}

/// 向 GitHub Releases 检查新版本。
#[tauri::command]
pub async fn check_update(
    app: AppHandle,
    state: State<'_, UpdaterState>,
) -> Result<UpdateStatus, CommandError> {
    let policy = update_policy(&app);
    if policy.require_automatic().is_err() {
        return Ok(state.flow.disable(policy.initial_status()));
    }
    let ticket = state.flow.begin_check();
    let channel = update_channel(&app)?;
    // 安装程序会直接结束本进程，不能依赖 RunEvent::Exit。
    let exiting = app.clone();
    let checked = match with_timeouts(app.updater_builder(), TIMEOUTS)
        .endpoints(vec![
            Url::parse(channel.endpoint()).expect("通道入口是固定的合法地址"),
        ])
        .map(|builder| {
            builder
                .version_comparator(|current, release| offers_update(&current, &release.version))
                .on_before_exit(move || {
                    crate::library::stop_palettes(&exiting);
                    crate::tagging::with_tagging(&exiting, Tagging::stop_for_install);
                    crate::desktop::DesktopState::finish_pins(&exiting);
                    crate::shell::observe_main_window(&exiting, true);
                    exiting
                        .state::<crate::backup::BackupState>()
                        .before_install_exit();
                })
                .build()
        }) {
        Ok(Ok(updater)) => updater.check().await,
        Ok(Err(e)) | Err(e) => Err(e),
    };
    let result = match checked {
        Ok(Some(update)) => {
            let version = update.version.clone();
            let notes = update.body.clone().filter(|b| !b.trim().is_empty());
            CheckResult::Available {
                update,
                version,
                notes,
            }
        }
        Ok(None) => CheckResult::UpToDate,
        Err(e) => {
            crate::run_log::warn("检查更新失败", &e);
            CheckResult::Failed
        }
    };
    Ok(state.flow.complete_check(ticket, result))
}

fn update_channel(app: &AppHandle) -> Result<UpdateChannel, CommandError> {
    let shell = app.state::<crate::shell::ShellState>();
    let shell = crate::sync::command_lock(&shell.0)?;
    Ok(shell.settings.update_channel())
}

/// 换更新通道（#204）。上一次检查的结果属于原来的通道，作废；界面随后按新通道重新检查。
/// 切回正式版通道不降级：只有比已装版本新的版本才算更新（见 [`offers_update`]）。
#[tauri::command]
pub async fn set_update_channel(
    app: AppHandle,
    shell: State<'_, crate::shell::ShellState>,
    channel: UpdateChannel,
) -> Result<ShellSettingsView, CommandError> {
    let view = {
        let mut shell = crate::sync::command_lock(&shell.0)?;
        shell
            .settings
            .set_update_channel(channel)
            .map_err(UpdateRejection::Settings)?;
        shell.view()
    };
    channel_changed(&app);
    Ok(view)
}

/// 通道可能变了（设置页切换、恢复程序设置）：作废进行中的检查和已查到的更新，状态回到未检查，
/// 并通知主窗口收起更新提示。
pub fn channel_changed<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<UpdaterState>() {
        state
            .flow
            .channel_changed(update_policy(app).initial_status());
    }
    publish(app, AppNotice::UpdateChannelChanged);
}

/// 下载并安装已检查到的新版本。`version` 是画师确认的版本，此刻查到的已不是它时拒绝。
/// 成功时安装程序接管，本进程退出、装好后重新启动。
#[tauri::command]
pub async fn install_update<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, UpdaterState>,
    version: String,
) -> Result<(), CommandError> {
    let _operation = app.state::<crate::backup::BackupState>().begin_install()?;
    Ok(install_pending(&app, &state, &version).await?)
}

async fn install_pending<R: Runtime>(
    app: &AppHandle<R>,
    state: &UpdaterState,
    version: &str,
) -> Result<(), UpdateRejection> {
    let policy = update_policy(app);
    if let Err(reason) = policy.require_automatic() {
        state.flow.disable(policy.initial_status());
        return Err(UpdateRejection::Unavailable(reason));
    }
    let claim = state
        .flow
        .begin_install(version)
        .map_err(|refused| match refused {
            InstallRefused::Installing => UpdateRejection::Installing,
            InstallRefused::NotPending => UpdateRejection::NotPending,
        })?;
    let mut downloaded = 0u64;
    let progress_app = app.clone();
    let result = claim
        .update()
        .download_and_install(
            move |chunk, total| {
                downloaded += chunk as u64;
                publish(
                    &progress_app,
                    AppNotice::UpdateProgress(UpdateProgress { downloaded, total }),
                );
            },
            || {},
        )
        .await;
    // 走到这里说明没有交给安装程序（Windows 上安装成功时进程已退出）。
    crate::tagging::with_tagging(app, Tagging::install_failed);
    match result {
        Ok(()) => Ok(()),
        Err(e) => {
            crate::run_log::error("安装更新失败", &e);
            use tauri_plugin_updater::Error as E;
            Err(match e {
                E::Minisign(_)
                | E::SignatureUtf8(_)
                | E::Base64(_)
                | E::SignedVersionMismatch { .. }
                | E::MissingSignedVersion => UpdateRejection::SignatureInvalid,
                _ => UpdateRejection::InstallFailed,
            })
        }
    }
}

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry, tauri_plugin_updater::Config> {
    tauri_plugin_updater::Builder::new().build()
}

pub fn manage(app: &AppHandle) {
    app.manage(UpdaterState::new(app));
}

mod flow;

#[cfg(test)]
mod tests;
