//! Subscription receipts, recent collections and roster previews.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{SourceId, Store, StoreError};
use crate::subscription::SourceError;

const SCAN_ROWS_PER_IMAGE: u64 = 4;

/// 扫描路径取各作品最小页；计划测试与生产调用共用这一条，防止两份 SQL 悄悄分叉。
pub(in crate::subscription) const SCAN_FIRST_PAGES_SQL: &str =
    "SELECT w.subscription_id, w.library_id, p.image_id, w.explicit
                 FROM received_work w
                 JOIN received_page p ON p.library_id = w.library_id AND p.source = w.source
                                      AND p.work_id = w.work_id
                 WHERE w.outcome = 'collected' AND w.subscription_id != ''
                   AND p.page = (SELECT MIN(q.page) FROM received_page q
                                 WHERE q.library_id = w.library_id AND q.source = w.source
                                   AND q.work_id = w.work_id)
                 ORDER BY w.subscription_id, w.received_at DESC, w.work_id DESC,
                          w.library_id, w.source";

/// 订阅收进来的一张图（一页），订阅页“最近收进来的图”用。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReceivedImage {
    pub library_id: String,
    pub image_id: String,
    pub subscription_id: String,
    pub work_id: String,
    pub page: u32,
    /// 来源把作品标为成人内容；安全模式开着时订阅页不显示。
    pub explicit: bool,
    /// 画师还没在订阅页看过。
    pub new: bool,
    #[ts(type = "number")]
    pub received_at: i64,
}

/// 一条订阅收进来的图的概况，画师页的卡片用：有几张、最近一次什么时候、最近几个作品的首页。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SubscriptionPreview {
    pub subscription_id: String,
    /// 收进来的图（页）一共几张，包括改资料库之前收进旧库的。
    pub received: u32,
    /// 最近一次收进图的时间（Unix 毫秒）；还没收过时为空。
    #[ts(type = "number | null")]
    pub last_received_at: Option<i64>,
    /// 最近收进来的几个作品的首页，从新到旧；同毫秒并列按 `work_id` 降序、
    /// `library_id` 与 `source` 升序。
    pub images: Vec<PreviewImage>,
}

/// 概况里的一张图。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PreviewImage {
    pub library_id: String,
    pub image_id: String,
    /// 来源把作品标为成人内容；安全模式开着时不显示。
    pub explicit: bool,
}

/// 一个作品的收取结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::subscription) enum Outcome {
    Collected,
    /// 动图（ugoira）不收，记下来不再看它。
    SkippedAnimation,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Collected => "collected",
            Outcome::SkippedAnimation => "skippedAnimation",
        }
    }
}

/// 画师在应用内浏览里亲手收的作品（#461）记在这个“订阅”名下：不属于任何一条订阅，不算新图，
/// 也不出现在订阅页“最近收进来的图”里。之后自动订阅遇到它时当作已收，不再收第二份。
pub(in crate::subscription) const BY_HAND: &str = "";

/// 一个已收作品的身份：哪个资料库的哪个来源作品。
pub(in crate::subscription) struct WorkKey<'a> {
    pub(in crate::subscription) library_id: &'a str,
    pub(in crate::subscription) source: SourceId,
    pub(in crate::subscription) work_id: &'a str,
}

/// 收图概况：每条订阅收进来的页数与最后一次收图的时间，以及参与概况的作品数。
pub(in crate::subscription) struct ReceiptStats {
    by_subscription: HashMap<String, (u32, Option<i64>)>,
    work_count: u64,
}

impl ReceiptStats {
    pub(in crate::subscription) fn by_subscription(&self) -> &HashMap<String, (u32, Option<i64>)> {
        &self.by_subscription
    }
}

/// 收图概况的缓存：收图记录没变（版本号相同）时不再重算。
#[derive(Default)]
pub(super) struct ReceiptCache(Mutex<Option<(i64, Arc<ReceiptStats>)>>);

impl ReceiptCache {
    fn get(&self, conn: &rusqlite::Connection) -> Result<Arc<ReceiptStats>, rusqlite::Error> {
        let version: i64 = conn.query_row(
            "SELECT receipts FROM artist_directory_revision WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((cached, received)) = slot.as_ref()
            && *cached == version
        {
            return Ok(received.clone());
        }
        let received = Arc::new(receipt_stats(conn)?);
        if conn.is_autocommit() {
            *slot = Some((version, received.clone()));
        }
        Ok(received)
    }
}

fn receipt_stats(conn: &rusqlite::Connection) -> Result<ReceiptStats, rusqlite::Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT w.subscription_id, COUNT(*), MAX(p.received_at)
         FROM received_page p
         JOIN received_work w USING (library_id, source, work_id)
         WHERE w.outcome = 'collected' AND w.subscription_id != ''
         GROUP BY w.subscription_id",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
    let by_subscription = rows.collect::<Result<_, _>>()?;
    let work_count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM received_work
         WHERE outcome = 'collected' AND subscription_id != ''",
        [],
        |r| r.get(0),
    )?;
    Ok(ReceiptStats {
        by_subscription,
        work_count: work_count as u64,
    })
}

impl Store {
    pub(in crate::subscription) fn receipt_stats(
        &self,
        conn: &rusqlite::Connection,
    ) -> Result<Arc<ReceiptStats>, rusqlite::Error> {
        self.receipt_stats.get(conn)
    }
}

fn push_first_page(
    first_page: &mut rusqlite::Statement<'_>,
    preview: &mut SubscriptionPreview,
    per: u32,
    library_id: String,
    source: String,
    work_id: String,
    explicit: bool,
) -> Result<(), rusqlite::Error> {
    if preview.images.len() >= per as usize {
        return Ok(());
    }
    let image_id: Option<String> = first_page
        .query_row(params![library_id, source, work_id], |r| r.get(0))
        .optional()?;
    if let Some(image_id) = image_id {
        preview.images.push(PreviewImage {
            library_id,
            image_id,
            explicit,
        });
    }
    Ok(())
}

impl Store {
    /// 每条订阅收进来的图的概况；`per` 是每条最多带几个作品的首页。没收过图的订阅不在里面。
    pub fn previews(&self, per: u32) -> Result<Vec<SubscriptionPreview>, StoreError> {
        let conn = self.conn();
        let stats = self.receipt_stats(&conn)?;
        let mut out: Vec<SubscriptionPreview> = stats
            .by_subscription()
            .iter()
            .map(
                |(subscription_id, (received, last_received_at))| SubscriptionPreview {
                    subscription_id: subscription_id.clone(),
                    received: *received,
                    last_received_at: *last_received_at,
                    images: Vec::new(),
                },
            )
            .collect();
        out.sort_by(|a, b| a.subscription_id.cmp(&b.subscription_id));
        if per == 0 {
            return Ok(out);
        }
        let scan_rows = (out.len() as u64)
            .saturating_mul(u64::from(per))
            .saturating_mul(SCAN_ROWS_PER_IMAGE);
        if stats.work_count <= scan_rows {
            let mut works = conn.prepare_cached(SCAN_FIRST_PAGES_SQL)?;
            let rows = works.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            })?;
            let mut position = 0;
            let mut filled = 0;
            for row in rows {
                let (id, library_id, image_id, explicit) = row?;
                while position < out.len() && out[position].subscription_id.as_str() < id.as_str() {
                    position += 1;
                }
                if position == out.len() {
                    break;
                }
                if out[position].subscription_id != id || out[position].images.len() >= per as usize
                {
                    continue;
                }
                out[position].images.push(PreviewImage {
                    library_id,
                    image_id,
                    explicit,
                });
                if out[position].images.len() >= per as usize {
                    filled += 1;
                    if filled == out.len() {
                        break;
                    }
                }
            }
        } else {
            let mut first_page = conn.prepare_cached(
                "SELECT image_id FROM received_page
                 WHERE library_id = ?1 AND source = ?2 AND work_id = ?3
                 ORDER BY page LIMIT 1",
            )?;
            let mut works = conn.prepare_cached(
                "SELECT library_id, source, work_id, explicit
                 FROM received_work
                 WHERE subscription_id = ?1 AND outcome = 'collected' AND subscription_id != ''
                 ORDER BY received_at DESC, work_id DESC, library_id, source",
            )?;
            for preview in &mut out {
                let rows = works.query_map([preview.subscription_id.as_str()], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, bool>(3)?,
                    ))
                })?;
                for row in rows {
                    if preview.images.len() >= per as usize {
                        break;
                    }
                    let (library_id, source, work_id, explicit) = row?;
                    push_first_page(
                        &mut first_page,
                        preview,
                        per,
                        library_id,
                        source,
                        work_id,
                        explicit,
                    )?;
                }
            }
        }
        Ok(out)
    }

    /// 记下检查没完成的原因；检查时间不变，下次照常到期。
    pub fn note_error(&self, id: &str, error: &SourceError, at: i64) -> Result<(), StoreError> {
        self.conn().execute(
            "UPDATE subscription SET last_error = ?2, last_failed_at = ?3 WHERE id = ?1",
            params![
                id,
                serde_json::to_string(error).expect("检查错误可以序列化"),
                at
            ],
        )?;
        Ok(())
    }

    pub(in crate::subscription) fn is_received(
        &self,
        key: &WorkKey<'_>,
    ) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM received_work WHERE library_id = ?1 AND source = ?2 AND work_id = ?3",
                params![key.library_id, key.source.as_str(), key.work_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// 这条订阅自己收过（或跳过）这个作品：来源可以在这里停止翻页，收的时候也不再收它。别的订阅
    /// 收进同一个资料库的作品不算，免得新订阅一开始就停在别人收过的作品上。收进哪个资料库不管：
    /// 改了资料库以后只收新作，改之前收进旧库的不会再收进新库一遍。
    pub(in crate::subscription) fn received_by(
        &self,
        subscription_id: &str,
        key: &WorkKey<'_>,
    ) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM received_work
                 WHERE source = ?1 AND work_id = ?2 AND subscription_id = ?3",
                params![key.source.as_str(), key.work_id, subscription_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    pub(in crate::subscription) fn received_pages(
        &self,
        key: &WorkKey<'_>,
        page_count: u32,
    ) -> Result<HashSet<u32>, StoreError> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT page FROM received_page WHERE library_id = ?1 AND source = ?2 AND work_id = ?3
             AND (source_page_verified OR (page = 0 AND ?4 = 1))",
        )?;
        let pages = stmt.query_map(
            params![key.library_id, key.source.as_str(), key.work_id, page_count],
            |r| r.get(0),
        )?;
        Ok(pages.collect::<Result<_, _>>()?)
    }

    pub(in crate::subscription) fn record_page(
        &self,
        key: &WorkKey<'_>,
        page: u32,
        image_id: &str,
        now: i64,
    ) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO superseded_received_page
             SELECT library_id, source, work_id, page, image_id, received_at FROM received_page
             WHERE library_id = ?1 AND source = ?2 AND work_id = ?3 AND page = ?4
               AND NOT source_page_verified",
            params![key.library_id, key.source.as_str(), key.work_id, page],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO received_page (library_id, source, work_id, page, image_id,
                                                   received_at, source_page_verified)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
            params![
                key.library_id,
                key.source.as_str(),
                key.work_id,
                page,
                image_id,
                now
            ],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Automatic collection consumes the retry only with the work receipt.
    /// Page receipts survive either write failing, so a retry can skip those pages.
    pub(in crate::subscription) fn record_work(
        &self,
        key: &WorkKey<'_>,
        subscription_id: &str,
        outcome: Outcome,
        explicit: bool,
        now: i64,
    ) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT OR IGNORE INTO received_work (library_id, source, work_id, subscription_id,
                                                  outcome, explicit, received_at, seen)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                key.library_id,
                key.source.as_str(),
                key.work_id,
                subscription_id,
                outcome.as_str(),
                explicit,
                now,
                // 跳过的作品没有新图；亲手收的图画师已经看过。
                outcome != Outcome::Collected || subscription_id == BY_HAND
            ],
        )?;
        if outcome == Outcome::Collected && subscription_id != BY_HAND {
            Self::clear_failure_in(&tx, subscription_id, key.source, key.work_id)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// 新图数量：收进来、画师还没在订阅页看过的图（按页计）。`include_explicit` 为假时不计成人作品
    /// （安全模式开着时，入口与托盘上的数量也不透露它们）。
    pub fn new_count(&self, include_explicit: bool) -> Result<u32, StoreError> {
        Ok(self.conn().query_row(
            "SELECT COUNT(*) FROM received_page p
             JOIN received_work w USING (library_id, source, work_id)
             WHERE w.seen = 0 AND w.outcome = 'collected' AND (?1 OR w.explicit = 0)",
            [include_explicit],
            |r| r.get(0),
        )?)
    }

    /// 画师看过了订阅页：全部新图标为已看。
    pub fn mark_seen(&self) -> Result<(), StoreError> {
        self.conn()
            .execute("UPDATE received_work SET seen = 1 WHERE seen = 0", [])?;
        Ok(())
    }

    /// 最近收进来的图，从新到旧。
    pub fn recent(&self, limit: u32) -> Result<Vec<ReceivedImage>, StoreError> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT p.library_id, p.image_id, w.subscription_id, p.work_id, p.page, w.explicit,
                    w.seen = 0, p.received_at
             FROM received_page p
             JOIN received_work w USING (library_id, source, work_id)
             WHERE w.outcome = 'collected' AND w.subscription_id != ''
             ORDER BY p.received_at DESC, p.work_id DESC, p.page
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit], |r| {
            Ok(ReceivedImage {
                library_id: r.get(0)?,
                image_id: r.get(1)?,
                subscription_id: r.get(2)?,
                work_id: r.get(3)?,
                page: r.get(4)?,
                explicit: r.get(5)?,
                new: r.get(6)?,
                received_at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
}
