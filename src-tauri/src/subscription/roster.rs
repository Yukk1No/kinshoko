//! 订阅名单（#369、#370）：添加、改设置、退订，以及添加前向 pixiv 查画师、读关注。

use std::sync::{Arc, atomic::AtomicBool};

use crate::blocking::command;
use crate::command_error::CommandError;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::subscription::pace::Priority;
use kinshoko_core::subscription::pixiv::{Artist, PixivSource, RequestEpoch, artist_id};
use kinshoko_core::subscription::{
    NewSubscription, RANKING_TOPS, SourceError, StoreError, Subscription,
};
use tauri::{AppHandle, Runtime};

use super::{enabled, now_ms, publish, require, switched_off};

/// 订阅来源的请求没成。
pub(super) fn source_failed(reason: SourceError) -> CommandError {
    CommandError::new(
        ErrorKind::SubscriptionSource {
            reason: reason.clone(),
        },
        format!("pixiv request failed: {reason:?}"),
    )
}

pub(super) fn request_epoch<R: Runtime>(app: &AppHandle<R>) -> Result<RequestEpoch, CommandError> {
    if !enabled(app) {
        return Err(switched_off());
    }
    require(app)?.account.request_epoch().map_err(source_failed)
}

pub(super) async fn ask_pixiv<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    ask: impl FnOnce(&mut PixivSource, RequestEpoch) -> Result<T, SourceError> + Send + 'static,
) -> Result<T, CommandError> {
    let epoch = request_epoch(app)?;
    let state = require(app)?;
    let mut source = PixivSource::new(
        state.requests.clone(),
        epoch,
        Arc::new(AtomicBool::new(false)),
        Priority::Foreground,
    );
    let result = command(move || Ok(ask(&mut source, epoch))).await?;
    if matches!(
        result,
        Err(SourceError::RateLimited | SourceError::LoginExpired)
    ) {
        state.poke(false);
        publish(app);
    }
    result.map_err(source_failed)
}

/// 订阅画师（#369）：从画师主页链接或 ID 找到画师。
#[tauri::command]
pub async fn subscription_find_artist(
    app: AppHandle,
    input: String,
) -> Result<Artist, CommandError> {
    let Some(user_id) = artist_id(&input) else {
        return Err(CommandError::new(
            ErrorKind::ArtistUnrecognized,
            "not a pixiv artist link or id",
        ));
    };
    ask_pixiv(&app, move |source, _| source.artist(&user_id))
        .await?
        .ok_or_else(|| CommandError::new(ErrorKind::ArtistNotFound, "no such pixiv artist"))
}

/// 登录账号在 pixiv 上关注的画师（#369 从 pixiv 关注导入）。
#[tauri::command]
pub async fn subscription_following(app: AppHandle) -> Result<Vec<Artist>, CommandError> {
    ask_pixiv(&app, |source, _| source.following()).await
}

/// 添加订阅（可以一次几条，例如从关注导入）。已订阅过的对象报错，一条都不加；加好后马上检查。
#[tauri::command]
pub async fn subscription_add(
    app: AppHandle,
    subscriptions: Vec<NewSubscription>,
) -> Result<Vec<Subscription>, CommandError> {
    let state = require(&app)?;
    if !enabled(&app) {
        return Err(switched_off());
    }
    if let Some(new) = subscriptions.iter().find(|new| !new.target.is_valid()) {
        // 界面只给可选的几档，走到这里是界面有错。
        return Err(CommandError::system(format!(
            "unsupported subscription target: {:?}",
            new.target
        )));
    }
    // 查重与写入在同一个写事务里：两处同时添加同一位画师时只加一条（目录的批量订阅也在同一个连接上）。
    let added = state
        .store
        .add_all(subscriptions, now_ms())
        .map_err(|error| match error {
            StoreError::AlreadySubscribed => {
                CommandError::new(ErrorKind::AlreadySubscribed, "already subscribed")
            }
            error => CommandError::system(error),
        })?;
    state.poke(false);
    publish(&app);
    Ok(added)
}

/// 改一条订阅收不收漫画与成人作品；榜单还可以改名次（`top`）。
#[tauri::command]
pub async fn subscription_set_options<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    include_explicit: bool,
    include_manga: bool,
    top: Option<u32>,
) -> Result<Subscription, CommandError> {
    if top.is_some_and(|top| !RANKING_TOPS.contains(&top)) {
        return Err(CommandError::system(format!(
            "unsupported ranking top: {top:?}"
        )));
    }
    let changed = require(&app)?
        .store
        .set_options(&id, include_explicit, include_manga, top)
        .map_err(CommandError::system)?;
    // 订阅名单与画师目录的读者都重读（目录的版本号已由触发器推进）。
    publish(&app);
    Ok(changed)
}

/// 把几条订阅以后收进的资料库改成 `library_id`（一起改或都不改）。已收的图这里不动（界面接着调
/// `subscription_move_old` 把能移的移过去），改之前收过的作品不会再收进新库。
#[tauri::command]
pub async fn subscription_set_library(
    app: AppHandle,
    ids: Vec<String>,
    library_id: String,
) -> Result<Vec<Subscription>, CommandError> {
    let changed = require(&app)?
        .store
        .set_library(&ids, &library_id)
        .map_err(CommandError::system)?;
    publish(&app);
    Ok(changed)
}

/// 退订：删掉这条订阅，已收进图库的图留着。
#[tauri::command]
pub async fn subscription_remove(app: AppHandle, id: String) -> Result<(), CommandError> {
    require(&app)?
        .store
        .remove(&id)
        .map_err(CommandError::system)?;
    publish(&app);
    Ok(())
}
