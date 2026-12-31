//! 订阅名单与已收作品，存在本设备数据目录的 `subscriptions.db`。

use std::collections::HashSet;
use std::fmt;
use std::path::Path;
use std::sync::{Condvar, Mutex, OnceLock};

use rusqlite::{Connection, OptionalExtension, params};
use rusqlite_migration::{M, Migrations};

use super::{Backlog, NewSubscription, SourceId, Subscription, Target};

mod collection;
mod failures;

use collection::ReceiptCache;
pub(in crate::subscription) use collection::ReceiptStats;
pub(super) use collection::{BY_HAND, Outcome, WorkKey};
pub use collection::{PreviewImage, ReceivedImage, SubscriptionPreview};
mod listed;
pub(super) use listed::BookmarkBaseline;
mod moved;
pub(super) mod receipts;
mod roster;

pub use roster::SubscriptionRead;

pub use receipts::{Coverage, ReceiptLibrary, Received, Resolution, ResolveTarget};
pub use receipts::{ResolveError, WorkPages};
mod window;

pub use moved::{MovedPage, MovedWork, OldPage};
pub(super) use window::Window;

const FILE: &str = "subscriptions.db";
/// 一个作品失败这么多次后不再重试，也不再让来源为它翻到底。
const MAX_ATTEMPTS: u32 = 5;

fn migrations() -> Migrations<'static> {
    Migrations::new(vec![
        M::up(include_str!("../migrations/0368_subscription.sql")),
        M::up(include_str!("../migrations/0369_backlog.sql")),
        M::up(include_str!("../migrations/0371_bookmarks.sql")),
        M::up(include_str!("../migrations/0461_received_by.sql")),
        M::up(include_str!(
            "../migrations/0462_source_page_and_artist_profile.sql"
        )),
        M::up(include_str!("../migrations/0970_artist_directory.sql")),
        M::up(include_str!(
            "../migrations/0971_artist_directory_revision.sql"
        )),
        M::up(include_str!(
            "../migrations/0978_subscription_receipt_indexes.sql"
        )),
        M::up(include_str!(
            "../migrations/0982_received_work_seen_revision.sql"
        )),
        M::up(include_str!("../migrations/1053_pixiv_first_page.sql")),
        M::up(include_str!("../migrations/1054_bookmark_owner.sql")),
    ])
}

const IMAGE_INDEX: &str = include_str!("../migrations/1055_received_page_by_image.sql");

// #1664 used v12 for just this index. Keep the rollback path to v1.3.1 open and
// never rewrite the version of a database that has already reached v12.
fn prepare_schema(conn: &mut Connection) -> Result<(), StoreError> {
    let migrations = migrations();
    if usize::from(migrations.current_version(conn)?) == 12 && is_candidate_v12(conn)? {
        return Ok(());
    }
    migrations.to_latest(conn)?;
    if image_index_matches(conn)? == Some(true) {
        return Ok(());
    }

    // Recheck under the write lock in case another opener installed it first.
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    match image_index_matches(&tx)? {
        Some(true) => {}
        Some(false) => {
            tx.execute_batch("DROP INDEX received_page_by_image")?;
            tx.execute_batch(IMAGE_INDEX)?;
        }
        None => tx.execute_batch(IMAGE_INDEX)?,
    }
    tx.commit()?;
    Ok(())
}

// Only an ordinary, non-unique index on this table is ours to replace.
fn image_index_matches(conn: &Connection) -> rusqlite::Result<Option<bool>> {
    conn.query_row(
        "SELECT partial = 0 AND (
             SELECT count(*) = 2 AND count(*) FILTER (
                 WHERE coll = 'BINARY' AND [desc] = 0 AND
                       ((seqno = 0 AND name = 'library_id') OR (seqno = 1 AND name = 'image_id'))
             ) = 2
             FROM pragma_index_xinfo('received_page_by_image') WHERE [key] = 1
         )
         FROM pragma_index_list('received_page')
         WHERE name = 'received_page_by_image' COLLATE NOCASE AND [unique] = 0",
        [],
        |row| row.get(0),
    )
    .optional()
}

fn is_candidate_v12(conn: &Connection) -> Result<bool, StoreError> {
    if image_index_matches(conn)? != Some(true) {
        return Ok(false);
    }
    // Compare all other application DDL against the actual v11 migrations.
    // Ignore SQLite statistics and checkout-specific line endings.
    fn schema(db: &Connection) -> rusqlite::Result<Vec<String>> {
        db.prepare(
            "SELECT sql FROM sqlite_schema
             WHERE name NOT GLOB 'sqlite_*'
               AND NOT (type = 'index' AND name = 'received_page_by_image')
             ORDER BY type, name",
        )?
        .query_map([], |row| Ok(row.get::<_, String>(0)?.replace("\r\n", "\n")))?
        .collect()
    }
    let mut reference = Connection::open_in_memory()?;
    migrations().to_version(&mut reference, 11)?;
    Ok(schema(conn)? == schema(&reference)?)
}

#[derive(Debug)]
pub enum StoreError {
    Io(std::io::Error),
    Sqlite(rusqlite::Error),
    Migration(rusqlite_migration::Error),
    /// 没有这条订阅（已被删掉）。
    UnknownSubscription,
    /// 新库里已经记着这个作品，不能把旧库的记录移过去。
    AlreadyReceived,
    /// 作品的记录已经不在原来那个库（之后又移过），这次移动或撤销作废。
    MovedElsewhere,
    InvalidWorkPages,
    /// 已经订阅过同一个对象（见 [`Target::same_subscription`]）。
    AlreadySubscribed,
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StoreError::Io(e) => write!(f, "订阅记录读写失败：{e}"),
            StoreError::Sqlite(e) => write!(f, "订阅记录读写失败：{e}"),
            StoreError::Migration(e) => write!(f, "订阅记录升级失败：{e}"),
            StoreError::UnknownSubscription => write!(f, "没有这条订阅"),
            StoreError::AlreadyReceived => write!(f, "新库里已经收过这个作品"),
            StoreError::InvalidWorkPages => write!(f, "invalid subscription work/page request"),
            StoreError::MovedElsewhere => write!(f, "这个作品的记录已经移到别处"),
            StoreError::AlreadySubscribed => write!(f, "already subscribed"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<std::io::Error> for StoreError {
    fn from(e: std::io::Error) -> Self {
        StoreError::Io(e)
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(e: rusqlite::Error) -> Self {
        StoreError::Sqlite(e)
    }
}

impl From<rusqlite_migration::Error> for StoreError {
    fn from(e: rusqlite_migration::Error) -> Self {
        StoreError::Migration(e)
    }
}

type WorkDetail = dyn Fn(&str) -> Result<Option<super::Work>, super::SourceError> + Send + Sync;

pub struct Store {
    pub(super) work_detail: OnceLock<Box<WorkDetail>>,
    conn: Mutex<Connection>,
    receipt_stats: ReceiptCache,
    claims: Mutex<HashSet<(SourceId, String)>>,
    released: Condvar,
}

impl Store {
    /// 打开 `dir/subscriptions.db`；没有时新建。
    pub fn open(dir: &Path) -> Result<Store, StoreError> {
        std::fs::create_dir_all(dir)?;
        let mut conn = crate::sqlite::open(dir.join(FILE))?;
        prepare_schema(&mut conn)?;
        Ok(Store {
            work_detail: OnceLock::new(),
            conn: Mutex::new(conn),
            receipt_stats: ReceiptCache::default(),
            claims: Mutex::default(),
            released: Condvar::new(),
        })
    }

    /// A foreground detail lookup for manual collections with an ambiguous page.
    pub fn set_work_detail_reader(
        &self,
        read: impl Fn(&str) -> Result<Option<super::Work>, super::SourceError> + Send + Sync + 'static,
    ) {
        assert!(self.work_detail.set(Box::new(read)).is_ok());
    }

    pub(super) fn conn(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 新建一条订阅。只收新作时，发布时间早于现在的作品一律不收；榜单不看发布时间，
    /// 每次收当时榜上的前若干名；收藏夹也不看发布时间，按收藏先后认新收藏（见 `listed_work`）。
    pub fn add(&self, new: NewSubscription, now: i64) -> Result<Subscription, StoreError> {
        Self::insert_in(&self.conn(), new, now)
    }

    pub(in crate::subscription) fn insert_in(
        conn: &Connection,
        new: NewSubscription,
        now: i64,
    ) -> Result<Subscription, StoreError> {
        let since = match (&new.target, new.backlog) {
            (Target::PixivRanking { .. } | Target::PixivBookmarks, _) => None,
            (_, Backlog::NewOnly) => Some(now),
            (_, Backlog::Recent { .. } | Backlog::All) => None,
        };
        let subscription = Subscription {
            id: uuid::Uuid::now_v7().simple().to_string(),
            // 新旧入口都从这里写：画师 ID 按同一种写法存，查重与目录才认得出是同一位。
            target: new.target.canonical(),
            name: new.name,
            library_id: new.library_id,
            include_explicit: new.include_explicit,
            include_manga: new.include_manga,
            backlog: new.backlog,
            private_backlog: new.private_backlog,
            since,
            skipped: 0,
            created_at: now,
            last_checked_at: None,
            last_error: None,
            last_failed_at: None,
        };
        conn.execute(
            "INSERT INTO subscription (id, source, target, name, library_id, include_explicit,
                                       include_manga, backlog, since, created_at, private_backlog)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                subscription.id,
                subscription.target.source().as_str(),
                serde_json::to_string(&subscription.target).expect("订阅对象可以序列化"),
                subscription.name,
                subscription.library_id,
                subscription.include_explicit,
                subscription.include_manga,
                serde_json::to_string(&subscription.backlog).expect("旧作选项可以序列化"),
                subscription.since,
                now,
                subscription
                    .private_backlog
                    .map(|b| serde_json::to_string(&b).expect("旧作选项可以序列化"))
            ],
        )?;
        Ok(subscription)
    }

    /// 删掉一条订阅。已收作品的记录保留：重新订阅也不会把删掉的图再下回来。收藏夹列出过的作品
    /// 不留：重新同步时按那时选的旧收藏重新定。
    pub fn remove(&self, id: &str) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        Self::remove_in(&tx, id)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::subscription) fn remove_in(tx: &Connection, id: &str) -> Result<(), StoreError> {
        let removed = tx.execute("DELETE FROM subscription WHERE id = ?1", [id])?;
        tx.execute("DELETE FROM listed_work WHERE subscription_id = ?1", [id])?;
        tx.execute("DELETE FROM page_limit WHERE subscription_id = ?1", [id])?;
        match removed {
            0 => Err(StoreError::UnknownSubscription),
            _ => Ok(()),
        }
    }

    /// 全部订阅，按建立先后。认不出的行（新版本写的来源或对象）略过。
    pub fn list(&self) -> Result<Vec<Subscription>, StoreError> {
        Self::list_in(&self.conn())
    }

    pub(in crate::subscription) fn list_in(
        conn: &Connection,
    ) -> Result<Vec<Subscription>, StoreError> {
        let mut stmt = conn.prepare_cached(
            "SELECT id, source, target, name, library_id, include_explicit, include_manga,
                    created_at, last_checked_at, last_error, last_failed_at, backlog, since,
                    private_backlog,
                    (SELECT COUNT(*) FROM received_work w
                     WHERE w.subscription_id = subscription.id AND w.outcome = 'skippedAnimation')
             FROM subscription ORDER BY created_at, id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                Subscription {
                    id: r.get(0)?,
                    target: Target::PixivBookmarks,
                    name: r.get(3)?,
                    library_id: r.get(4)?,
                    include_explicit: r.get(5)?,
                    include_manga: r.get(6)?,
                    backlog: r
                        .get::<_, String>(11)
                        .ok()
                        .and_then(|b| serde_json::from_str(&b).ok())
                        .unwrap_or(Backlog::All),
                    private_backlog: r
                        .get::<_, Option<String>>(13)?
                        .and_then(|b| serde_json::from_str(&b).ok()),
                    since: r.get(12)?,
                    skipped: r.get(14)?,
                    created_at: r.get(7)?,
                    last_checked_at: r.get(8)?,
                    last_error: r
                        .get::<_, Option<String>>(9)?
                        .and_then(|e| serde_json::from_str(&e).ok()),
                    last_failed_at: r.get(10)?,
                },
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (source, target, mut subscription) = row?;
            let Some(target) =
                SourceId::parse(&source).and_then(|_| serde_json::from_str::<Target>(&target).ok())
            else {
                continue;
            };
            subscription.target = target;
            out.push(subscription);
        }
        Ok(out)
    }

    /// 这条订阅还在（没被退订）。
    pub fn exists(&self, id: &str) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row("SELECT 1 FROM subscription WHERE id = ?1", [id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    /// 这条订阅还在、还收进 `library_id`：检查期间退订了或改了收进的库时为假，这次检查不再往旧库里收。
    pub fn still_collects_into(&self, id: &str, library_id: &str) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM subscription WHERE id = ?1 AND library_id = ?2",
                [id, library_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    pub fn get(&self, id: &str) -> Result<Subscription, StoreError> {
        self.list()?
            .into_iter()
            .find(|s| s.id == id)
            .ok_or(StoreError::UnknownSubscription)
    }

    /// 改订阅的漫画与成人作品选项；`top` 给了时还改榜单的名次（不是榜单时不管它）。资料库、
    /// 旧作与哪个榜单是订阅时定的，不再改。名次改小时已收的图留着（#366 不做自动清理）。
    pub fn set_options(
        &self,
        id: &str,
        include_explicit: bool,
        include_manga: bool,
        top: Option<u32>,
    ) -> Result<Subscription, StoreError> {
        let mut target = self.get(id)?.target;
        if let (Target::PixivRanking { top: current, .. }, Some(top)) = (&mut target, top) {
            *current = top;
        }
        // 先放开连接再读回来：`get` 也要它。
        let changed = self.conn().execute(
            "UPDATE subscription SET include_explicit = ?2, include_manga = ?3, target = ?4
             WHERE id = ?1",
            params![
                id,
                include_explicit,
                include_manga,
                serde_json::to_string(&target).expect("订阅对象可以序列化")
            ],
        )?;
        match changed {
            0 => Err(StoreError::UnknownSubscription),
            _ => self.get(id),
        }
    }

    /// 在 `tx` 里把一条订阅以后收进的资料库从 `old` 改成 `library_id`（见 [`Store::set_library`]）。
    pub(in crate::subscription) fn move_target_in(
        tx: &Connection,
        id: &str,
        old: &str,
        library_id: &str,
    ) -> Result<(), StoreError> {
        // 收了几页、剩下的等重试的作品：已收的页留在旧库，把它记作收过（不知道是不是成人作品时
        // 按成人算，安全模式下不露出），不再重试，免得在新库把已收的页再收一遍。
        tx.execute(
            "INSERT OR IGNORE INTO received_work (library_id, source, work_id, subscription_id,
                                                 outcome, explicit, received_at, seen)
             SELECT ?2, f.source, f.work_id, f.subscription_id, 'collected', 1,
                    MAX(p.received_at), 1
             FROM failed_work f
             JOIN received_page p
               ON p.library_id = ?2 AND p.source = f.source AND p.work_id = f.work_id
             WHERE f.subscription_id = ?1
             GROUP BY f.source, f.work_id",
            params![id, old],
        )?;
        tx.execute(
            "DELETE FROM failed_work
             WHERE subscription_id = ?1
               AND EXISTS (SELECT 1 FROM received_work w
                           WHERE w.library_id = ?2 AND w.source = failed_work.source
                             AND w.work_id = failed_work.work_id
                             AND w.subscription_id = ?1)",
            params![id, old],
        )?;
        tx.execute(
            "UPDATE subscription SET library_id = ?2 WHERE id = ?1",
            params![id, library_id],
        )?;
        Ok(())
    }

    /// 在 `tx` 里改一条订阅收不收成人作品与漫画。
    pub(in crate::subscription) fn set_flags_in(
        tx: &Connection,
        id: &str,
        include_explicit: bool,
        include_manga: bool,
    ) -> Result<(), StoreError> {
        tx.execute(
            "UPDATE subscription SET include_explicit = ?2, include_manga = ?3
             WHERE id = ?1 AND (include_explicit != ?2 OR include_manga != ?3)",
            params![id, include_explicit, include_manga],
        )?;
        Ok(())
    }

    /// 记下一次检查完成的时间。
    pub fn mark_checked(&self, id: &str, at: i64) -> Result<(), StoreError> {
        self.conn().execute(
            "UPDATE subscription SET last_checked_at = ?2, last_error = NULL, last_failed_at = NULL
             WHERE id = ?1",
            params![id, at],
        )?;
        Ok(())
    }

    /// 某个来源的退避：到 `until` 之前不检查。
    pub fn backoff(&self, source: SourceId) -> Result<Option<(i64, u32)>, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT until, level FROM backoff WHERE source = ?1",
                [source.as_str()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    }

    pub fn set_backoff(&self, source: SourceId, until: i64, level: u32) -> Result<(), StoreError> {
        self.conn().execute(
            "INSERT OR REPLACE INTO backoff (source, until, level) VALUES (?1, ?2, ?3)",
            params![source.as_str(), until, level],
        )?;
        Ok(())
    }

    pub(in crate::subscription) fn rate_limited(
        &self,
        source: SourceId,
        now: i64,
    ) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let existing: Option<(i64, u32)> = tx
            .query_row(
                "SELECT until, level FROM backoff WHERE source = ?1",
                [source.as_str()],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        if existing.is_none_or(|(until, _)| until <= now) {
            let level = existing.map_or(0, |(_, level)| level);
            tx.execute(
                "INSERT INTO backoff(source, until, level) VALUES (?1, ?2, ?3)
                 ON CONFLICT(source) DO UPDATE SET until = excluded.until, level = excluded.level",
                params![
                    source.as_str(),
                    now + super::schedule::backoff_ms(level),
                    level.saturating_add(1)
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(in crate::subscription) fn clear_observed_backoff(
        &self,
        source: SourceId,
        observed: (i64, u32),
    ) -> Result<(), StoreError> {
        self.conn().execute(
            "DELETE FROM backoff WHERE source = ?1 AND until = ?2 AND level = ?3",
            params![source.as_str(), observed.0, observed.1],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
