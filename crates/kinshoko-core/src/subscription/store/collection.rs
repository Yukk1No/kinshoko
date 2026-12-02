//! Subscription receipts, recent collections and roster previews.

use std::collections::HashSet;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{SourceId, Store, StoreError};
use crate::subscription::SourceError;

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
    /// 最近收进来的几个作品的首页，从新到旧。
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

impl Store {
    /// 每条订阅收进来的图的概况；`per` 是每条最多带几个作品的首页。没收过图的订阅不在里面。
    pub fn previews(&self, per: u32) -> Result<Vec<SubscriptionPreview>, StoreError> {
        let conn = self.conn();
        let mut stats = conn.prepare_cached(
            "SELECT w.subscription_id, COUNT(*), MAX(p.received_at)
             FROM received_page p
             JOIN received_work w USING (library_id, source, work_id)
             WHERE w.outcome = 'collected' AND w.subscription_id != ''
             GROUP BY w.subscription_id
             ORDER BY w.subscription_id",
        )?;
        let mut out: Vec<SubscriptionPreview> = stats
            .query_map([], |r| {
                Ok(SubscriptionPreview {
                    subscription_id: r.get(0)?,
                    received: r.get(1)?,
                    last_received_at: r.get(2)?,
                    images: Vec::new(),
                })
            })?
            .collect::<Result<_, _>>()?;
        let mut firsts = conn.prepare_cached(
            "SELECT subscription_id, library_id, image_id, explicit FROM (
                 SELECT w.subscription_id, p.library_id, p.image_id, w.explicit,
                        ROW_NUMBER() OVER (PARTITION BY w.subscription_id
                                           ORDER BY w.received_at DESC, p.work_id DESC) AS n
                 FROM received_page p
                 JOIN received_work w USING (library_id, source, work_id)
                 WHERE w.outcome = 'collected' AND w.subscription_id != ''
                   AND p.page = (SELECT MIN(q.page) FROM received_page q
                                 WHERE q.library_id = p.library_id AND q.source = p.source
                                   AND q.work_id = p.work_id)
             )
             WHERE n <= ?1
             ORDER BY subscription_id, n",
        )?;
        let rows = firsts.query_map([per], |r| {
            Ok((
                r.get::<_, String>(0)?,
                PreviewImage {
                    library_id: r.get(1)?,
                    image_id: r.get(2)?,
                    explicit: r.get(3)?,
                },
            ))
        })?;
        for row in rows {
            let (id, image) = row?;
            if let Ok(i) = out.binary_search_by(|p| p.subscription_id.as_str().cmp(&id)) {
                out[i].images.push(image);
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

    pub(in crate::subscription) fn record_work(
        &self,
        key: &WorkKey<'_>,
        subscription_id: &str,
        outcome: Outcome,
        explicit: bool,
        now: i64,
    ) -> Result<(), StoreError> {
        self.conn().execute(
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
