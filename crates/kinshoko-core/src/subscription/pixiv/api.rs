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

/// 读 JSON 回应；读不懂时为空。
pub(super) fn json(response: ureq::Response) -> Option<Value> {
    serde_json::from_reader(response.into_reader().take(16 * 1024 * 1024)).ok()
}

pub(super) fn agent() -> ureq::Agent {
    agent_builder().build()
}

pub(super) fn agent_builder() -> ureq::AgentBuilder {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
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
    agent: ureq::Agent,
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
            agent: requests.agent.clone(),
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
        let write = browse::bookmark_write(illust_id, on, private)?;
        self.post(write.path, &write.form).map(|_| ())
    }

    /// 应用内浏览（#461 第 5 步）：在 pixiv 上关注或取消关注一位画师。只由画师亲手点出（#409）。
    pub fn set_follow(&mut self, user_id: &str, on: bool) -> Result<(), SourceError> {
        let write = browse::follow_write(user_id, on)?;
        self.post(write.path, &write.form).map(|_| ())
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
        fn works(page: &Value) -> impl Iterator<Item = &Value> {
            page["illusts"].as_array().into_iter().flatten()
        }
        let previews = page["user_previews"].as_array().into_iter().flatten();
        let mut artists = Vec::new();
        artists.extend(works(&page).filter_map(|work| Row::observe(&work["user"], stamp)));
        for preview in previews {
            artists.extend(Row::observe(&preview["user"], stamp));
            artists.extend(works(preview).filter_map(|work| Row::observe(&work["user"], stamp)));
        }
        self.requests.profiles.observe(self.epoch, artists)?;
        Ok(page)
    }

    /// POST 一个写入接口（表单）。和 GET 排同一个节拍。
    fn post(&mut self, path: &str, form: &[(&str, String)]) -> Result<Value, SourceError> {
        self.call(path, Some(form))
    }

    fn call(&mut self, path: &str, form: Option<&[(&str, String)]>) -> Result<Value, SourceError> {
        let url = if path.starts_with("https://") {
            path.to_owned()
        } else {
            format!("{API}{path}")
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
                    .reject_session(self.epoch, &session.access_token, retry)?;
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
        let request = match form {
            Some(_) => self.agent.post(url),
            None => self.agent.get(url),
        }
        .set("Authorization", &format!("Bearer {token}"))
        .set("User-Agent", APP_UA)
        .set("App-OS", "ios")
        .set("App-OS-Version", "14.6")
        .set("Accept-Language", "ja");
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
        match response {
            Ok(response) if form.is_some() => Ok(json(response).unwrap_or_default()),
            Ok(response) => json(response).ok_or(SourceError::Unreadable),
            Err(ureq::Error::Status(429, _)) => Err(SourceError::RateLimited),
            Err(ureq::Error::Status(status, response)) => {
                let body = json(response).unwrap_or_default();
                let message = body["error"]["message"].as_str().unwrap_or_default();
                Err(classify(status, message).unwrap_or(SourceError::Status { status }))
            }
            Err(ureq::Error::Transport(_)) => Err(SourceError::Network),
        }
    }
}

/// 客户端接口的错误：pixiv 限流时回 429，或回 403 并说明“Rate Limit”；access token 过期时
/// 回 400 并说明 OAuth 出错。
fn classify(status: u16, message: &str) -> Option<SourceError> {
    let lower = message.to_ascii_lowercase();
    match status {
        429 => Some(SourceError::RateLimited),
        403 if lower.contains("rate limit") => Some(SourceError::RateLimited),
        400 if lower.contains("oauth") || lower.contains("invalid_grant") => {
            Some(SourceError::LoginExpired)
        }
        _ => None,
    }
}

impl Source for PixivSource {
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
        self.requests
            .send(self.epoch, &self.cancel, || images::fetch(&self.agent, url))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources_made_one_after_another_share_their_connection() {
        use crate::subscription::Store;
        use crate::subscription::pace::{Pacer, Pacers, Slots};
        use crate::subscription::pixiv::{Account, PixivAccount, Session};
        use std::sync::atomic::Ordering;
        use std::time::SystemTime;

        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let account = Arc::new(PixivAccount::open(dir.path(), true));
        account
            .logged_in(Session {
                access_token: "a".into(),
                refresh_token: "r".into(),
                expires_at: SystemTime::now() + Duration::from_secs(600),
                account: Account {
                    user_id: "1".into(),
                    name: "Signed in".into(),
                    explicit_allowed: false,
                    avatar: String::new(),
                },
            })
            .unwrap();
        let epoch = account.request_epoch().unwrap();
        let requests = Arc::new(PixivRequests::new(
            account,
            Arc::new(Pacers {
                api: Pacer::new(Duration::ZERO),
                download: Pacer::new(Duration::ZERO),
                thumbnails: Slots::new(1),
            }),
            store,
            || 0,
            Arc::new(|_| ()),
        ));
        let (address, connections) = super::super::test_server::keep_alive(b"\xFF\xD8\xFF");
        // 界面每点一下都新建一个来源（`ask_pixiv`）；它们要接着用上一次留下的连接，不再重新握手。
        for i in 0..3 {
            let mut source = PixivSource::new(
                requests.clone(),
                epoch,
                Arc::new(AtomicBool::new(false)),
                Priority::Foreground,
            );
            source.download(&format!("{address}{i}.jpg")).unwrap();
        }
        assert_eq!(connections.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn rate_limits_and_expired_tokens_are_recognised() {
        assert_eq!(classify(429, ""), Some(SourceError::RateLimited));
        assert_eq!(classify(403, "Rate Limit"), Some(SourceError::RateLimited));
        assert_eq!(
            classify(400, "Error occurred at the OAuth process."),
            Some(SourceError::LoginExpired)
        );
        assert_eq!(classify(404, ""), None);
        assert_eq!(classify(403, "Forbidden"), None);
    }

    #[test]
    fn browsing_populates_local_summaries_and_only_valid_detail_advances_the_ttl() {
        use crate::subscription::Store;
        use crate::subscription::pace::{Pacer, Pacers, Slots};
        use crate::subscription::pixiv::{Account, PixivAccount, Session};
        use serde_json::json;
        use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
        use std::time::SystemTime;

        const WEEK: i64 = 7 * 24 * 60 * 60 * 1_000;
        static NOW: AtomicI64 = AtomicI64::new(1_000);
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let account = Arc::new(PixivAccount::open(dir.path(), true));
        account
            .logged_in(Session {
                access_token: "a".into(),
                refresh_token: "r".into(),
                expires_at: SystemTime::now() + Duration::from_secs(600),
                account: Account {
                    user_id: "1".into(),
                    name: "Signed in".into(),
                    explicit_allowed: false,
                    avatar: String::new(),
                },
            })
            .unwrap();
        let epoch = account.request_epoch().unwrap();
        let requests = Arc::new(PixivRequests::new(
            account,
            Arc::new(Pacers {
                api: Pacer::new(Duration::ZERO),
                download: Pacer::new(Duration::ZERO),
                thumbnails: Slots::new(1),
            }),
            store,
            || NOW.load(Ordering::Relaxed),
            Arc::new(|_| ()),
        ));
        let mut source = PixivSource::new(
            requests.clone(),
            epoch,
            Arc::new(AtomicBool::new(false)),
            Priority::Foreground,
        );
        let detail_calls = Arc::new(AtomicUsize::new(0));
        let calls = detail_calls.clone();
        source.test_api = Some(Box::new(move |url| {
            if url.contains("/v1/user/detail?") {
                return Ok(match calls.fetch_add(1, Ordering::Relaxed) {
                    0 => json!({ "user": { "id": 9, "comment": " " } }),
                    1 => json!({ "user": { "id": 9 } }),
                    _ => json!({ "user": { "id": 9, "comment": "New bio", "is_followed": true } }),
                });
            }
            assert!(url.contains("/v2/illust/follow?"));
            Ok(json!({ "illusts": [
                { "user": { "id": 9, "name": "Real name",
                  "profile_image_urls": { "medium": "https://i.pximg.net/user-profile/a.jpg" } } },
                { "user": { "id": 9 } },
            ] }))
        }));

        source.browse(&Feed::Following, None).unwrap();
        let summary = requests.summaries(epoch, &["9".into()]).unwrap().remove(0);
        assert_eq!(summary.name.as_deref(), Some("Real name"));
        assert_eq!(detail_calls.load(Ordering::Relaxed), 0);
        assert!(source.profile("9").unwrap().bio.is_none());
        NOW.store(1_000 + WEEK - 1, Ordering::Relaxed);
        source.browse(&Feed::Following, None).unwrap();
        assert!(source.profile("9").unwrap().fallback.is_none());
        assert_eq!(detail_calls.load(Ordering::Relaxed), 1);
        NOW.store(1_000 + WEEK, Ordering::Relaxed);
        assert_eq!(
            source.profile("9").unwrap().fallback,
            Some(SourceError::Unreadable)
        );
        let fresh = source.profile("9").unwrap();
        assert_eq!(fresh.bio.as_deref(), Some("New bio"));
        assert_eq!(fresh.followed, Some(true));
        assert_eq!(detail_calls.load(Ordering::Relaxed), 3);
    }
}
