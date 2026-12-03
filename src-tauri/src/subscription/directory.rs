//! 统一画师目录的命令：读目录只读本地；读关注名单在后台线程里逐页读，每页推一次目录版本号；
//! 订阅与退订一批画师。领域逻辑在 `kinshoko_core::subscription::pixiv::directory`。

use kinshoko_core::subscription::SourceError;
use kinshoko_core::subscription::pace::Priority;
use kinshoko_core::subscription::pixiv::directory::{
    ArtistDirectorySnapshot, DesiredArtist, DirectoryIntent, DirectorySync, Run,
};
use kinshoko_core::subscription::pixiv::{PixivSource, RequestEpoch};
use tauri::{AppHandle, Manager};

use crate::app_notice::{AppNotice, publish as publish_notice};
use crate::blocking::command;
use crate::command_error::CommandError;

use super::roster::request_epoch;
use super::{SubscriptionState, now_ms, publish, require};

/// 把这次登录的目录版本号推给界面（`artist-directory`）。换过号、没登录或订阅功能关着时不推，
/// 所以旧账号晚到的一页不会通知新账号的界面。
pub(super) fn publish_directory(app: &AppHandle, state: &SubscriptionState, epoch: RequestEpoch) {
    if let Ok(change) = state.directory.change(epoch) {
        publish_notice(app, AppNotice::ArtistDirectoryChanged(change));
    }
}

/// 读目录：关注名单与本机画师订阅的并集，只读本地，不联网。`safe_mode` 是界面的视角，
/// 与设置里的安全模式取并集。
#[tauri::command]
pub async fn artist_directory_read(
    app: AppHandle,
    safe_mode: bool,
) -> Result<ArtistDirectorySnapshot, CommandError> {
    let epoch = request_epoch(&app)?;
    let directory = require(&app)?.directory.clone();
    let mode = crate::library::effective_safe_mode(&app, safe_mode);
    command(move || Ok(directory.read(epoch, mode)?)).await
}

/// 读关注名单的意图：打开目录（`ensureFresh`）、完整核对（`full`）或取消一轮（`cancel`）。
/// 同一次登录已有一轮在读时加入它。进度经 `artist-directory` 推送。
#[tauri::command]
pub async fn artist_directory_sync(
    app: AppHandle,
    intent: DirectoryIntent,
) -> Result<DirectorySync, CommandError> {
    let epoch = request_epoch(&app)?;
    let state = require(&app)?;
    let directory = state.directory.clone();
    let (sync, run) = command(move || Ok(directory.start(epoch, intent, now_ms())?)).await?;
    let launched = run.map_or(Ok(()), |run| launch(&app, &state, run));
    publish_directory(&app, &state, epoch);
    launched?;
    Ok(sync)
}

/// 在后台线程里读完这一轮。请求与检查线程共用节拍与退避；取消开关交给来源，等节拍时也能停下。
/// 建不了线程时按这一轮的代号收尾（读状态不再显示在读，版本号加一），并把失败交回调用方。
fn launch(app: &AppHandle, state: &SubscriptionState, run: Run) -> Result<(), CommandError> {
    let worker = app.clone();
    let held = run.clone();
    let spawned = std::thread::Builder::new()
        .name("pixiv-following".into())
        .spawn(move || {
            let state = worker.state::<SubscriptionState>();
            let epoch = run.epoch();
            let mut source = PixivSource::new(
                state.requests.clone(),
                epoch,
                run.cancel_flag(),
                Priority::Background,
            );
            let changed = || publish_directory(&worker, &state, epoch);
            state
                .directory
                .synchronize(run, &mut source, now_ms, changed);
            // 限流或登录失效时，订阅状态（退避时间、登录）也要更新。
            publish(&worker);
        });
    spawned.map(drop).map_err(|error| {
        state.directory.abort(&held, SourceError::Cancelled);
        CommandError::system(format!("pixiv following reader could not start: {error}"))
    })
}

/// 让这些画师成为要的订阅状态，一个写事务做完一批或一条都不做。界面读到的订阅已经被别处改过时
/// 报 `subscriptionUnknown` 或 `alreadySubscribed`，不覆盖。返回同一个事务里读到的目录。
#[tauri::command]
pub async fn artist_subscriptions_set(
    app: AppHandle,
    desired: Vec<DesiredArtist>,
    safe_mode: bool,
) -> Result<ArtistDirectorySnapshot, CommandError> {
    let epoch = request_epoch(&app)?;
    let state = require(&app)?;
    let directory = state.directory.clone();
    let mode = crate::library::effective_safe_mode(&app, safe_mode);
    let snapshot =
        command(move || Ok(directory.set_subscriptions(epoch, mode, desired, now_ms())?)).await?;
    // 新订阅马上检查；订阅名单与目录的读者都重读。
    state.poke(false);
    publish(&app);
    Ok(snapshot)
}
