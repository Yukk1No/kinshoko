//! 截图收藏的放置记录（#149）：一次收藏在导入事务里登记自己贡献了什么。
//!
//! 每次用户动作带一个 `requestId`，每张截图得到一个后端生成的 `placementId`。记录与图片、来源、
//! 文件夹归属在同一个 SQLite 事务里提交，所以“库已写入、回执丢了”时仍能按同一 `requestId`
//! 认出这次写过什么；换位置（PR4）只按这些记录移动，前端不能自报“这张图是我建的”。

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::{Error, Library};
mod relinks;
pub use relinks::PlacementRelinks;

/// 一次收藏要在导入事务里登记的放置：按原图位置（绝对路径）分配好每项的 `placementId`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollectPlacement {
    request_id: String,
    slots: HashMap<String, String>,
}

impl CollectPlacement {
    /// `files` 为 (原图位置, placementId)。位置按导入记录来源时的写法（绝对路径）比对。
    pub fn new<'a>(
        request_id: impl Into<String>,
        files: impl IntoIterator<Item = (&'a Path, String)>,
    ) -> Self {
        Self {
            request_id: request_id.into(),
            slots: files
                .into_iter()
                .map(|(path, placement)| (location(path), placement))
                .collect(),
        }
    }

    /// 原图位置在放置记录里的写法。
    pub fn location_of(path: &Path) -> String {
        location(path)
    }

    pub fn request_id(&self) -> &str {
        &self.request_id
    }

    pub(super) fn slot(&self, location: &str) -> Option<&str> {
        self.slots.get(location).map(String::as_str)
    }
}

/// 与普通文件导入记来源时相同的写法。
pub(super) fn location(path: &Path) -> String {
    std::path::absolute(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned()
}

/// 已登记的一项放置：这次收藏对这张参考图做了哪些改变。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacementRecord {
    pub placement_id: String,
    pub request_id: String,
    pub location: String,
    pub image_id: String,
    /// 这次新建了参考图（否则合并到已有的图）。
    pub created: bool,
    /// 写进的文件夹；未归类为空。
    pub folder_id: Option<String>,
    /// 这次给图加上了这个文件夹（原本不在里面）。
    pub folder_added: bool,
    /// 这次给图加上了这条来源。
    pub source_added: bool,
    /// 后续阶段（历史关联、参考组改连）登记完以后的成员，JSON；还没登记时为空。
    pub members: Option<String>,
    pub recorded_at: i64,
}

pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS collect_placement (
    placement_id TEXT PRIMARY KEY,
    request_id   TEXT NOT NULL,
    location     TEXT NOT NULL,
    image_id     TEXT NOT NULL,
    created      INTEGER NOT NULL CHECK (created IN (0, 1)),
    folder_id    TEXT,
    folder_added INTEGER NOT NULL CHECK (folder_added IN (0, 1)),
    source_added INTEGER NOT NULL CHECK (source_added IN (0, 1)),
    members      TEXT,
    recorded_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS collect_placement_request ON collect_placement(request_id, location);
CREATE TABLE IF NOT EXISTS collect_relink (
    placement_id TEXT NOT NULL REFERENCES collect_placement(placement_id) ON DELETE CASCADE,
    group_id TEXT NOT NULL, member_id TEXT NOT NULL,
    confirmed INTEGER NOT NULL CHECK (confirmed IN (0, 1)),
    PRIMARY KEY (placement_id, group_id, member_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS collect_relink_pending ON collect_relink(group_id, member_id) WHERE confirmed=0;";

/// 这张图此刻在不在这个文件夹里。
pub(super) fn in_folder(conn: &Connection, folder: &str, image_id: &str) -> rusqlite::Result<bool> {
    conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM folder_member WHERE folder_id=?1 AND image_id=?2)",
    )?
    .query_row([folder, image_id], |row| row.get(0))
}

pub(super) struct Contribution<'a> {
    pub(super) placement_id: &'a str,
    pub(super) request_id: &'a str,
    pub(super) location: &'a str,
    pub(super) image_id: &'a str,
    pub(super) created: bool,
    pub(super) folder_id: Option<&'a str>,
    pub(super) folder_added: bool,
    pub(super) source_added: bool,
}

/// 在导入的同一事务里登记一项放置。同一次收藏（`requestId`）对同一原图重放、落到同一张参考图时
/// 保留第一次的记录：重启后用同一 `requestId` 重试，拿回的仍是第一次的 `placementId` 与“这次新建”。
/// 第一次的参考图已被永久删除、这次落到了另一张图时，旧记录不再指向任何东西，整行换成这次的。
pub(super) fn record(conn: &Connection, c: Contribution<'_>, now: i64) -> rusqlite::Result<()> {
    conn.prepare_cached(
        "DELETE FROM collect_placement WHERE request_id=?1 AND location=?2 AND image_id<>?3",
    )?
    .execute(params![c.request_id, c.location, c.image_id])?;
    conn.prepare_cached(
        "INSERT INTO collect_placement (placement_id, request_id, location, image_id,
             created, folder_id, folder_added, source_added, members, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9)
         ON CONFLICT (request_id, location) DO NOTHING",
    )?
    .execute(params![
        c.placement_id,
        c.request_id,
        c.location,
        c.image_id,
        c.created,
        c.folder_id,
        c.folder_added,
        c.source_added,
        now
    ])
    .map(drop)
}

fn row(row: &rusqlite::Row<'_>) -> rusqlite::Result<PlacementRecord> {
    Ok(PlacementRecord {
        placement_id: row.get(0)?,
        request_id: row.get(1)?,
        location: row.get(2)?,
        image_id: row.get(3)?,
        created: row.get(4)?,
        folder_id: row.get(5)?,
        folder_added: row.get(6)?,
        source_added: row.get(7)?,
        members: row.get(8)?,
        recorded_at: row.get(9)?,
    })
}

const COLUMNS: &str = "placement_id, request_id, location, image_id, created, folder_id,
                       folder_added, source_added, members, recorded_at";

pub(super) fn find(
    conn: &Connection,
    placement_id: &str,
) -> Result<Option<PlacementRecord>, Error> {
    Ok(conn
        .prepare_cached(&format!(
            "SELECT {COLUMNS} FROM collect_placement WHERE placement_id=?1"
        ))?
        .query_row([placement_id], row)
        .optional()?)
}

impl Library {
    /// 这次收藏（`request_id`）登记过的放置，按登记先后。
    pub fn collect_placements(&self, request_id: &str) -> Result<Vec<PlacementRecord>, Error> {
        let conn = self.inner.readers.get();
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {COLUMNS} FROM collect_placement WHERE request_id=?1 ORDER BY rowid"
        ))?;
        let rows = stmt.query_map([request_id], row)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// 一项放置。
    pub fn collect_placement(&self, placement_id: &str) -> Result<Option<PlacementRecord>, Error> {
        find(&self.inner.readers.get(), placement_id)
    }

    /// 后续阶段都可恢复地登记完：写下这项放置连带改连的成员（JSON），换位置据此判断能否移动。
    /// 已经登记过的保留第一次的成员：同一 `requestId` 重放时改连早已完成，这次看到的成员为空，
    /// 不能覆盖掉第一次登记的关联。
    pub fn settle_collect_placement(&self, placement_id: &str, members: &str) -> Result<(), Error> {
        let (placement, members) = (placement_id.to_owned(), members.to_owned());
        let changed = self.inner.writer.run(move |conn| {
            conn.prepare_cached(
                "UPDATE collect_placement SET members=(
                    SELECT json_group_array(json_object('groupId', g, 'memberId', m)) FROM (
                        SELECT DISTINCT g, m FROM (
                            SELECT value->>'groupId' AS g, value->>'memberId' AS m FROM json_each(collect_placement.members)
                            UNION ALL SELECT group_id, member_id FROM collect_relink WHERE placement_id=?1 AND confirmed=1
                            UNION ALL SELECT value->>'groupId', value->>'memberId' FROM json_each(?2)
                        )
                    )
                ) WHERE placement_id=?1 AND NOT EXISTS (
                    SELECT 1 FROM collect_relink WHERE placement_id=?1 AND confirmed=0
                )",
            )?
            .execute(params![placement, members])
        })?;
        if changed == 0 {
            return Err(Error::UnknownImage);
        }
        Ok(())
    }

    /// 这张参考图此刻是不是可用的活图（存在且不在回收站）；不经安全视角，只给收藏判断成败。
    pub(crate) fn is_live_image(&self, image_id: &str) -> Result<bool, Error> {
        let conn = self.inner.readers.get();
        Ok(conn
            .prepare_cached("SELECT deleted_at IS NULL FROM image WHERE id=?1")?
            .query_row([image_id], |row| row.get(0))
            .optional()?
            .unwrap_or(false))
    }
}
