//! 应用内浏览（#461）：读 pixiv 上的作品流、按名字找画师、`pximg` 协议转发 pixiv 图片，
//! 以及把挑中的作品收进资料库。界面还没接上，现有订阅页不变。

use crate::blocking::command;
use crate::command_error::CommandError;
use kinshoko_core::library::{ImageEdit, SaveDestination, SubscriptionPage};
use kinshoko_core::subscription::pixiv::{
    Artist, ArtistsPage, Feed, IMAGE_HOST, Image, PixivWork, WorksPage,
};
use kinshoko_core::subscription::{
    CollectSelection, Destination, HandReport, ImageArtistRequest, Received, Resolution,
    ResolveError, ResolveTarget, SourceError, SourceId, WorkPages, collect_by_hand,
};
use tauri::http::{Response, StatusCode, header};
use tauri::{AppHandle, Manager, Runtime};

use super::roster::{ask_pixiv, request_epoch, source_failed, write_pixiv};
use super::{SubscriptionState, now_ms, publish, require};

/// 作品流的一页。`next` 为空时读第一页，否则原样交回上一页给的 `next`。
#[tauri::command]
pub async fn subscription_browse(
    app: AppHandle,
    feed: Feed,
    next: Option<String>,
    owner_user_id: Option<String>,
    safe_mode: Option<bool>,
    cache_only: Option<bool>,
) -> Result<WorksPage, CommandError> {
    let Some(owner) = owner_user_id else {
        return ask_pixiv(&app, move |source, _| source.browse(&feed, next.as_deref())).await;
    };
    let epoch = request_epoch(&app)?;
    let directory = require(&app)?.directory.clone();
    let grant = crate::library::workspace_session(&app).grant();
    let safe = safe_mode.unwrap_or(true);
    if grant.on() && !safe {
        return Err(source_failed(SourceError::Cancelled));
    }
    if cache_only == Some(true) {
        return command(move || {
            let page = directory.first_page(epoch, &owner, safe, &feed)?;
            crate::library::workspace_session(&app)
                .visibility()
                .confirm(&grant)
                .map_err(kinshoko_core::library::Error::from)?;
            directory
                .check_browse_owner(epoch, &owner)
                .map_err(source_failed)?;
            Ok(page.unwrap_or(WorksPage {
                works: vec![],
                next: None,
            }))
        })
        .await;
    }
    let first = next.is_none();
    let query = feed.clone();
    let current_owner = owner.clone();
    let current_directory = directory.clone();
    let page = ask_pixiv(&app, move |source, current| {
        if current != epoch {
            return Err(SourceError::Cancelled);
        }
        current_directory.check_browse_owner(epoch, &current_owner)?;
        source.browse(&query, next.as_deref())
    })
    .await?;
    command(move || {
        let permit = crate::library::workspace_session(&app).visibility();
        permit
            .confirm(&grant)
            .map_err(kinshoko_core::library::Error::from)?;
        if first && let Err(error) = directory.save_first_page(epoch, &owner, safe, &feed, &page) {
            eprintln!("pixiv first page was not saved: {error}");
        }
        directory
            .check_browse_owner(epoch, &owner)
            .map_err(source_failed)?;
        Ok(page)
    })
    .await
}

#[tauri::command]
pub async fn subscription_resolve_image_artist<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_id: String,
    expected_work_id: String,
    owner_user_id: String,
    safe_mode: bool,
) -> Result<Option<Artist>, CommandError> {
    let epoch = request_epoch(&app)?;
    let state = require(&app)?;
    let directory = state.directory.clone();
    directory
        .check_browse_owner(epoch, &owner_user_id)
        .map_err(source_failed)?;
    let store = state.store.clone();
    let worker = app.clone();
    ask_pixiv(&app, move |source, current| {
        if current != epoch {
            return Err(SourceError::Cancelled);
        }
        store.resolve_image_artist(
            crate::library::workspace_session(&worker),
            ImageArtistRequest {
                library_id: &library_id,
                image_id: &image_id,
                expected_work_id: &expected_work_id,
                safe_mode,
            },
            || directory.check_browse_owner(epoch, &owner_user_id),
            |work| source.work(work),
        )
    })
    .await?
    .map_err(|error| match error {
        ResolveError::Store(error) => error.into(),
        ResolveError::Workspace(error) => error.into(),
    })
}

/// 按 ID 读一个作品：搜索框认出作品链接或数字 ID 时直接打开。找不到时报 `subscriptionSource`（pixiv 的 404）。
#[tauri::command]
pub async fn subscription_work(
    app: AppHandle,
    illust_id: String,
) -> Result<Option<PixivWork>, CommandError> {
    ask_pixiv(&app, move |source, _| source.work(&illust_id)).await
}

/// 按名字找画师的一页。
#[tauri::command]
pub async fn subscription_search_artists(
    app: AppHandle,
    word: String,
    next: Option<String>,
) -> Result<ArtistsPage, CommandError> {
    ask_pixiv(&app, move |source, _| {
        source.search_artists(&word, next.as_deref())
    })
    .await
}

/// pixiv 收藏或取消收藏一个作品（#461 第 5 步）。`private` 只在收藏时有用。取消收藏不动资料库里的图。
#[tauri::command]
pub async fn subscription_set_bookmark<R: Runtime>(
    app: AppHandle<R>,
    illust_id: String,
    on: bool,
    private: bool,
    owner_user_id: Option<String>,
) -> Result<(), CommandError> {
    write_pixiv(&app, owner_user_id, move |source, _| {
        source.set_bookmark(&illust_id, on, private)
    })
    .await
}

/// 在 pixiv 上关注或取消关注一位画师（#461 第 5 步）。只写 pixiv，不增删订阅。写成功后记进画师目录，
/// 比它早开始的关注名单读取不能盖掉它；记不进时不算失败（pixiv 上已经写好了）。
#[tauri::command]
pub async fn subscription_set_follow<R: Runtime>(
    app: AppHandle<R>,
    user_id: String,
    on: bool,
    private: bool,
    owner_user_id: Option<String>,
) -> Result<(), CommandError> {
    let handle = app.clone();
    let epoch = write_pixiv(&app, owner_user_id, move |source, epoch| {
        source.set_follow(&user_id, on, private)?;
        let state = handle.state::<SubscriptionState>();
        if let Err(error) = state
            .directory
            .followed(epoch, &user_id, on, private, now_ms())
        {
            eprintln!("artist directory did not record a pixiv follow: {error}");
        }
        Ok(epoch)
    })
    .await?;
    command(move || {
        let state = require(&app)?;
        super::directory::publish_directory(&app, &state.directory, epoch);
        Ok(())
    })
    .await
}

/// 把一个作品收进资料库（#461 第 3 步）：`pages` 为空时收全部页；`again` 为真时已收的页也再收一次。
/// 原图经图片转发取，看全图时已经下载过的不再联网。
#[tauri::command]
pub async fn subscription_collect<R: Runtime>(
    app: AppHandle<R>,
    work: PixivWork,
    selection: CollectSelection,
    destination: SaveDestination,
    owner_user_id: Option<String>,
) -> Result<HandReport, CommandError> {
    let handle = app.clone();
    let collected = write_pixiv(&app, owner_user_id, move |source, epoch| {
        let state = handle.state::<SubscriptionState>();
        let work = work.to_work();
        let picked = Picked(handle.clone(), destination);
        let _input = crate::tagging::begin_input(&handle);
        collect_by_hand(
            &state.store,
            SourceId::Pixiv,
            &picked.1.library_id,
            &work,
            &selection,
            &mut |url| {
                source.validate()?;
                let path = url
                    .strip_prefix(IMAGE_HOST)
                    .ok_or(SourceError::Unsupported)?;
                Ok(state
                    .images
                    .get(path, state.account.off_flag(), &state.requests, epoch)?
                    .bytes)
            },
            &picked,
            &now_ms,
            state.account.off_flag(),
        )
    })
    .await;
    // 补收的页会改订阅的收图概况：失败前已收的页也算；登录之类的早期失败也让界面重读状态。
    command(move || {
        publish(&app);
        Ok(())
    })
    .await?;
    collected
}

/// 这些作品里已收进资料库的页（“已收”标记）。不联网。
#[tauri::command]
pub async fn subscription_collected(
    app: AppHandle,
    works: Vec<WorkPages>,
) -> Result<Vec<Received>, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        let registry = crate::library::workspace_session(&app)
            .with_libraries(|device| Ok(device.libraries().to_vec()))?;
        store
            .collected(SourceId::Pixiv, &works, &registry)
            .map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn subscription_resolve_collected_reference(
    app: AppHandle,
    target: ResolveTarget,
    safe_mode: bool,
) -> Result<Resolution, CommandError> {
    let store = require(&app)?.store.clone();
    command(move || {
        store
            .resolve_collected_reference(
                crate::library::workspace_session(&app),
                SourceId::Pixiv,
                &target,
                safe_mode,
            )
            .map_err(|error| match error {
                ResolveError::Store(error) => error.into(),
                ResolveError::Workspace(error) => error.into(),
            })
    })
    .await
}

/// 收进画师选的资料库与文件夹。
struct Picked<R: Runtime>(AppHandle<R>, SaveDestination);

impl<R: Runtime> Destination for Picked<R> {
    fn import(
        &self,
        _library_id: &str,
        page: SubscriptionPage,
        bytes: &[u8],
    ) -> Result<String, String> {
        crate::library::with_destination(&self.0, &self.1, |library| {
            let image_id = library.import_from_subscription(page, bytes)?;
            // 画师明确再收一张已在回收站里的图：字节相同只合并来源，图还留在回收站。恢复它，
            // 再放进选的文件夹（导入时回收站里的图不进文件夹）。
            let trashed = library
                .image(&image_id)
                .is_ok_and(|detail| detail.deleted_at.is_some());
            if trashed {
                let mut edits = vec![ImageEdit::Restore];
                if let Some(folder_id) = &self.1.folder_id {
                    edits.push(ImageEdit::AddToFolder {
                        folder_id: folder_id.clone(),
                    });
                }
                library.edit(std::slice::from_ref(&image_id), &edits)?;
            }
            Ok(image_id)
        })
        .map_err(|e| e.to_string())
    }
}

/// `pximg` 协议：路径是 `i.pximg.net` 后面的部分。关掉订阅功能后一律不给，也不联网。
/// `origin` 是请求方：本应用的页面能读像素（详情面板的色卡），别的来源只能显示。
pub fn image_response(app: &AppHandle, path: &str, origin: Option<&str>) -> Response<Vec<u8>> {
    image_reply(read_image(app, path), origin)
}

fn image_reply(read: Result<Image, StatusCode>, origin: Option<&str>) -> Response<Vec<u8>> {
    let reply = Response::builder()
        // The URL has no account epoch. Each request must pass the current account gate.
        .header(header::CACHE_CONTROL, "no-store");
    let reply = crate::library::with_pixel_cors(reply, origin);
    match read {
        Ok(image) => reply
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, image.mime)
            .body(image.bytes),
        Err(code) => reply.status(code).body(Vec::new()),
    }
    .expect("响应合法")
}

fn image_status(error: &SourceError) -> StatusCode {
    use SourceError as E;
    match error {
        E::Unsupported => StatusCode::NOT_FOUND,
        E::RateLimited => StatusCode::TOO_MANY_REQUESTS,
        E::Status {
            status: code @ 400..=599,
        } => StatusCode::from_u16(*code).unwrap_or(StatusCode::BAD_GATEWAY),
        E::Cancelled | E::LoginRequired | E::LoginExpired => StatusCode::FORBIDDEN,
        E::Store | E::Busy => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::BAD_GATEWAY,
    }
}

fn read_image(app: &AppHandle, path: &str) -> Result<Image, StatusCode> {
    use kinshoko_core::diagnostics::{LogEvent, PximgFailure};
    let unavailable = || {
        crate::run_log::record(LogEvent::PximgFailed {
            kind: PximgFailure::AccountUnavailable,
            count: 1,
        });
        StatusCode::FORBIDDEN
    };
    let state = app
        .try_state::<SubscriptionState>()
        .ok_or_else(unavailable)?;
    let epoch = state.account.request_epoch().map_err(|_| unavailable())?;
    match state
        .images
        .get(path, state.account.off_flag(), &state.requests, epoch)
    {
        Ok(_) if !state.account.enabled() || state.requests.validate(epoch).is_err() => {
            Err(StatusCode::FORBIDDEN)
        }
        Ok(image) => Ok(image),
        Err(e) => {
            if e == SourceError::RateLimited {
                state.poke(false);
            }
            Err(image_status(&e))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(ok: bool, origin: Option<&str>) -> Response<Vec<u8>> {
        let image = Image {
            bytes: vec![1, 2, 3],
            mime: "image/jpeg",
        };
        image_reply(ok.then_some(image).ok_or(StatusCode::FORBIDDEN), origin)
    }

    #[test]
    fn pximg_preserves_refusals_and_distinguishes_temporary_failures() {
        for status in [401, 403, 404, 410, 502, 503, 504] {
            let code = image_status(&SourceError::Status { status });
            assert_eq!(code.as_u16(), status);
            let reply = image_reply(Err(code), Some("http://tauri.localhost"));
            assert!(reply.body().is_empty());
            assert_eq!(reply.headers()[header::CACHE_CONTROL], "no-store");
        }
        assert_eq!(
            image_status(&SourceError::RateLimited),
            StatusCode::TOO_MANY_REQUESTS
        );
        assert_eq!(image_status(&SourceError::Network), StatusCode::BAD_GATEWAY);
        assert_eq!(image_status(&SourceError::Cancelled), StatusCode::FORBIDDEN);
    }

    #[test]
    fn only_the_app_itself_may_read_pixels_of_a_forwarded_image() {
        for ok in [true, false] {
            for origin in ["http://tauri.localhost", "http://localhost:1420"] {
                let headers = reply(ok, Some(origin)).headers().clone();
                assert_eq!(headers[header::ACCESS_CONTROL_ALLOW_ORIGIN], origin);
                assert_eq!(headers[header::VARY], "Origin");
                assert_eq!(headers[header::CACHE_CONTROL], "no-store");
            }
            for origin in [None, Some("*"), Some("null"), Some("https://www.pixiv.net")] {
                let reply = reply(ok, origin);
                assert!(
                    !reply
                        .headers()
                        .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN),
                    "{origin:?}"
                );
            }
        }
    }

    #[test]
    fn a_forwarded_image_keeps_its_bytes_and_a_refusal_has_none() {
        let shown = reply(true, None);
        assert_eq!(shown.status(), StatusCode::OK);
        assert_eq!(shown.headers()[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(shown.body(), &[1, 2, 3]);
        let refused = reply(false, None);
        assert_eq!(refused.status(), StatusCode::FORBIDDEN);
        assert!(refused.body().is_empty());
    }
}
