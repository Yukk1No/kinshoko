//! 统一画师目录的命令：读目录只读本地；读关注名单在后台线程里逐页读，每页推一次目录版本号；
//! 订阅与退订一批画师。领域逻辑在 `kinshoko_core::subscription::pixiv::directory`。

use kinshoko_core::subscription::SourceError;
use kinshoko_core::subscription::pace::Priority;
use std::sync::Arc;

use kinshoko_core::subscription::pixiv::directory::{
    ArtistDirectory, ArtistDirectorySnapshot, ArtistSubscriptionsReceipt, DesiredArtist,
    DirectoryIntent, DirectorySync, Run,
};
use kinshoko_core::subscription::pixiv::{PixivSource, ProfilesCommitted, RequestEpoch};
use tauri::{AppHandle, Manager, Runtime};

use crate::app_notice::{AppNotice, publish as publish_notice};
use crate::blocking::command;
use crate::command_error::CommandError;

use super::roster::request_epoch;
use super::{SubscriptionState, now_ms, publish, require};

/// 把这次登录的目录版本号推给界面（`artist-directory`）。换过号、没登录或订阅功能关着时不推，
/// 所以旧账号晚到的一页不会通知新账号的界面。
pub(super) fn publish_directory<R: Runtime>(
    app: &AppHandle<R>,
    directory: &ArtistDirectory,
    epoch: RequestEpoch,
) {
    if let Ok(change) = directory.change(epoch) {
        publish_notice(app, AppNotice::ArtistDirectoryChanged(change));
    }
}

/// 交给 pixiv 请求的资料落盘通知：画师资料（名字、头像）异步写进库、目录版本号变了之后，
/// 推这次登录的目录版本号。读资料的命令返回时资料还没写进去，所以不在命令里推。
pub(super) fn profiles_committed<R: Runtime>(
    app: AppHandle<R>,
    directory: Arc<ArtistDirectory>,
) -> ProfilesCommitted {
    Arc::new(move |epoch| publish_directory(&app, &directory, epoch))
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
    let directory = require(&app)?.directory.clone();
    command(move || {
        let state = require(&app)?;
        let (sync, run) = directory.start(epoch, intent, now_ms())?;
        let launched = run.map_or(Ok(()), |run| launch(&app, &state, run));
        publish_directory(&app, &state.directory, epoch);
        launched?;
        Ok(sync)
    })
    .await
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
            let changed = || publish_directory(&worker, &state.directory, epoch);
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
/// 报 `subscriptionUnknown` 或 `alreadySubscribed`，不覆盖。返回同一个事务里读到的回执。
#[tauri::command]
pub async fn artist_subscriptions_set(
    app: AppHandle,
    desired: Vec<DesiredArtist>,
    safe_mode: bool,
) -> Result<ArtistSubscriptionsReceipt, CommandError> {
    let epoch = request_epoch(&app)?;
    let directory = require(&app)?.directory.clone();
    let mode = crate::library::effective_safe_mode(&app, safe_mode);
    command(move || {
        let receipt = directory.set_subscriptions(epoch, mode, desired, now_ms())?;
        // 新订阅马上检查；订阅名单与目录的读者都重读。
        require(&app)?.poke(false);
        publish(&app);
        Ok(receipt)
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::time::Duration;

    use kinshoko_core::subscription::Store;
    use kinshoko_core::subscription::pixiv::PixivAccount;
    use serde_json::{Value, json};
    use tauri::Listener;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;
    use crate::app_notice::AppNotices;
    use crate::window_events::on_notice;

    /// 资料线程落盘后的通知经应用外壳变成界面收到的 `artist-directory`，带着这次登录的账号与
    /// 落盘后的版本号；换过一次登录（这里是关掉又打开订阅功能）之后晚到的旧通知不推。
    /// 去掉 `profiles_committed` 里的推送，这条就失败。
    #[test]
    fn a_committed_profile_reaches_the_interface_as_an_artist_directory_event() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("pixiv-account.json"),
            json!({
                "refreshToken": "unused", "account": {
                    "userId": "1", "name": "Tester", "explicitAllowed": false, "avatar": ""
                }
            })
            .to_string(),
        )
        .unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let account = Arc::new(PixivAccount::open(dir.path(), true));
        let directory = Arc::new(ArtistDirectory::new(store, account.clone()));
        let app = mock_builder()
            .manage(AppNotices::<MockRuntime>::new(vec![on_notice]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let handle = app.handle().clone();
        let (sender, events) = mpsc::channel();
        handle.listen("artist-directory", move |event| {
            let value = serde_json::from_str::<Value>(event.payload()).unwrap();
            sender.send(value).unwrap();
        });
        let committed = profiles_committed(handle, directory.clone());

        let epoch = account.request_epoch().unwrap();
        let revision = directory.change(epoch).unwrap().revision;
        committed(epoch);
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)).unwrap(),
            json!({ "ownerUserId": "1", "revision": revision })
        );

        account.set_enabled(false);
        account.set_enabled(true);
        let fresh = account.request_epoch().unwrap();
        assert_ne!(fresh, epoch);
        committed(epoch);
        committed(fresh);
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)).unwrap(),
            json!({ "ownerUserId": "1", "revision": revision })
        );
        assert!(events.try_recv().is_err());
    }

    /// 启动时交给 pixiv 请求的就是上面测过的这一个通知，不是空的。
    #[test]
    fn startup_hands_the_profile_notice_to_pixiv_requests() {
        let manage = include_str!("mod.rs");
        assert!(manage.contains("directory::profiles_committed(app.clone(), directory.clone())"));
    }
}
