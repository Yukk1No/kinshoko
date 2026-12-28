//! 订阅名单（#369、#370）：添加、改设置、退订，以及添加前向 pixiv 查画师、读关注。

use std::sync::{Arc, atomic::AtomicBool};

use crate::blocking::command;
use crate::command_error::CommandError;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::subscription::pace::Priority;
use kinshoko_core::subscription::pixiv::directory::ExpectedSubscription;
use kinshoko_core::subscription::pixiv::{Artist, PixivSource, RequestEpoch, artist_id};
use kinshoko_core::subscription::{
    NewSubscription, RANKING_TOPS, SourceError, StoreError, Subscription, SubscriptionLibraryWrite,
    SubscriptionRead,
};
use tauri::{AppHandle, Manager, Runtime};

use super::{SubscriptionState, now_ms, publish, require, require_on};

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
    require_on(app)?
        .account
        .request_epoch()
        .map_err(source_failed)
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
    let worker = app.clone();
    let result = command(move || {
        let result = ask(&mut source, epoch);
        if matches!(
            result,
            Err(SourceError::RateLimited | SourceError::LoginExpired)
        ) {
            let state = worker.state::<SubscriptionState>();
            state.poke(false);
            publish(&worker);
        }
        Ok(result)
    })
    .await?;
    result.map_err(source_failed)
}

/// 写入只用命令开始时绑定的会话。排队后再核对发起者，缺少账号也拒绝写入。
pub(super) async fn write_pixiv<R: Runtime, T: Send + 'static>(
    app: &AppHandle<R>,
    owner_user_id: Option<String>,
    write: impl FnOnce(&mut PixivSource, RequestEpoch) -> Result<T, SourceError> + Send + 'static,
) -> Result<T, CommandError> {
    let directory = require(app)?.directory.clone();
    ask_pixiv(app, move |source, epoch| {
        let owner = owner_user_id.ok_or(SourceError::Cancelled)?;
        directory.check_browse_owner(epoch, &owner)?;
        write(source, epoch)
    })
    .await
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

/// 添加订阅（可以一次几条，例如从关注导入）。已订阅过的对象报错，一条都不加；加好后马上检查。
#[tauri::command]
pub async fn subscription_add(
    app: AppHandle,
    subscriptions: Vec<NewSubscription>,
) -> Result<Vec<Subscription>, CommandError> {
    require_on(&app)?;
    if let Some(new) = subscriptions.iter().find(|new| !new.target.is_valid()) {
        // 界面只给可选的几档，走到这里是界面有错。
        return Err(CommandError::system(format!(
            "unsupported subscription target: {:?}",
            new.target
        )));
    }
    command(move || {
        // 查重与写入在同一个写事务里：两处同时添加同一位画师时只加一条（目录的批量订阅也在同一个连接上）。
        let added = require(&app)?
            .store
            .add_all(subscriptions, now_ms())
            .map_err(|error| match error {
                StoreError::AlreadySubscribed => {
                    CommandError::new(ErrorKind::AlreadySubscribed, "already subscribed")
                }
                error => CommandError::system(error),
            })?;
        require(&app)?.poke(false);
        publish(&app);
        Ok(added)
    })
    .await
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
    command(move || {
        let changed = require(&app)?
            .store
            .set_options(&id, include_explicit, include_manga, top)
            .map_err(CommandError::system)?;
        // 订阅名单与画师目录的读者都重读（目录的版本号已由触发器推进）。
        publish(&app);
        Ok(changed)
    })
    .await
}

fn read_of(expected: &ExpectedSubscription) -> SubscriptionRead {
    SubscriptionRead {
        id: expected.id.clone(),
        library_id: expected.library_id.clone(),
        include_explicit: expected.include_explicit,
        include_manga: expected.include_manga,
    }
}

fn cas_write_failed(error: StoreError) -> CommandError {
    match error {
        StoreError::UnknownSubscription => CommandError::new(
            ErrorKind::SubscriptionUnknown,
            "subscription changed elsewhere",
        ),
        error => CommandError::system(error),
    }
}

/// 把几条订阅以后收进的资料库改成 `library_id`（一起改或都不改）。已收的图这里不动（界面接着调
/// `subscription_move_old` 把能移的移过去），改之前收过的作品不会再收进新库。
#[tauri::command]
pub async fn subscription_set_library(
    app: AppHandle,
    ids: Vec<String>,
    library_id: String,
) -> Result<Vec<Subscription>, CommandError> {
    command(move || {
        let changed = require(&app)?
            .store
            .set_library(&ids, &library_id)
            .map_err(CommandError::system)?;
        publish(&app);
        Ok(changed)
    })
    .await
}

/// 按各自的目标库批量改库：先逐条按调用方读到的资料库与收取范围核对，任一条被别处改过就
/// 一条都不改，报 `subscriptionUnknown`。异质目标库也在同一个事务里完成，撤销批量改库用它。
#[tauri::command]
pub async fn subscription_set_libraries(
    app: AppHandle,
    changes: Vec<SubscriptionLibraryWrite>,
) -> Result<Vec<Subscription>, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        let changed = store
            .set_libraries_matching(&changes)
            .map_err(cas_write_failed)?;
        publish(&app);
        Ok(changed)
    })
    .await
}

/// 退订：删掉这条订阅，已收进图库的图留着。`expected` 给了时只有它仍按调用方读到的样子才删；
/// 资料库或收取范围已被别处改过时不删，报 `subscriptionUnknown`。
#[tauri::command]
pub async fn subscription_remove(
    app: AppHandle,
    id: String,
    expected: Option<ExpectedSubscription>,
) -> Result<(), CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        match expected {
            Some(expected) if expected.id == id => store
                .remove_matching(&read_of(&expected))
                .map_err(cas_write_failed),
            Some(_) => Err(CommandError::system(
                "subscription expectation does not match id",
            )),
            None => store.remove(&id).map_err(CommandError::system),
        }?;
        publish(&app);
        Ok(())
    })
    .await
}
