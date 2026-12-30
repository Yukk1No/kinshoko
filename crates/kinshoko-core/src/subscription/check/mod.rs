//! 检查一条订阅：向订阅来源要作品，跳过收过的，下载没收的页并收进资料库。

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::store::{Outcome, Store, StoreError, Window, WorkKey};
use super::{Backlog, SourceId, Subscription, Target};
use crate::library::{SubscriptionPage, WorkTag};

mod bookmarks;

/// 作品类型（#366）：插画收全部页；漫画按订阅的设置；动图跳过。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum WorkKind {
    Illustration,
    Manga,
    Animation,
}

/// 订阅来源上的一个作品。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Work {
    pub id: String,
    pub kind: WorkKind,
    /// 来源标为成人内容（pixiv 的 R-18 / R-18G）。
    pub explicit: bool,
    pub author: Option<String>,
    /// 来源上的作品标签。
    pub tags: Vec<WorkTag>,
    /// 作品页链接。
    pub page_url: String,
    pub page_count: u32,
    pub pages_complete: bool,
    /// 每页原图的下载地址。缺失的地址保留空槽。
    pub pages: Vec<String>,
    /// 发布时间（Unix 毫秒）。
    pub posted_at: i64,
}

/// 检查没能完成的原因。以代码交给界面，由界面按语言说明。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "code", rename_all = "camelCase")]
#[ts(export)]
pub enum SourceError {
    /// 订阅来源限制了请求频率；整个来源退避。
    RateLimited,
    /// The local profile refresh queue is full.
    Busy,
    /// 需要登录，但还没登录。
    LoginRequired,
    /// 登录失效（例如画师在 pixiv 上改了密码），要重新登录。
    LoginExpired,
    /// 网络不通或来源没有响应。
    Network,
    /// 来源回了意料之外的状态码。
    Status { status: u16 },
    /// 来源回的内容读不懂（接口变了）。
    Unreadable,
    /// 这个版本还不支持这种订阅对象。
    Unsupported,
    /// 订阅记录读写失败。
    Store,
    /// 检查被取消（关闭订阅功能或退出）。
    Cancelled,
}

impl From<StoreError> for SourceError {
    fn from(_: StoreError) -> Self {
        SourceError::Store
    }
}

impl SourceError {
    /// 遇到它时后面的作品也不用再试，整次检查停下。
    pub(super) fn stops_check(&self) -> bool {
        !matches!(self, SourceError::Status { .. } | SourceError::Unreadable)
    }
}

/// 一个订阅来源。
pub trait Source {
    fn bookmark_owner(&mut self) -> Result<String, SourceError> {
        Err(SourceError::Unsupported)
    }
    fn id(&self) -> SourceId;

    /// 订阅对象的作品，从新到旧。`enough` 对某个作品回真时（例如它已收过，或已经数够），来源可以
    /// 就此停止往下翻页，这个作品照样列出。来源分几条作品流翻页时（例如画师的插画与漫画），
    /// 每条各自停，合起来仍从新到旧。
    fn works(
        &mut self,
        subscription: &Subscription,
        enough: &mut dyn FnMut(&Work) -> bool,
    ) -> Result<Vec<Work>, SourceError>;

    /// 登录账号的收藏夹（#371）：每条收藏流（pixiv 的公开、非公开收藏）一组，组内按收藏先后从近到远。
    /// 每读一页就问 `enough`（流的序号与这一页的作品）；回真时这条流不再往下翻，这一页照样列出。
    fn bookmarks(
        &mut self,
        subscription: &Subscription,
        enough: &mut dyn FnMut(usize, &[Work]) -> bool,
    ) -> Result<Vec<Vec<Work>>, SourceError> {
        let _ = (subscription, enough);
        Err(SourceError::Unsupported)
    }

    /// 下载一页原图。
    fn download(&mut self, url: &str) -> Result<Vec<u8>, SourceError>;
}

/// 把下载的图收进资料库；返回参考图 id，失败时返回原因。
pub trait Destination {
    fn import(
        &self,
        library_id: &str,
        page: SubscriptionPage,
        bytes: &[u8],
    ) -> Result<String, String>;
}

/// 一次检查收了多少。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CheckReport {
    /// 新收进来的图（按页计）。
    pub collected: u32,
    /// 跳过的作品（动图）。
    pub skipped: u32,
    /// 没收成、下次再试的作品。
    pub failed: u32,
}

/// 检查一条订阅。成功时记下检查时间；没完成时只记下原因，不算检查过，下次照常到期。
/// 频率限制、登录问题与取消会让整次检查停下；单个作品下载或导入失败只跳过它，下次再试。
pub fn check(
    store: &Store,
    subscription: &Subscription,
    source: &mut dyn Source,
    destination: &dyn Destination,
    now: &dyn Fn() -> i64,
    cancel: &AtomicBool,
) -> Result<CheckReport, SourceError> {
    let result = match subscription.target {
        Target::PixivBookmarks => {
            bookmarks::run(store, subscription, source, destination, now, cancel)
        }
        _ => run(store, subscription, source, destination, now, cancel),
    };
    let recorded = match &result {
        Ok(_) => store.mark_checked(&subscription.id, now()),
        Err(SourceError::Cancelled) => Ok(()),
        Err(error) => store.note_error(&subscription.id, error, now()),
    };
    match (result, recorded) {
        (Ok(report), Ok(())) => Ok(report),
        (Err(error), _) => Err(error),
        (Ok(_), Err(error)) => Err(error.into()),
    }
}

fn run(
    store: &Store,
    subscription: &Subscription,
    source: &mut dyn Source,
    destination: &dyn Destination,
    now: &dyn Fn() -> i64,
    cancel: &AtomicBool,
) -> Result<CheckReport, SourceError> {
    let source_id = source.id();
    let library_id = subscription.library_id.as_str();
    let since = subscription.since;
    // 选了“最近若干张”、第一次还没查完：数够这么多张为止，收过的不算停下的理由（已收的也算在数里）。
    let window = match subscription.backlog {
        Backlog::Recent { count } if since.is_none() => Some(count),
        _ => None,
    };
    let mut store_failed = false;
    // 有待重试的作品时，不让来源在比它新的已收作品处停下，否则它轮不到重试。
    let retrying = store.has_failed(&subscription.id)?;
    let mut counted: HashMap<WorkKind, u32> = HashMap::new();
    let mut reached: HashMap<WorkKind, i64> = HashMap::new();
    let works = source.works(subscription, &mut |work| {
        if since.is_some_and(|since| work.posted_at < since) {
            return true;
        }
        if let Some(count) = window {
            // 按作品流各自数。数够以后还要看到一个更早的作品才停，
            // 免得和数到的最后一个同一时刻发布的作品没列出来、记不进窗口。
            let feed = feed_of(work.kind);
            if let Some(at) = reached.get(&feed) {
                return work.posted_at < *at;
            }
            if !wanted(subscription, work) {
                return false;
            }
            let seen = counted.entry(feed).or_default();
            *seen += work.pages.len() as u32;
            if *seen >= count {
                reached.insert(feed, work.posted_at);
            }
            return false;
        }
        if retrying {
            return false;
        }
        let key = WorkKey {
            library_id,
            source: source_id,
            work_id: &work.id,
        };
        store
            .received_by(&subscription.id, &key)
            .unwrap_or_else(|_| {
                store_failed = true;
                true
            })
    })?;
    if store_failed {
        return Err(SourceError::Store);
    }
    let works: Vec<Work> = works
        .into_iter()
        .filter(|w| since.is_none_or(|since| w.posted_at >= since))
        .collect();
    // 窗口一算出来就记下，之后（包括这次没收完的重试）都按它收，新发的作品不会把没收完的挤出去。
    let (works, window) = match window {
        Some(count) => {
            let (works, window) = take_recent(subscription, works, count);
            store.set_window(&subscription.id, &window)?;
            (works, window)
        }
        None => (works, store.window(&subscription.id)?),
    };
    let boundary = window.boundary;
    let works: Vec<Work> = works
        .into_iter()
        // 发布时间正好在下限上、当初没数进窗口的作品（例如另一条作品流里同一时刻的漫画）照样不收。
        .filter(|work| !window.excluded.contains(&work.id))
        .map(|mut work| {
            if let Some((_, pages)) = boundary.as_ref().filter(|(id, _)| *id == work.id) {
                work.pages.truncate(*pages as usize);
            }
            work
        })
        .collect();
    let mut report = CheckReport::default();
    // 从旧到新收，最近收进来的图按时间排列时与来源上的先后一致。
    for work in works.iter().rev() {
        receive(
            store,
            subscription,
            work,
            source,
            destination,
            now,
            cancel,
            &mut report,
        )?;
    }
    Ok(report)
}

/// 处理一个要收的作品：别的订阅已收进同一个资料库的不再收，动图记为跳过，没打开的漫画与成人作品不收，
/// 其余下载没收的页。没收成的记下，下次重试。
#[allow(clippy::too_many_arguments)]
fn receive(
    store: &Store,
    subscription: &Subscription,
    work: &Work,
    source: &mut dyn Source,
    destination: &dyn Destination,
    now: &dyn Fn() -> i64,
    cancel: &AtomicBool,
    report: &mut CheckReport,
) -> Result<(), SourceError> {
    let source_id = source.id();
    // 检查期间退订了或改了收进的库：剩下的这次不再收（改了库的，下一轮按新库收）。
    if cancel.load(Ordering::SeqCst)
        || !store.still_collects_into(&subscription.id, &subscription.library_id)?
    {
        return Err(SourceError::Cancelled);
    }
    let key = WorkKey {
        library_id: &subscription.library_id,
        source: source_id,
        work_id: &work.id,
    };
    let _claim = store.claim(source_id, &work.id);
    if store.is_received(&key)? || store.received_by(&subscription.id, &key)? {
        // 别的订阅已把它收进同一个资料库，或本条改资料库之前已把它收进旧库：本条不用再收它。
        store.clear_failure(&subscription.id, source_id, &work.id)?;
        return Ok(());
    }
    if !wanted(subscription, work) {
        if work.kind == WorkKind::Animation {
            store.record_work(
                &key,
                &subscription.id,
                Outcome::SkippedAnimation,
                work.explicit,
                now(),
            )?;
            report.skipped += 1;
        }
        // Only bookmarks queue the initial selection before applying filters.
        if matches!(subscription.target, Target::PixivBookmarks)
            && !store.gave_up(&subscription.id, source_id, &work.id)?
        {
            store.clear_failure(&subscription.id, source_id, &work.id)?;
        }
        return Ok(());
    }
    if store.gave_up(&subscription.id, source_id, &work.id)? {
        return Ok(());
    }
    let collected = match collect(store, subscription, &key, work, source, destination, now) {
        Ok(collected) => collected,
        Err(error) => {
            // 收了几页时被限流、登录失效等打断：记成待补（不算一次失败，不会因此放弃它），下次照样回来补，
            // 改收进的库时也认得它。
            if error != SourceError::Cancelled
                && !store.received_pages(&key, work.page_count)?.is_empty()
            {
                store.add_pending(&subscription.id, source_id, [work.id.as_str()])?;
            }
            return Err(error);
        }
    };
    match collected {
        Some(pages) => {
            store.record_work(
                &key,
                &subscription.id,
                Outcome::Collected,
                work.explicit,
                now(),
            )?;
            report.collected += pages;
        }
        None => {
            store.record_failure(&subscription.id, source_id, &work.id)?;
            report.failed += 1;
        }
    }
    Ok(())
}

/// 这条订阅要不要收这个作品（动图、没打开的漫画与成人作品不收）。
pub(super) fn wanted(subscription: &Subscription, work: &Work) -> bool {
    match work.kind {
        WorkKind::Animation => false,
        WorkKind::Manga if !subscription.include_manga => false,
        _ => !work.explicit || subscription.include_explicit,
    }
}

/// 作品在哪条作品流里：动图与插画同在插画流里，漫画单独一条。
fn feed_of(kind: WorkKind) -> WorkKind {
    match kind {
        WorkKind::Animation => WorkKind::Illustration,
        kind => kind,
    }
}

/// 最近若干张：从新到旧数够 `count` 张（按页计），最后一个作品超出的页不收。返回要处理的作品
/// （其间的动图照样记为已跳过）与定下的窗口（见 [`Window`]）。
fn take_recent(subscription: &Subscription, works: Vec<Work>, count: u32) -> (Vec<Work>, Window) {
    let mut left = count;
    let mut window = Window {
        since: i64::MIN,
        boundary: None,
        excluded: Vec::new(),
    };
    let mut out = Vec::new();
    let mut rest = Vec::new();
    for mut work in works {
        if left == 0 {
            rest.push(work);
            continue;
        }
        if wanted(subscription, &work) {
            let take = (work.pages.len() as u32).min(left);
            if (take as usize) < work.pages.len() {
                window.boundary = Some((work.id.clone(), take));
            }
            work.pages.truncate(take as usize);
            left -= take;
            window.since = work.posted_at;
        }
        out.push(work);
    }
    if left == 0 {
        window.excluded = rest
            .into_iter()
            .filter(|w| w.posted_at == window.since)
            .map(|w| w.id)
            .collect();
    } else {
        window.since = i64::MIN;
    }
    (out, window)
}

/// 收一个作品还没收的页；返回这次收了几页，某页失败时为空（已收的页留着，下次补其余的）。
fn collect(
    store: &Store,
    subscription: &Subscription,
    key: &WorkKey<'_>,
    work: &Work,
    source: &mut dyn Source,
    destination: &dyn Destination,
    now: &dyn Fn() -> i64,
) -> Result<Option<u32>, SourceError> {
    if !work.pages_complete {
        return Ok(None);
    }
    let done = store.received_pages(key, work.page_count)?;
    let mut collected = 0;
    let mut incomplete = false;
    for (page, url) in work.pages.iter().enumerate() {
        let page = page as u32;
        if done.contains(&page) {
            continue;
        }
        if url.is_empty() {
            incomplete = true;
            continue;
        }
        // 收到一半改了收进的库：这个作品照旧收完进旧库（已收的页在那里，记下来才不会在新库再收一遍），
        // 下一个作品前 `receive` 再停下。
        if !store.exists(&subscription.id)? {
            return Err(SourceError::Cancelled);
        }
        let bytes = match source.download(url) {
            Ok(bytes) => bytes,
            Err(error) if error.stops_check() => return Err(error),
            Err(_) => return Ok(None),
        };
        if !store.exists(&subscription.id)? {
            return Err(SourceError::Cancelled);
        }
        let page_info = work.page_info(key.source, page, url);
        let Ok(image_id) = destination.import(&subscription.library_id, page_info, &bytes) else {
            return Ok(None);
        };
        store.record_page(key, page, &image_id, now())?;
        collected += 1;
    }
    Ok((!incomplete).then_some(collected))
}

impl Work {
    pub(super) fn page_info(&self, source: SourceId, page: u32, url: &str) -> SubscriptionPage {
        SubscriptionPage {
            source: source.as_str().to_owned(),
            work_id: self.id.clone(),
            page,
            original_name: original_name(&self.id, page, url),
            page_url: self.page_url.clone(),
            author: self.author.clone(),
            tags: self.tags.clone(),
            explicit: self.explicit,
            collected_at: self.posted_at,
        }
    }
}

/// 原文件名：沿用下载地址的文件名（pixiv 为 `<作品 id>_p<页>.<扩展名>`）。
fn original_name(work_id: &str, page: u32, url: &str) -> String {
    url.rsplit('/')
        .next()
        .map(|name| name.split(['?', '#']).next().unwrap_or(name))
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("{work_id}_p{page}"))
}
