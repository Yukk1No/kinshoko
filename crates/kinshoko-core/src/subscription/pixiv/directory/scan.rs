//! 读关注名单：公开与非公开两组逐页读，每页一个短事务提交；整轮读完整才换代。

use std::collections::HashSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use rusqlite::{Connection, params};
use serde_json::Value;

use super::page::{Page, Visibility, first_path};
use super::{ArtistDirectory, DirectoryError, DirectoryIntent, DirectorySync, Run, RunInner, rows};
use crate::error_projection::Failure;
use crate::subscription::pace::Priority;
use crate::subscription::pixiv::{PixivSource, ProfileError};
use crate::subscription::{SourceError, StoreError};

/// 读完整之后，打开目录时隔多久看一次两组第一页。
const HEAD_TTL: i64 = 15 * 60 * 1_000;
/// 读完整之后，隔多久再完整读一次（第一页没变也读）。
const FULL_TTL: i64 = 24 * 60 * 60 * 1_000;
/// 一组最多读这么多页，防止接口给出兜圈子的下一页。
const MAX_PAGES: usize = 1_000;

/// 读关注名单的一页（pixiv 客户端接口，测试里换成脚本）。
pub trait FollowPages {
    /// GET 一页：`path` 是第一页的路径或上一页给的下一页地址。
    fn follow_page(&mut self, path: &str, priority: Priority) -> Result<Value, SourceError>;
}

impl FollowPages for PixivSource {
    fn follow_page(&mut self, path: &str, priority: Priority) -> Result<Value, SourceError> {
        self.priority = priority;
        self.get(path)
    }
}

fn failure(reason: SourceError) -> Failure {
    Failure::project(ProfileError::Source(reason))
}

impl ArtistDirectory {
    /// 按意图决定要不要开始一轮。已有同一账号、同一登录的一轮在读时加入它，不另开。
    /// 返回现在的读状态；要开始新的一轮时还返回它，调用方在后台线程里调 [`Self::synchronize`]。
    pub fn start(
        &self,
        epoch: crate::subscription::pixiv::RequestEpoch,
        intent: DirectoryIntent,
        now: i64,
    ) -> Result<(DirectorySync, Option<Run>), DirectoryError> {
        let owner = self.owner(epoch)?;
        let mut runs = self.runs();
        if runs
            .flight
            .as_ref()
            .is_some_and(|run| run.inner.epoch != epoch || run.cancelled())
            && let Some(stale) = runs.flight.take()
        {
            stale.inner.cancel.store(true, Ordering::SeqCst);
        }
        let mut launch = None;
        match &intent {
            DirectoryIntent::Cancel { run_id } => {
                if runs
                    .flight
                    .as_ref()
                    .is_some_and(|run| run.inner.id == *run_id)
                    && let Some(run) = runs.flight.take()
                {
                    run.inner.cancel.store(true, Ordering::SeqCst);
                    runs.failed = Some((owner.clone(), failure(SourceError::Cancelled)));
                }
            }
            DirectoryIntent::Full if runs.flight.is_some() => {
                // 正在读的一轮只看第一页时，改成读完整。
                if let Some(run) = &runs.flight {
                    run.inner.heads_only.store(false, Ordering::SeqCst);
                }
            }
            _ if runs.flight.is_some() => {}
            DirectoryIntent::EnsureFresh | DirectoryIntent::Full => {
                let full = intent == DirectoryIntent::Full;
                let failed = runs.failed.as_ref().is_some_and(|(o, _)| *o == owner);
                launch = self.begin(epoch, &owner, full, failed, now)?;
                if launch.is_some() {
                    runs.failed = None;
                }
                runs.flight = launch.clone();
            }
        }
        let running = runs.flight.clone();
        let failed = runs
            .failed
            .as_ref()
            .filter(|(o, _)| *o == owner)
            .map(|(_, f)| f.clone());
        let conn = self.store.conn();
        let state = rows::sync_state(&conn, &owner, running.as_ref(), failed)?;
        Ok((state, launch))
    }

    /// 要读时记下新的一轮：丢掉上次没读完的页，记下这一轮的代号。
    fn begin(
        &self,
        epoch: crate::subscription::pixiv::RequestEpoch,
        owner: &str,
        full: bool,
        failed: bool,
        now: i64,
    ) -> Result<Option<Run>, DirectoryError> {
        let id = uuid::Uuid::now_v7().simple().to_string();
        self.transaction(epoch, |tx| {
            Self::ensure_owner(tx, owner)?;
            let (complete_at, head_at): (Option<i64>, Option<i64>) = tx.query_row(
                "SELECT CASE WHEN committed_generation IS NULL THEN NULL ELSE last_full_sync_at END,
                        last_head_check_at
                 FROM pixiv_follow_sync WHERE owner_user_id = ?1",
                [owner],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let within = |at: Option<i64>, ttl: i64| {
                at.is_some_and(|at| (0..ttl).contains(&now.saturating_sub(at)))
            };
            let baseline_fresh = within(complete_at, FULL_TTL);
            if !full && !failed && baseline_fresh && within(head_at, HEAD_TTL) {
                return Ok(None);
            }
            discard_candidate(tx, owner)?;
            tx.execute(
                "UPDATE pixiv_follow_sync SET candidate_generation = ?2 WHERE owner_user_id = ?1",
                params![owner, id],
            )?;
            let started_revision = Self::bump(tx)?;
            Ok(Some(Run {
                inner: Arc::new(RunInner {
                    owner: owner.to_owned(),
                    epoch,
                    id: id.clone(),
                    cancel: Arc::new(AtomicBool::new(false)),
                    heads_only: AtomicBool::new(!full && baseline_fresh),
                    started_revision,
                    pages: AtomicU32::new(0),
                    artists: AtomicU32::new(0),
                }),
            }))
        })
    }

    /// 读完这一轮（在后台线程里调）。每页提交后调 `changed`；结束时（读完、失败或取消）也调一次。
    /// 等 pixiv 回应时不拿锁，也不开着 SQLite 事务。
    pub fn synchronize(
        &self,
        run: Run,
        pages: &mut impl FollowPages,
        now: impl Fn() -> i64,
        changed: impl Fn(),
    ) {
        let result = self.scan(&run, pages, &now, &changed);
        {
            let mut runs = self.runs();
            let current = runs
                .flight
                .as_ref()
                .is_some_and(|flight| Arc::ptr_eq(&flight.inner, &run.inner));
            if current {
                runs.flight = None;
                if let Err(reason) = &result {
                    runs.failed = Some((run.inner.owner.clone(), failure(reason.clone())));
                }
            }
        }
        if result.is_err() {
            // 只丢这一轮读到的页；已提交的一代不动。
            let _ = self.transaction(run.inner.epoch, |tx| {
                if is_candidate(tx, &run)? {
                    discard_candidate(tx, &run.inner.owner)?;
                    Self::bump(tx)?;
                }
                Ok(())
            });
        }
        changed();
    }

    fn scan(
        &self,
        run: &Run,
        pages: &mut impl FollowPages,
        now: &impl Fn() -> i64,
        changed: &impl Fn(),
    ) -> Result<(), SourceError> {
        let owner = run.inner.owner.as_str();
        let mut fetch = |path: &str, priority: Priority, visibility: Visibility| {
            if run.cancelled() {
                return Err(SourceError::Cancelled);
            }
            self.account.while_active(run.inner.epoch, || ())?;
            let value = pages.follow_page(path, priority)?;
            if run.cancelled() {
                return Err(SourceError::Cancelled);
            }
            Page::parse(&value, owner, visibility)
        };
        // 两组第一页：第一页给打开目录的人等着，排在后台检查前面。
        let mut heads = Vec::new();
        let mut streams = Vec::new();
        for (i, visibility) in Visibility::BOTH.into_iter().enumerate() {
            let priority = if i == 0 {
                Priority::Foreground
            } else {
                Priority::Background
            };
            let page = fetch(&first_path(owner, visibility), priority, visibility)?;
            heads.push(page.fingerprint());
            let staged = self.stage(run, visibility, 0, &page, now())?;
            changed();
            streams.push((visibility, staged, page.next));
        }
        let heads = serde_json::to_string(&heads).expect("head fingerprints serialize");
        let unchanged = {
            let conn = self.store.conn();
            conn.query_row(
                "SELECT heads = ?2 FROM pixiv_follow_sync WHERE owner_user_id = ?1",
                params![owner, heads],
                |r| r.get::<_, Option<bool>>(0),
            )
            .map_err(StoreError::from)?
            .unwrap_or(false)
        };
        if unchanged && run.inner.heads_only.load(Ordering::SeqCst) {
            return self.finish_head_check(run, now());
        }
        for (visibility, mut ordinal, mut next) in streams {
            let mut seen = HashSet::new();
            let mut followed_pages = 0;
            while let Some(url) = next.take() {
                if !seen.insert(url.clone()) || seen.len() > MAX_PAGES {
                    return Err(SourceError::Unreadable);
                }
                let page = fetch(&url, Priority::Background, visibility)?;
                ordinal += self.stage(run, visibility, ordinal, &page, now())?;
                changed();
                next = page.next;
                followed_pages += 1;
            }
            // 读了不止一页时，再看一次第一页：读的途中名单前面变了，后面的页可能错开，这轮不算完整。
            if followed_pages > 0 {
                let head = fetch(
                    &first_path(owner, visibility),
                    Priority::Background,
                    visibility,
                )?;
                let index = Visibility::BOTH
                    .iter()
                    .position(|v| *v == visibility)
                    .expect("visibility is listed");
                let expected: Vec<String> =
                    serde_json::from_str(&heads).expect("head fingerprints parse");
                if head.fingerprint() != expected[index] {
                    return Err(SourceError::Unreadable);
                }
            }
        }
        self.commit(run, &heads, now())
    }

    /// 把一页记进这一轮，返回这一页有几位画师（用作下一页的起始序号）。
    pub(super) fn stage(
        &self,
        run: &Run,
        visibility: Visibility,
        ordinal: usize,
        page: &Page,
        now: i64,
    ) -> Result<usize, SourceError> {
        self.transaction(run.inner.epoch, |tx| {
            if !is_candidate(tx, run)? {
                return Err(SourceError::Cancelled.into());
            }
            let mut insert = tx.prepare_cached(
                "INSERT INTO pixiv_follow_member (owner_user_id, generation, visibility, artist_id,
                                                  ordinal, observed_at, name, avatar_url, preview_works)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT DO NOTHING",
            )?;
            for (i, member) in page.members.iter().enumerate() {
                insert.execute(params![
                    run.inner.owner,
                    run.inner.id,
                    visibility.as_str(),
                    member.id,
                    i64::try_from(ordinal + i).unwrap_or(i64::MAX),
                    now,
                    member.name,
                    member.avatar,
                    serde_json::to_string(&member.previews).expect("previews serialize"),
                ])?;
            }
            Self::bump(tx)?;
            Ok(())
        })
        .map_err(source_reason)?;
        run.inner.pages.fetch_add(1, Ordering::SeqCst);
        run.inner.artists.fetch_add(
            u32::try_from(page.members.len()).unwrap_or(u32::MAX),
            Ordering::SeqCst,
        );
        Ok(page.members.len())
    }

    /// 第一页和上次一样：只记下这次核对的时间，丢掉这一轮读到的第一页。
    fn finish_head_check(&self, run: &Run, now: i64) -> Result<(), SourceError> {
        self.transaction(run.inner.epoch, |tx| {
            if !is_candidate(tx, run)? || run.cancelled() {
                return Err(SourceError::Cancelled.into());
            }
            discard_candidate(tx, &run.inner.owner)?;
            tx.execute(
                "UPDATE pixiv_follow_sync SET last_head_check_at = ?2 WHERE owner_user_id = ?1",
                params![run.inner.owner, now],
            )?;
            Self::bump(tx)?;
            Ok(())
        })
        .map_err(source_reason)
    }

    /// 整轮读完整：换成这一代，丢掉上一代与这一轮开始前写的关注。
    fn commit(&self, run: &Run, heads: &str, now: i64) -> Result<(), SourceError> {
        self.transaction(run.inner.epoch, |tx| {
            if !is_candidate(tx, run)? || run.cancelled() {
                return Err(SourceError::Cancelled.into());
            }
            tx.execute(
                "UPDATE pixiv_follow_sync
                 SET committed_generation = candidate_generation, candidate_generation = NULL,
                     last_full_sync_at = ?2, last_head_check_at = ?2, heads = ?3
                 WHERE owner_user_id = ?1",
                params![run.inner.owner, now, heads],
            )?;
            tx.execute(
                "DELETE FROM pixiv_follow_member WHERE owner_user_id = ?1 AND generation != ?2",
                params![run.inner.owner, run.inner.id],
            )?;
            tx.execute(
                "DELETE FROM pixiv_follow_write WHERE owner_user_id = ?1 AND revision < ?2",
                params![run.inner.owner, run.inner.started_revision],
            )?;
            Self::bump(tx)?;
            Ok(())
        })
        .map_err(source_reason)
    }
}

/// 数据库里记的这一轮还是 `run`。
fn is_candidate(conn: &Connection, run: &Run) -> Result<bool, rusqlite::Error> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM pixiv_follow_sync
                       WHERE owner_user_id = ?1 AND candidate_generation = ?2)",
        params![run.inner.owner, run.inner.id],
        |r| r.get(0),
    )
}

/// 丢掉这个账号还没读完整的那一轮读到的页。
fn discard_candidate(conn: &Connection, owner: &str) -> Result<(), rusqlite::Error> {
    conn.execute(
        "DELETE FROM pixiv_follow_member
         WHERE owner_user_id = ?1
           AND generation != COALESCE((SELECT committed_generation FROM pixiv_follow_sync
                                       WHERE owner_user_id = ?1), '')",
        [owner],
    )?;
    conn.execute(
        "UPDATE pixiv_follow_sync SET candidate_generation = NULL WHERE owner_user_id = ?1",
        [owner],
    )?;
    Ok(())
}

/// 读取线程只报来源的原因：记录写不进时是 `Store`。
fn source_reason(error: DirectoryError) -> SourceError {
    match error {
        DirectoryError::Source(reason) => reason,
        _ => SourceError::Store,
    }
}
