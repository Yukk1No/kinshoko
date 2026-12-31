//! pixiv 客户端接口与原图下载。每个请求前按节拍等待；频率限制与登录失效交给检查停下。

use std::io::Read;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use serde_json::Value;

use super::artist::{self, Artist};
use super::auth::{self, AuthError};
use super::bookmarks;
use super::browse::{self, ArtistsPage, Feed, WorksPage};
use super::images;
use super::profiles::Row;
use super::ranking;
use super::{PixivRequests, ProfileError, ProfileRead, RequestEpoch, normalize_user_id};
use crate::subscription::pace::Priority;
use crate::subscription::{Source, SourceError, SourceId, Subscription, Target, Work};

const API: &str = "https://app-api.pixiv.net";
pub(super) const APP_UA: &str = "PixivIOSApp/7.13.3 (iOS 14.6; iPhone13,2)";
/// 要简体中文：作品标签的 `translated_name` 随它给出（`ja` 时一律为空）。没有中文译名的标签 pixiv
/// 会给英文，进库时只收简体中文（[`crate::library::WorkTag`]）。错误说明不随语言变。
const ACCEPT_LANGUAGE: &str = "zh-cn";

/// 读 JSON 回应；读不懂时为空。
pub(super) fn json(response: ureq::Response) -> Option<Value> {
    if response.status() == 206 {
        return None;
    }
    // Probe one byte past the limit so Take cannot manufacture a valid EOF.
    let mut reader = response.into_reader().take(16 * 1024 * 1024 + 1);
    let value = serde_json::from_reader(std::io::BufReader::new(&mut reader)).ok()?;
    (reader.limit() > 0).then_some(value)
}

pub(super) fn agent() -> ureq::Agent {
    agent_builder().build()
}

pub(super) fn agent_builder() -> ureq::AgentBuilder {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .timeout_write(Duration::from_secs(60))
}

impl From<AuthError> for SourceError {
    fn from(e: AuthError) -> Self {
        match e {
            AuthError::Rejected => SourceError::LoginExpired,
            AuthError::RateLimited => SourceError::RateLimited,
            AuthError::Network => SourceError::Network,
            AuthError::Status(status) => SourceError::Status { status },
            AuthError::Unreadable => SourceError::Unreadable,
        }
    }
}

/// pixiv 订阅来源。
pub struct PixivSource {
    requests: Arc<PixivRequests>,
    epoch: RequestEpoch,
    cancel: Arc<AtomicBool>,
    pub(super) priority: Priority,
    #[cfg(test)]
    test_api: Option<TestApi>,
}

#[cfg(test)]
type TestApi = Box<dyn Fn(&str) -> Result<Value, SourceError> + Send>;

impl PixivSource {
    pub fn new(
        requests: Arc<PixivRequests>,
        epoch: RequestEpoch,
        cancel: Arc<AtomicBool>,
        priority: Priority,
    ) -> PixivSource {
        PixivSource {
            requests,
            epoch,
            cancel,
            priority,
            #[cfg(test)]
            test_api: None,
        }
    }

    /// 测试里用假回应代替 pixiv 客户端接口。
    #[cfg(test)]
    pub(super) fn with_test_api(mut self, api: TestApi) -> Self {
        self.test_api = Some(api);
        self
    }

    pub fn validate(&self) -> Result<(), SourceError> {
        self.requests.validate(self.epoch)
    }

    /// 应用内浏览（#461）：作品流的一页。`next` 为空时读第一页，否则是上一页给的 [`WorksPage::next`]。
    pub fn browse(&mut self, feed: &Feed, next: Option<&str>) -> Result<WorksPage, SourceError> {
        let path = match next {
            Some(next) => browse::checked_next(next)?,
            None => {
                let self_id = match feed {
                    Feed::Bookmarks { .. } => self.self_id()?,
                    _ => String::new(),
                };
                browse::first_page(feed, &self_id)?
            }
        };
        browse::works_page(&mut |path| self.get(path), &path)
    }

    /// 应用内浏览（#959）：按 ID 读一个作品，搜索框认出作品链接或数字 ID 时直接打开。
    pub fn work(&mut self, illust_id: &str) -> Result<Option<super::PixivWork>, SourceError> {
        browse::work_detail(&mut |path| self.get(path), illust_id)
    }

    /// 应用内浏览（#461）：按名字找画师的一页。`next` 同 [`PixivSource::browse`]。
    pub fn search_artists(
        &mut self,
        word: &str,
        next: Option<&str>,
    ) -> Result<ArtistsPage, SourceError> {
        let path = match next {
            Some(next) => browse::checked_next(next)?,
            None => browse::first_artists_page(word)?,
        };
        browse::artists_page(&mut |path| self.get(path), &path)
    }

    /// 应用内浏览（#461 第 5 步）：pixiv 收藏或取消收藏一个作品。只由画师亲手点出（#409）。
    pub fn set_bookmark(
        &mut self,
        illust_id: &str,
        on: bool,
        private: bool,
    ) -> Result<(), SourceError> {
        self.post(browse::bookmark_write(illust_id, on, private)?)
    }

    /// 应用内浏览（#461 第 5 步）：在 pixiv 上关注或取消关注一位画师。只由画师亲手点出（#409）。
    pub fn set_follow(
        &mut self,
        user_id: &str,
        on: bool,
        private: bool,
    ) -> Result<(), SourceError> {
        self.post(browse::follow_write(user_id, on, private)?)
    }

    fn post(&mut self, write: browse::Write) -> Result<(), SourceError> {
        self.call(write.path, Some(&write.form)).map(|_| ())
    }

    /// 查一位画师。没有这位画师时为空。
    pub fn artist(&mut self, user_id: &str) -> Result<Option<Artist>, SourceError> {
        let id = normalize_user_id(user_id).ok_or(SourceError::Unsupported)?;
        match self.detail_response(&id) {
            Ok((response, row)) => {
                // The lookup still accepts a valid user when Pixiv omits the comment field.
                self.requests.profiles.observe(self.epoch, [(id, row)])?;
                Ok(artist::user(&response["user"]))
            }
            Err(ProfileError::NotFound) => Ok(None),
            Err(ProfileError::Source(reason)) => Err(reason),
        }
    }

    pub fn profile(&mut self, user_id: &str) -> Result<ProfileRead, ProfileError> {
        let id = normalize_user_id(user_id).ok_or(SourceError::Unsupported)?;
        let mut entries = self
            .requests
            .profiles
            .read(self.epoch, std::slice::from_ref(&id))?;
        let mut cached = entries.remove(0);
        if cached.fresh_at((self.requests.now)()) {
            return cached.into_read(None);
        }
        self.priority = Priority::Profile;
        match self.detail_response(&id) {
            Ok((response, row)) => {
                self.requests
                    .profiles
                    .observe(self.epoch, [(id, row.clone())])?;
                cached.merge(row);
                let reason =
                    (!response["user"]["comment"].is_string()).then_some(SourceError::Unreadable);
                let mut read = cached.into_read(reason)?;
                read.followed = response["user"]["is_followed"].as_bool();
                Ok(read)
            }
            Err(ProfileError::NotFound) => Err(ProfileError::NotFound),
            Err(ProfileError::Source(reason)) => {
                self.validate()?;
                cached.into_read(Some(reason))
            }
        }
    }

    fn detail_response(&mut self, id: &str) -> Result<(Value, Row), ProfileError> {
        let stamp = self.requests.profiles.stamp((self.requests.now)());
        let path = format!("/v1/user/detail?user_id={id}&filter=for_ios");
        let value = match self.call(&path, None) {
            Ok(value) => value,
            Err(SourceError::Status { status: 404 }) => {
                self.requests
                    .profiles
                    .observe(self.epoch, [(id.to_owned(), Row::removed(stamp))])?;
                return Err(ProfileError::NotFound);
            }
            Err(error) => return Err(error.into()),
        };
        let user = &value["user"];
        let (returned, mut row) = Row::observe(user, stamp).ok_or(SourceError::Unreadable)?;
        if returned != id {
            return Err(SourceError::Unreadable.into());
        }
        if let Some(comment) = user["comment"].as_str() {
            row.set_detail(comment, stamp, (self.requests.now)());
        }
        Ok((value, row))
    }

    /// 登录账号的 pixiv 用户 ID。
    fn self_id(&mut self) -> Result<String, SourceError> {
        let self_id = self.requests.account.user_id(self.epoch)?;
        if self_id.is_empty() {
            return Err(SourceError::Unreadable);
        }
        Ok(self_id)
    }

    /// GET 一个客户端接口（`/v1/...` 或接口给的 `next_url`）。access token 被拒时换一次再试。
    pub fn get(&mut self, path: &str) -> Result<Value, SourceError> {
        let stamp = self.requests.profiles.stamp((self.requests.now)());
        let page = self.call(path, None)?;
        let mut artists = Vec::new();
        let mut observe = |group: &Value, preview: bool| {
            if preview {
                artists.extend(Row::observe(&group["user"], stamp));
            }
            let works = group["illusts"].as_array().into_iter().flatten();
            artists.extend(works.filter_map(|work| Row::observe(&work["user"], stamp)));
        };
        observe(&page, false);
        for preview in page["user_previews"].as_array().into_iter().flatten() {
            observe(preview, true);
        }
        self.requests.profiles.observe(self.epoch, artists)?;
        Ok(page)
    }

    fn call(&mut self, path: &str, form: Option<&[(&str, String)]>) -> Result<Value, SourceError> {
        let url = if path.starts_with("https://") {
            std::borrow::Cow::Borrowed(path)
        } else {
            std::borrow::Cow::Owned(format!("{API}{path}"))
        };
        for retry in [false, true] {
            let session = self.requests.account.session_for(self.epoch, |token| {
                self.requests
                    .api(self.epoch, self.priority, &self.cancel, || {
                        auth::refresh(token).map_err(Into::into)
                    })
            })?;
            let result = self
                .requests
                .api(self.epoch, self.priority, &self.cancel, || {
                    self.send_api(&url, form, &session.access_token)
                });
            if matches!(result, Err(SourceError::LoginExpired)) {
                self.requests
                    .account
                    .reject_session(self.epoch, &session, retry)?;
                if !retry {
                    continue;
                }
            }
            return result;
        }
        Err(SourceError::LoginExpired)
    }

    fn send_api(
        &self,
        url: &str,
        form: Option<&[(&str, String)]>,
        token: &str,
    ) -> Result<Value, SourceError> {
        #[cfg(test)]
        if let Some(api) = &self.test_api {
            return api(url);
        }
        let method = if form.is_some() { "POST" } else { "GET" };
        let request = app_headers(self.requests.agent.request(method, url), APP_UA, "ios")
            .set("Authorization", &format!("Bearer {token}"))
            .set("App-OS-Version", "14.6")
            .set("Accept-Language", ACCEPT_LANGUAGE);
        let response = match form {
            Some(form) => {
                let pairs: Vec<_> = form
                    .iter()
                    .map(|(key, value)| (*key, value.as_str()))
                    .collect();
                request.send_form(&pairs)
            }
            None => request.call(),
        };
        let body = json(response.map_err(http_error)?);
        if form.is_some() {
            Ok(body.unwrap_or_default())
        } else {
            body.ok_or(SourceError::Unreadable)
        }
    }
}

pub(super) fn app_headers(request: ureq::Request, ua: &str, os: &str) -> ureq::Request {
    request.set("User-Agent", ua).set("App-OS", os)
}

pub(super) fn http_error(error: ureq::Error) -> AuthError {
    match error {
        ureq::Error::Transport(_) => AuthError::Network,

        ureq::Error::Status(status, response) => {
            let body = matches!(status, 400 | 403)
                .then(|| json(response))
                .flatten()
                .unwrap_or_default();
            let message = body["error"]["message"].as_str().unwrap_or_default();
            classify(status, message).unwrap_or(AuthError::Status(status))
        }
    }
}

/// 客户端接口的错误：pixiv 限流时回 429，或回 403 并说明“Rate Limit”；access token 过期时
/// 回 400 并说明 OAuth 出错。
fn classify(status: u16, message: &str) -> Option<AuthError> {
    let lower = message.to_ascii_lowercase();
    match status {
        429 => Some(AuthError::RateLimited),
        403 if lower.contains("rate limit") => Some(AuthError::RateLimited),
        400 if lower.contains("oauth") || lower.contains("invalid_grant") => {
            Some(AuthError::Rejected)
        }
        _ => None,
    }
}

impl Work {
    /// A sparse response can have a usable original even when the page count
    /// disagrees with meta_pages. Never substitute a preview or an adjacent page.
    pub(in crate::subscription) fn verified_original(&self, page: u32) -> bool {
        if page >= self.page_count {
            return false;
        }
        let Some(path) = self
            .pages
            .get(page as usize)
            .and_then(|url| url.strip_prefix(images::IMAGE_HOST))
            .filter(|path| path.starts_with("img-original/") && images::image_url(path).is_some())
        else {
            return false;
        };
        let Some((stem, extension)) = path
            .rsplit('/')
            .next()
            .and_then(|name| name.rsplit_once('.'))
        else {
            return false;
        };
        stem == format!("{}_p{page}", self.id)
            && matches!(extension, "jpg" | "jpeg" | "png" | "gif" | "webp")
    }
}

impl Source for PixivSource {
    fn bookmark_owner(&mut self) -> Result<String, SourceError> {
        self.self_id()
    }
    fn id(&self) -> SourceId {
        SourceId::Pixiv
    }

    fn works(
        &mut self,
        subscription: &Subscription,
        enough: &mut dyn FnMut(&Work) -> bool,
    ) -> Result<Vec<Work>, SourceError> {
        match &subscription.target {
            Target::PixivArtist { user_id } => artist::works(
                &mut |path| self.get(path),
                user_id,
                subscription.include_manga,
                enough,
            ),
            Target::PixivRanking {
                period,
                top,
                explicit,
            } => ranking::works(&mut |path| self.get(path), *period, *explicit, *top),
            // 收藏夹不按发布时间排，走 `bookmarks`。
            Target::PixivBookmarks => Err(SourceError::Unsupported),
        }
    }

    fn bookmarks(
        &mut self,
        _: &Subscription,
        enough: &mut dyn FnMut(usize, &[Work]) -> bool,
    ) -> Result<Vec<Vec<Work>>, SourceError> {
        let self_id = self.self_id()?;
        bookmarks::works(&mut |path| self.get(path), &self_id, enough)
    }

    fn download(&mut self, url: &str) -> Result<Vec<u8>, SourceError> {
        if !self.requests.pacers.download(self.priority, &self.cancel) {
            return Err(SourceError::Cancelled);
        }
        let result = self.requests.send(self.epoch, &self.cancel, || {
            images::fetch(&self.requests.agent, url)
        });
        // Let send record a source-wide 429 before discarding a stale response.
        self.requests.check(self.epoch, &self.cancel)?;
        result
    }
}

#[cfg(test)]
mod download_tests;
#[cfg(test)]
mod tests;
