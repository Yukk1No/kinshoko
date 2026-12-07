//! 截图收藏「换位置」（#149）在资料库这一侧的参与者。
//!
//! 每次移动有一个操作身份（即这次请求的 `requestId`），在参与的资料库里各留一行 `capture_move`：
//!
//! - `local`：同库换文件夹，一个写事务里改归属、改放置记录，并以 `applied` 记下结果，重试按它回答。
//! - `source`：跨库时原库 A 的那张图。`prepared` 是资源预留：移动做完或撤回之前，这张图不接受整理、
//!   回收、永久删除，导入也不能合并进来（[`require_unreserved`]、[`sha_reserved`]）。
//! - `target`：跨库时目标库 B。`prepared` 是私有的准备行：要建的新图（或要复用的活图）、要加的文件夹
//!   与来源都记在行里，图片表里还没有它，浏览、查找、订阅、去重、参考组、历史与备份都看不到。
//!
//! 准备行与已应用标记和业务改动在同一事务里提交，所以重放时每一步都能认出自己做过没有。
//! 决定（prepared → committed）记在设备数据根下的移动日志里，不在这里（见 `crate::capture_move`）。

use std::path::{Path, PathBuf};

use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use super::{Error, Library, LibraryEvent, SaveDestination, lens, save, thumbnail};
use crate::library::placement::PlacementRecord;

/// 资料库根目录下放移动私有文件的目录：不在原图、暂存与孤儿扫描的范围里。
pub(crate) const MOVES_DIR: &str = "capture-moves";

// 阶段：prepared 已预留；目标库发布后为 published（仍锁着）；整笔移动做完为 applied。
pub(super) const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS capture_move (
    operation_id TEXT NOT NULL,
    role         TEXT NOT NULL CHECK (role IN ('local', 'source', 'target')),
    phase        TEXT NOT NULL CHECK (phase IN ('prepared', 'published', 'applied')),
    placement_id TEXT NOT NULL,
    image_id     TEXT NOT NULL,
    sha256       TEXT NOT NULL,
    detail       TEXT NOT NULL,
    recorded_at  INTEGER NOT NULL,
    PRIMARY KEY (operation_id, role)
);
CREATE INDEX IF NOT EXISTS capture_move_reserved_image ON capture_move(image_id) WHERE phase <> 'applied';
CREATE INDEX IF NOT EXISTS capture_move_held_sha ON capture_move(sha256) WHERE phase <> 'applied';";

/// 一格 SQLite 值，照原样带进移动日志与准备行（占位图是 BLOB，以十六进制保存）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Cell {
    Null,
    Integer(i64),
    Real(f64),
    Text(String),
    Blob(String),
}

impl Cell {
    fn read(value: ValueRef<'_>) -> Cell {
        match value {
            ValueRef::Null => Cell::Null,
            ValueRef::Integer(i) => Cell::Integer(i),
            ValueRef::Real(r) => Cell::Real(r),
            ValueRef::Text(t) => Cell::Text(String::from_utf8_lossy(t).into_owned()),
            ValueRef::Blob(b) => Cell::Blob(b.iter().map(|x| format!("{x:02x}")).collect()),
        }
    }

    fn value(&self) -> Value {
        match self {
            Cell::Null => Value::Null,
            Cell::Integer(i) => Value::Integer(*i),
            Cell::Real(r) => Value::Real(*r),
            Cell::Text(t) => Value::Text(t.clone()),
            Cell::Blob(hex) => Value::Blob(
                (0..hex.len() / 2)
                    .filter_map(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok())
                    .collect(),
            ),
        }
    }
}

type Row = Vec<(String, Cell)>;

/// 原库那张图在数据库里的样子：建到目标库时照抄，不重新解码。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedImageRows {
    image: Row,
    colour: Vec<Row>,
    placeholder: Option<Row>,
    /// 自动分级的事实（安全模式按它遮蔽）。标签事实按库内的标签身份记，不搬：目标库重新打标。
    #[serde(default)]
    rating: Vec<Row>,
    /// 这次收藏加上的来源（普通文件来源的位置与记下的时间）。
    source_location: String,
    source_recorded_at: i64,
}

/// 原库那张图：内容身份与原文件位置。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedSource {
    pub image_id: String,
    pub sha256: String,
    /// 原文件在原库里的相对位置。
    pub rel_path: String,
    pub rows: MovedImageRows,
}

impl MovedSource {
    /// 原文件的扩展名（目标库按同样的写法存）。
    pub fn ext(&self) -> &str {
        Path::new(&self.rel_path)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png")
    }
}

/// 目标库怎么收下这份内容。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetPlan {
    /// 新建时预先分好的 id，复用时是目标库里那张活图。
    pub image_id: String,
    pub created: bool,
    pub folder_added: bool,
    pub source_added: bool,
}

/// 目标库准备行里记下的全部：发布时只照它写。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TargetDetail {
    plan: TargetPlan,
    folder_id: Option<String>,
    rel_path: String,
    rows: MovedImageRows,
    placement: PlacementRecord,
}

/// 同库换文件夹的结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMove {
    pub placement_id: String,
    pub image_id: String,
    pub from: Option<String>,
    pub to: Option<String>,
    /// 这次确实改了库（换了文件夹，或把被移出的图放回原文件夹）；原位置没动时为 false。
    #[serde(default)]
    pub changed: bool,
}

/// 一行移动记录（重试据此回答）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MoveRow {
    pub applied: bool,
    /// 整笔移动已做完（`applied` 阶段）：本库的锁已放开。
    pub finished: bool,
    pub placement_id: String,
    pub image_id: String,
    pub detail: String,
}

/// 原库这一步的结果：图删掉了，或因为有了别的引用而留在原处。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceReleased {
    pub removed: bool,
}

fn conflict<T>() -> Result<T, Error> {
    Err(Error::CaptureMoveConflict)
}

/// 这些图有没有被一次移动锁着：原库要移走的那张（准备到回收前），目标库要收下或已收下的那张
/// （准备到整笔做完）。普通整理、回收、永久删除与打标在自己的事务里先问一次。
/// 别的请求已用这条放置记录真正换过位置：一条放置只能换一次（凭据只用一次），
/// 两个请求同时拿着同一个凭据时，写事务里后到的那个按冲突拒绝。原位置的记录不算。
pub(super) fn placement_moved(
    conn: &Connection,
    placement_id: &str,
    operation: &str,
) -> Result<bool, Error> {
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM capture_move WHERE role = 'local' AND placement_id = ?1
                        AND operation_id <> ?2
                        AND json_extract(detail, '$.changed') = 1)",
        params![placement_id, operation],
        |r| r.get(0),
    )?)
}

pub(super) fn require_unreserved(conn: &Connection, ids: &[String]) -> Result<(), Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT EXISTS (SELECT 1 FROM capture_move WHERE image_id = ?1
                        AND role IN ('source', 'target') AND phase <> 'applied')",
    )?;
    for id in ids {
        if stmt.query_row([id], |row| row.get::<_, bool>(0))? {
            return conflict();
        }
    }
    Ok(())
}

/// 这份内容在本库是不是正被一次移动预留（原图要移走，或目标库要收下它）：导入不能合并进来，
/// 也不能另建一张同内容的图。
pub(super) fn sha_reserved(conn: &Connection, sha: &str) -> Result<bool, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT EXISTS (SELECT 1 FROM capture_move WHERE sha256 = ?1 AND phase <> 'applied')",
        )?
        .query_row([sha], |row| row.get(0))?)
}

fn read_rows(conn: &Connection, sql: &str, key: &str) -> rusqlite::Result<Vec<Row>> {
    let mut stmt = conn.prepare_cached(sql)?;
    let names: Vec<String> = stmt.column_names().iter().map(|n| n.to_string()).collect();
    let rows = stmt.query_map([key], |row| {
        (0..names.len())
            .map(|i| Ok((names[i].clone(), Cell::read(row.get_ref(i)?))))
            .collect::<rusqlite::Result<Row>>()
    })?;
    rows.collect()
}

fn placement_in(conn: &Connection, placement_id: &str) -> Result<Option<PlacementRecord>, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT placement_id, request_id, location, image_id, created, folder_id,
                    folder_added, source_added, members, recorded_at
             FROM collect_placement WHERE placement_id = ?1",
        )?
        .query_row([placement_id], |row| {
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
        })
        .optional()?)
}

fn move_row(conn: &Connection, operation: &str, role: &str) -> Result<Option<MoveRow>, Error> {
    Ok(conn
        .prepare_cached(
            "SELECT phase <> 'prepared', phase = 'applied', placement_id, image_id, detail FROM capture_move
             WHERE operation_id = ?1 AND role = ?2",
        )?
        .query_row([operation, role], |row| {
            Ok(MoveRow {
                applied: row.get(0)?,
                finished: row.get(1)?,
                placement_id: row.get(2)?,
                image_id: row.get(3)?,
                detail: row.get(4)?,
            })
        })
        .optional()?)
}

/// 记下（或推进）一笔准备行；第三个参数是（参与者角色，阶段）。
fn record(
    tx: &Connection,
    operation: &str,
    (role, phase): (&str, &str),
    placement_id: &str,
    image_id: &str,
    sha: &str,
    detail: &str,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO capture_move (operation_id, role, phase, placement_id, image_id, sha256,
                                   detail, recorded_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (operation_id, role) DO UPDATE SET
             phase = excluded.phase, detail = excluded.detail, recorded_at = excluded.recorded_at",
        params![
            operation,
            role,
            phase,
            placement_id,
            image_id,
            sha,
            detail,
            crate::library::now_ms()
        ],
    )
    .map(drop)
}

fn image_sha(conn: &Connection, image_id: &str) -> Result<String, Error> {
    conn.query_row("SELECT sha256 FROM image WHERE id = ?1", [image_id], |r| {
        r.get(0)
    })
    .optional()?
    .ok_or(Error::CaptureMoveConflict)
}

mod local;
mod source;
mod target;

impl Library {
    /// 这次移动在本库留下的记录（`role` 为 `local`、`source` 或 `target`）。
    pub fn capture_move_row(&self, operation: &str, role: &str) -> Result<Option<MoveRow>, Error> {
        move_row(&self.inner.readers.get(), operation, role)
    }

    /// 本库里所有还没做完的移动（预留着的原图或准备好的目标）：启动恢复据此找移动日志对不上的残留。
    pub fn prepared_capture_moves(&self) -> Result<Vec<String>, Error> {
        let conn = self.inner.readers.get();
        let mut stmt = conn.prepare_cached(
            "SELECT DISTINCT operation_id FROM capture_move WHERE phase = 'prepared' ORDER BY 1",
        )?;
        let rows = stmt.query_map([], |row| row.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// 决定没有提交：撤回这次在本库的准备（预留与私有准备行），删掉私有暂存。已应用的不动。
    pub fn abandon_capture_move(&self, operation: &str) -> Result<(), Error> {
        let op = operation.to_owned();
        self.inner.writer.run(move |conn| {
            conn.execute(
                "DELETE FROM capture_move WHERE operation_id = ?1 AND phase = 'prepared'",
                [&op],
            )
        })?;
        match std::fs::remove_dir_all(self.moving_target_staging(operation)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    /// 这次移动在本库的记录都做完了：去掉记录（已应用的回执由移动日志之外的调用方另存）。
    pub fn forget_capture_move(&self, operation: &str) -> Result<(), Error> {
        let op = operation.to_owned();
        self.inner.writer.run(move |conn| {
            conn.execute(
                "DELETE FROM capture_move WHERE operation_id = ?1 AND phase = 'applied'",
                [&op],
            )
        })?;
        Ok(())
    }
}

fn row_sha(conn: &Connection, operation: &str) -> Result<String, Error> {
    Ok(conn.query_row(
        "SELECT sha256 FROM capture_move WHERE operation_id = ?1 LIMIT 1",
        [operation],
        |r| r.get(0),
    )?)
}

fn staged_name(sha: &str, rel_path: &str) -> String {
    let ext = Path::new(rel_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png");
    format!("{sha}.{ext}")
}

/// 目标库里暂存原图的文件名（与原图目录里的写法相同）。
pub fn moving_staged_file(staging: &Path, source: &MovedSource) -> PathBuf {
    staging.join(format!("{}.{}", source.sha256, source.ext()))
}

fn original_rel_path(sha: &str, ext: &str) -> String {
    format!(
        "{}/{}/{sha}.{ext}",
        crate::library::ORIGINALS_DIR,
        &sha[..2.min(sha.len())]
    )
}
