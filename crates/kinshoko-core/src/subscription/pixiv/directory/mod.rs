//! 统一画师目录：本账号在 pixiv 上关注的画师与本机的画师订阅合成一份本地名单。
//!
//! - **关注**是 pixiv 上的关系，按登录账号的 pixiv 用户 ID 分开存；**订阅**是本机的自动收图约定，
//!   不分账号。两者都可以用来筛选，只有订阅决定收图。
//! - 读目录（[`ArtistDirectory::read`]）只读本地 SQLite，不联网。
//! - 读关注名单（[`ArtistDirectory::start`] 与 [`ArtistDirectory::synchronize`]）逐页提交：
//!   第一页到了就能看到；整轮读完整才换掉上一份完整名单、去掉已取关的人。中途限流、断网、
//!   取消或换号时，上一份完整名单不变。
//! - 在 Kinshoko 里关注或取消关注（[`ArtistDirectory::followed`]）记在一张单独的表里，
//!   比它早开始的读取不能盖掉它。
//! - 订阅与退订（[`ArtistDirectory::set_subscriptions`]）在一个写事务里做完一批。
//!
//! 锁的先后：运行状态 → 订阅记录的连接 → 登录状态。等 pixiv 回应时不拿任何一把。

mod page;
mod rows;
mod scan;
mod subscriptions;

#[cfg(test)]
mod tests;

use std::fmt;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use rusqlite::{Connection, Transaction};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{PixivAccount, RequestEpoch, normalize_user_id};
use crate::error_projection::Failure;
use crate::library::{ContentRating, SafeMode};
use crate::subscription::{Backlog, SourceError, Store, StoreError, Subscription};

pub use scan::FollowPages;

/// 这份目录属于谁、按什么安全模式投影。账号或安全模式变了，旧投影就作废。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectoryContext {
    pub owner_user_id: String,
    /// 投影时安全模式开着：成人作品的预览已经去掉。
    pub safe_mode: bool,
}

/// 目录里一位画师和登录账号在 pixiv 上的关系。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum FollowState {
    /// 公开关注（含在 Kinshoko 里刚关注的）。
    Public,
    /// 非公开关注。
    Private,
    /// 读完整的关注名单里没有这位画师，或在 Kinshoko 里取消了关注。
    None,
    /// 还没有一次读完整的关注名单，也还没读到这位画师。
    Unknown,
}

/// 作品的一张预览图：pixiv 图片地址与 pixiv 标的分级。分级读不出的作品不作预览。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectoryPreview {
    pub work_id: String,
    pub page: u32,
    pub url: String,
    pub rating: ContentRating,
}

/// 目录的一行。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectoryArtist {
    pub user_id: String,
    /// 资料里的名字；没有时用关注名单或订阅里的名字，再没有时是画师 ID。
    pub name: String,
    pub avatar: Option<String>,
    pub follow: FollowState,
    /// 本机最后一次看到这条关注关系的时间（Unix 毫秒）。
    #[ts(type = "number | null")]
    pub follow_seen_at: Option<i64>,
    pub subscription: Option<Subscription>,
    /// 这条订阅收进来的页数。
    pub received: u32,
    #[ts(type = "number | null")]
    pub last_received_at: Option<i64>,
    /// 已按安全模式去掉不能显示的预览。
    pub preview_works: Vec<DirectoryPreview>,
}

/// 正在读关注名单的这一轮。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectoryRun {
    pub run_id: String,
    /// 已读的页数与画师数；总数不知道。
    pub pages: u32,
    pub artists: u32,
}

/// 读关注名单的状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectorySync {
    /// 有一次读完整的关注名单（可能是空的）。
    pub complete: bool,
    #[ts(type = "number | null")]
    pub last_full_sync_at: Option<i64>,
    #[ts(type = "number | null")]
    pub last_head_check_at: Option<i64>,
    pub running: Option<DirectoryRun>,
    /// 上一轮没读完的原因；新一轮开始或读完时清掉。
    #[ts(as = "Option<crate::error_projection::ErrorKind>")]
    pub error: Option<Failure>,
}

/// 目录的一份快照。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ArtistDirectorySnapshot {
    pub context: DirectoryContext,
    #[ts(type = "number")]
    pub revision: i64,
    pub rows: Vec<DirectoryArtist>,
    pub sync: DirectorySync,
}

/// 目录变了：这个账号的目录现在是第 `revision` 版。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DirectoryChange {
    pub owner_user_id: String,
    #[ts(type = "number")]
    pub revision: i64,
}

/// 界面要读关注名单的意图。什么时候读、读哪一页由后端定。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum DirectoryIntent {
    /// 打开目录：名单过期了才读。
    EnsureFresh,
    /// 画师要求完整核对一次。
    Full,
    /// 取消这一轮；不是这一轮时什么也不做。
    #[serde(rename_all = "camelCase")]
    Cancel { run_id: String },
}

/// 订阅一位画师时选的收取设置。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ArtistOptions {
    /// 订阅名单上显示的名字。
    pub name: String,
    pub library_id: String,
    pub include_explicit: bool,
    pub include_manga: bool,
    /// 只在新建订阅时用；已有的订阅不改旧作设置。
    pub backlog: Backlog,
}

/// 一位画师要成为的订阅状态。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DesiredArtist {
    pub user_id: String,
    /// 界面读到的这位画师的订阅；没有订阅时为空。后端看到的不一样时报冲突，不覆盖。
    pub expected_subscription_id: Option<String>,
    /// 要的收取设置；为空时退订。
    pub subscription: Option<ArtistOptions>,
}

/// 目录的失败。
#[derive(Debug)]
pub enum DirectoryError {
    /// 登录、开关或 pixiv 请求的原因。
    Source(SourceError),
    Store(StoreError),
    /// 界面以为没订阅，其实已经用别的设置订阅了。
    AlreadySubscribed {
        user_id: String,
    },
    /// 界面读到的订阅已经不是现在这条（另一处退订或重新订阅了）。
    SubscriptionChanged {
        user_id: String,
    },
    /// 界面给的画师或设置不对。
    Invalid(&'static str),
}

// 不上界面：交给界面时投影成错误代码，Display 只进日志
impl fmt::Display for DirectoryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Source(reason) => write!(f, "artist directory unavailable: {reason:?}"),
            Self::Store(error) => write!(f, "artist directory records failed: {error}"),
            Self::AlreadySubscribed { user_id } => {
                write!(f, "artist {user_id} is already subscribed")
            }
            Self::SubscriptionChanged { user_id } => {
                write!(f, "the subscription for artist {user_id} changed elsewhere")
            }
            Self::Invalid(what) => write!(f, "invalid artist directory request: {what}"),
        }
    }
}

impl std::error::Error for DirectoryError {}

impl From<SourceError> for DirectoryError {
    fn from(reason: SourceError) -> Self {
        Self::Source(reason)
    }
}

impl From<StoreError> for DirectoryError {
    fn from(error: StoreError) -> Self {
        Self::Store(error)
    }
}

impl From<rusqlite::Error> for DirectoryError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Store(StoreError::Sqlite(error))
    }
}

/// 一轮读取。克隆的句柄共用取消与进度。
#[derive(Debug, Clone)]
pub struct Run {
    inner: Arc<RunInner>,
}

#[derive(Debug)]
struct RunInner {
    owner: String,
    epoch: RequestEpoch,
    id: String,
    cancel: Arc<AtomicBool>,
    /// 只看两组第一页：和上次一样就不往下读。要求完整核对时清掉。
    heads_only: AtomicBool,
    /// 开始时的目录版本号：比它早的关注写入，这一轮读完后可以丢掉。
    started_revision: i64,
    pages: AtomicU32,
    artists: AtomicU32,
}

impl Run {
    pub fn epoch(&self) -> RequestEpoch {
        self.inner.epoch
    }

    /// 取消这一轮的开关；交给发请求的来源，节拍器等待时也能停下。
    pub fn cancel_flag(&self) -> Arc<AtomicBool> {
        self.inner.cancel.clone()
    }

    fn cancelled(&self) -> bool {
        self.inner.cancel.load(Ordering::SeqCst)
    }

    fn progress(&self) -> DirectoryRun {
        DirectoryRun {
            run_id: self.inner.id.clone(),
            pages: self.inner.pages.load(Ordering::SeqCst),
            artists: self.inner.artists.load(Ordering::SeqCst),
        }
    }
}

#[derive(Default)]
struct Runs {
    flight: Option<Run>,
    /// 上一轮没读完的原因，按账号记。
    failed: Option<(String, Failure)>,
}

/// 统一画师目录。线程安全：界面命令与读取线程共用一份。
pub struct ArtistDirectory {
    store: Arc<Store>,
    account: Arc<PixivAccount>,
    runs: Mutex<Runs>,
    receipts: rows::ReceiptCache,
}

impl ArtistDirectory {
    /// 上次运行没读完的一轮不可信：丢掉它读到的页，按已提交的一代打开。
    pub fn new(store: Arc<Store>, account: Arc<PixivAccount>) -> Self {
        let directory = Self {
            store,
            account,
            runs: Mutex::default(),
            receipts: rows::ReceiptCache::default(),
        };
        // 丢不掉时也不要紧：只认运行中的这一轮读到的页，下一轮开始时还会再清。
        let _ = directory.discard_candidates();
        directory
    }

    fn discard_candidates(&self) -> Result<(), StoreError> {
        let mut conn = self.store.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM pixiv_follow_member
             WHERE generation != COALESCE((SELECT committed_generation FROM pixiv_follow_sync s
                                           WHERE s.owner_user_id = pixiv_follow_member.owner_user_id), '')",
            [],
        )?;
        tx.execute(
            "UPDATE pixiv_follow_sync SET candidate_generation = NULL
             WHERE candidate_generation IS NOT NULL",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    fn runs(&self) -> MutexGuard<'_, Runs> {
        self.runs.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 登录账号的 pixiv 用户 ID。没登录、登录失效、订阅功能关着或换过号时报原因。
    fn owner(&self, epoch: RequestEpoch) -> Result<String, DirectoryError> {
        let owner = self.account.user_id(epoch)?;
        match normalize_user_id(&owner) {
            Some(id) if id == owner => Ok(owner),
            _ => Err(SourceError::Unreadable.into()),
        }
    }

    /// 在一个写事务里做 `f`；提交前再看一次账号还是这一个，换过号时整个作废。
    fn transaction<T>(
        &self,
        epoch: RequestEpoch,
        f: impl FnOnce(&Transaction) -> Result<T, DirectoryError>,
    ) -> Result<T, DirectoryError> {
        let mut conn = self.store.conn();
        let tx = conn.transaction()?;
        let value = f(&tx)?;
        self.account.while_active(epoch, || tx.commit())??;
        Ok(value)
    }

    /// 现在的版本号（不分账号）。
    fn revision(conn: &Connection) -> Result<i64, rusqlite::Error> {
        conn.query_row(
            "SELECT revision FROM artist_directory_revision WHERE id = 1",
            [],
            |row| row.get(0),
        )
    }

    /// 版本号加一，返回新的版本号。
    fn bump(conn: &Connection) -> Result<i64, rusqlite::Error> {
        conn.execute(
            "UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1",
            [],
        )?;
        Self::revision(conn)
    }

    fn ensure_owner(conn: &Connection, owner: &str) -> Result<(), rusqlite::Error> {
        conn.execute(
            "INSERT OR IGNORE INTO pixiv_follow_sync (owner_user_id) VALUES (?1)",
            [owner],
        )?;
        Ok(())
    }

    /// 登录账号的目录现在是第几版；推给界面，界面按版本号决定要不要重读。
    pub fn change(&self, epoch: RequestEpoch) -> Result<DirectoryChange, DirectoryError> {
        let owner_user_id = self.owner(epoch)?;
        let revision = Self::revision(&self.store.conn())?;
        self.account.while_active(epoch, || ())?;
        Ok(DirectoryChange {
            owner_user_id,
            revision,
        })
    }

    /// 停下正在进行的一轮（关掉订阅功能、退出登录时）。
    pub fn cancel_all(&self) {
        let mut runs = self.runs();
        if let Some(run) = runs.flight.take() {
            run.inner.cancel.store(true, Ordering::SeqCst);
        }
        runs.failed = None;
    }

    /// 只留下 `owner` 的关注记录，别的账号的全部删掉（退出登录时 `owner` 为空，全删）。
    /// 订阅名单不分账号，不动。
    pub fn retain_only(&self, owner: Option<&str>) -> Result<(), DirectoryError> {
        {
            let mut runs = self.runs();
            if runs
                .flight
                .as_ref()
                .is_some_and(|run| Some(run.inner.owner.as_str()) != owner)
                && let Some(run) = runs.flight.take()
            {
                run.inner.cancel.store(true, Ordering::SeqCst);
            }
            if runs
                .failed
                .as_ref()
                .is_some_and(|(failed, _)| Some(failed.as_str()) != owner)
            {
                runs.failed = None;
            }
        }
        let owner = owner.unwrap_or_default();
        let mut conn = self.store.conn();
        let tx = conn.transaction()?;
        let mut removed = 0;
        for table in [
            "pixiv_follow_member",
            "pixiv_follow_write",
            "pixiv_follow_sync",
        ] {
            removed += tx.execute(
                &format!("DELETE FROM {table} WHERE owner_user_id != ?1"),
                [owner],
            )?;
        }
        if removed > 0 {
            Self::bump(&tx)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// 读目录：只读本地，不联网。
    pub fn read(
        &self,
        epoch: RequestEpoch,
        mode: SafeMode,
    ) -> Result<ArtistDirectorySnapshot, DirectoryError> {
        let owner = self.owner(epoch)?;
        let (running, failed) = self.run_state(&owner);
        let conn = self.store.conn();
        let snapshot = rows::snapshot(&conn, &self.receipts, &owner, mode, running, failed)?;
        drop(conn);
        self.account.while_active(epoch, || ())?;
        Ok(snapshot)
    }

    /// 这个账号正在进行的一轮与上一轮没读完的原因。
    fn run_state(&self, owner: &str) -> (Option<Run>, Option<Failure>) {
        let runs = self.runs();
        let running = runs
            .flight
            .as_ref()
            .filter(|run| run.inner.owner == owner && !run.cancelled())
            .cloned();
        let failed = runs
            .failed
            .as_ref()
            .filter(|(failed, _)| failed == owner)
            .map(|(_, failure)| failure.clone());
        (running, failed)
    }
}
