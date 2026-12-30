//! 整理参考图：一次批量编辑若干张图，返回重新计算后的详情（#42 `edit(ids, 编辑列表)`）；
//! 以及查看单张时的详情 `image(id)`。

use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::rating::{self, ContentRating, ImageRating, SafeModeScope};
use super::tagging_state::{self, TaggingFailure};
use super::{Error, Inner, folders, lens, now_ms};

/// 对参考图的一项编辑。一次 `edit` 把编辑列表按顺序用在每张图上，全部成功才提交。
///
/// 新的编辑种类（例如标签决定、分级）在这里加变体，并在本模块的 `apply` 里处理。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ImageEdit {
    /// 放入文件夹；已在其中时不变。
    #[serde(rename_all = "camelCase")]
    AddToFolder { folder_id: String },
    /// 移出文件夹；不在其中时不变。
    #[serde(rename_all = "camelCase")]
    RemoveFromFolder { folder_id: String },
    /// 写下画师的备注。空字符串也算画师写的（清空了备注）。
    SetNote { text: String },
    /// 撤掉画师的备注，退回来源提供的备注。
    RevertNote,
    /// 可恢复删除：移进回收站，不再出现在浏览与计数中；文件夹与备注保留。
    /// 已在回收站里的图保持原来的删除时间。
    Delete,
    /// 从回收站恢复。
    Restore,
    /// 画师修正内容分级：优先于自动分级，重新打标不覆盖。
    SetRating { rating: ContentRating },
    /// 撤掉画师的分级，退回自动分级。
    RevertRating,
    /// 打不上标的图重新待打标（#475）；已打完的不重打。
    RetryTagging,
}

/// 一张图换文件夹时动过的那几处归属，记的是动之前的样子：据此能原样放回。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderMove {
    pub image_id: String,
    pub before: Vec<FolderPlace>,
}

/// 一张图与一个文件夹的关系。没有放入时刻表示不在里面，没有人工决定表示归属跟随 Eagle 重导。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderPlace {
    pub folder_id: String,
    #[ts(type = "number | null")]
    pub added_at: Option<i64>,
    pub decided: Option<bool>,
}

/// 参考图所在的一个文件夹。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderRef {
    pub id: String,
    pub name: String,
}

/// 备注：画师写的与来源提供的分开保存。画师写过时显示画师的，否则显示来源的。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImageNote {
    /// 画师写的备注；`None` 表示没有写过（或已退回来源）。
    pub manual: Option<String>,
    /// 各来源提供的备注（例如 Eagle 的整图备注）。普通文件导入没有。
    pub sources: Vec<SourceNote>,
}

/// 某个来源提供的备注。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceNote {
    /// 来源种类，例如 `file`、`eagle`。
    pub source: String,
    pub text: String,
}

/// 同一 Eagle 条目内容变化后留下的新旧版本（只列浏览视角下看得见的）。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImageVersions {
    /// 这张图取代的旧版本。
    pub previous: Option<String>,
    /// 取代这张图的新版本，按进库先后。
    pub newer: Vec<String>,
}

/// 查看单张参考图所需的详情。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImageDetail {
    pub id: String,
    pub original_name: String,
    /// 收集时间（Unix 毫秒）：Eagle btime → modificationTime → 导入时间。
    #[ts(type = "number")]
    pub collected_at: i64,
    pub source_links: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub pixiv_work_id: Option<String>,
    #[serde(skip)]
    #[ts(skip)]
    pub(crate) native_pixiv: bool,
    pub width: u32,
    pub height: u32,
    /// 所在的文件夹，按名称排序。
    pub folders: Vec<FolderRef>,
    pub note: ImageNote,
    /// 移进回收站的时间（Unix 毫秒）；不在回收站时为空。
    #[ts(type = "number | null")]
    pub deleted_at: Option<i64>,
    /// 内容分级：自动、人工与有效。
    pub rating: ImageRating,
    /// 来源内容变化留下的新旧版本。
    pub versions: ImageVersions,
    /// 打不上标时属于哪类（#475）；打完了、还没打或在等重试时为空。
    pub tagging_failure: Option<TaggingFailure>,
}

pub(super) fn edit(
    inner: &Inner,
    ids: &[String],
    edits: &[ImageEdit],
) -> Result<Vec<ImageDetail>, Error> {
    edit_with(inner, ids, edits, false, |tx, lens, ids| {
        ids.iter().map(|id| detail(tx, lens, id)).collect()
    })
}

/// 同 [`edit`]，但不回读详情；`unscoped` 时不经浏览视角，安全模式下被封印的图也能改（订阅移图用，#461）。
pub(super) fn edit_in(
    inner: &Inner,
    ids: &[String],
    edits: &[ImageEdit],
    unscoped: bool,
) -> Result<(), Error> {
    edit_with(inner, ids, edits, unscoped, |_, _, _| Ok(()))
}

fn edit_with<T: Send + 'static>(
    inner: &Inner,
    ids: &[String],
    edits: &[ImageEdit],
    unscoped: bool,
    finish: impl FnOnce(&Connection, &str, &[String]) -> Result<T, Error> + Send + 'static,
) -> Result<T, Error> {
    let ids = super::write::unique(ids);
    let edits = edits.to_vec();
    // 删除与恢复改变标签计数：词表修订号随之前进。人工分级跨过安全模式范围时，安全模式下
    // 可见的词表也变了，同样前进（见下方 `resealed`）。
    let recount = edits
        .iter()
        .any(|e| matches!(e, ImageEdit::Delete | ImageEdit::Restore));
    let changed = ids.clone();
    // 视角只读一次：过滤条件与判断跨过用的范围一致。
    let mode = inner.safe();
    let lens = if unscoped {
        "1".to_owned()
    } else {
        lens::lens_filter(mode)
    };
    inner.commit(move |tx, effects| {
        effects.list_stale();
        effects.images(changed);
        if recount {
            effects.vocabulary();
        }
        let batches = super::write::batches(&ids)?;
        super::write::require_images(tx, &batches, &lens, false)?;
        // 正在换位置的图（#149）：移动做完或撤回之前不接受整理与回收。
        super::capture_move::require_unreserved_batches(tx, &batches)?;
        let mut resealed = false;
        for edit in &edits {
            resealed |= apply(tx, &ids, &batches, edit, mode.scope)?;
        }
        // 人工分级跨过安全模式范围：安全模式下这些图被封印或放出，浏览结果与计数都过期。
        if resealed {
            effects.resealed();
        }
        finish(tx, &lens, &ids)
    })
}

/// 把 `ids` 放进 `folder_id`，并离开 `from` 和它下面的子文件夹（画师正看着的那一支）；`from` 为空时
/// 保留原来的归属。一个事务内全部成功才提交，返回归属变了的那些图，按 `ids` 顺序、去重。
pub(super) fn move_to_folder(
    inner: &Inner,
    ids: &[String],
    folder_id: &str,
    from: Option<&str>,
) -> Result<Vec<FolderMove>, Error> {
    let ids = super::write::unique(ids);
    let folder_id = folder_id.to_owned();
    let from = from.map(str::to_owned);
    let mode = inner.safe();
    // 加入文件夹不接收回收站里的图，移出原归属前要在同一事务里核对整批。
    let lens = format!("image.deleted_at IS NULL AND ({})", lens::lens_filter(mode));
    inner.commit(move |tx, effects| {
        let batches = super::write::batches(&ids)?;
        super::write::require_images(tx, &batches, &lens, false)?;
        super::capture_move::require_unreserved_batches(tx, &batches)?;
        // Nonempty batches check the target in place() before changing any membership.
        if ids.is_empty() {
            folders::ensure_folder(tx, &folder_id)?;
        }
        // 整批只展开一次，目标在这一支里时保留它。
        let mut branch = HashSet::new();
        if let Some(from) = &from {
            folders::ensure_folder(tx, from)?;
            let mut stmt = tx.prepare_cached(
                "WITH RECURSIVE subtree(id) AS (
                    SELECT ?1 UNION ALL SELECT f.id FROM folder f JOIN subtree s ON f.parent_id = s.id
                 ) SELECT id FROM subtree WHERE id <> ?2",
            )?;
            branch = stmt.query_map(params![from, folder_id], |row| row.get(0))?
                .collect::<Result<HashSet<String>, _>>()?;
        }
        let mut moves = Vec::new();
        for id in &ids {
            let target = place(tx, &folder_id, id)?;
            let mut before = leaving(tx, &branch, id)?;
            let image = serde_json::json!([id]).to_string();
            for left in &before {
                set_folder(tx, &left.folder_id, &image, false, now_ms())?;
            }
            if target.added_at.is_none() {
                set_folder(tx, &folder_id, &image, true, now_ms())?;
                before.push(target);
            }
            if !before.is_empty() {
                moves.push(FolderMove {
                    image_id: id.clone(),
                    before,
                });
            }
        }
        if !moves.is_empty() {
            effects.list_stale();
            effects.images(moves.iter().map(|moved| moved.image_id.clone()));
        }
        Ok(moves)
    })
}

/// 这张图与 `folder_id` 现在的关系。
fn place(conn: &Connection, folder_id: &str, image_id: &str) -> Result<FolderPlace, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT (SELECT added_at FROM folder_member WHERE folder_id = ?1 AND image_id = ?2),
                (SELECT member FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2)
         FROM folder WHERE id = ?1",
    )?;
    stmt.query_row(params![folder_id, image_id], |row| {
        Ok(FolderPlace {
            folder_id: folder_id.to_owned(),
            added_at: row.get(0)?,
            decided: row.get(1)?,
        })
    })
    .optional()?
    .ok_or(Error::UnknownFolder)
}

/// 只看这张图已有的归属，连同原来的人工决定一起读出。
fn leaving(
    conn: &Connection,
    branch: &HashSet<String>,
    image_id: &str,
) -> Result<Vec<FolderPlace>, Error> {
    if branch.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare_cached(
        "SELECT m.folder_id, m.added_at, d.member FROM folder_member m
         LEFT JOIN folder_decision d USING (folder_id, image_id)
         WHERE m.image_id = ?1 ORDER BY m.folder_id",
    )?;
    let mut rows = stmt.query([image_id])?;
    let mut before = Vec::new();
    while let Some(row) = rows.next()? {
        let folder_id: String = row.get(0)?;
        if branch.contains(&folder_id) {
            before.push(FolderPlace {
                folder_id,
                added_at: row.get(1)?,
                decided: row.get(2)?,
            });
        }
    }
    Ok(before)
}

/// 撤销 [`move_to_folder`]：动过的归属连同放入时刻和“画师决定过”的记录都回到之前的样子，
/// 之后 Eagle 重导与没移过时一样。原来所在的文件夹已经删除时整批不做；目标文件夹已删除时不用再移出。
pub(super) fn undo_folder_move(inner: &Inner, moves: &[FolderMove]) -> Result<(), Error> {
    restore_folder_moves(inner, moves.to_vec()).map(|_| ())
}

impl super::Library {
    /// Like [`Self::undo_folder_move`], returning whether any membership or decision changed.
    pub fn undo_folder_move_with_changes(&self, moves: Vec<FolderMove>) -> Result<bool, Error> {
        restore_folder_moves(&self.inner, moves)
    }
}

fn restore_folder_moves(inner: &Inner, moves: Vec<FolderMove>) -> Result<bool, Error> {
    let ids: Vec<String> = moves.iter().map(|moved| moved.image_id.clone()).collect();
    let lens = lens::lens_filter(inner.safe());
    inner.commit(move |tx, effects| {
        let batches = super::write::batches(&ids)?;
        super::write::require_images(tx, &batches, &lens, false)?;
        super::capture_move::require_unreserved_batches(tx, &batches)?;
        let mut changed = Vec::new();
        for FolderMove { image_id, before } in moves {
            let mut restored = false;
            for was in before {
                restored |= restore_place(tx, &image_id, &was)?;
            }
            if restored {
                changed.push(image_id);
            }
        }
        let wrote = !changed.is_empty();
        if wrote {
            effects.list_stale();
            effects.images(changed);
        }
        Ok(wrote)
    })
}

fn restore_place(conn: &Connection, image_id: &str, was: &FolderPlace) -> Result<bool, Error> {
    let current = match place(conn, &was.folder_id, image_id) {
        Err(Error::UnknownFolder) if was.added_at.is_none() => return Ok(false),
        result => result?,
    };
    let folder = params![was.folder_id, image_id];
    // Only a membership change should fire the list revision triggers.
    if current.added_at != was.added_at {
        if current.added_at.is_some() {
            conn.prepare_cached(
                "DELETE FROM folder_member WHERE folder_id = ?1 AND image_id = ?2",
            )?
            .execute(folder)?;
        }
        if let Some(added_at) = was.added_at {
            conn.prepare_cached(
                "INSERT INTO folder_member (folder_id, image_id, added_at) VALUES (?1, ?2, ?3)",
            )?
            .execute(params![was.folder_id, image_id, added_at])?;
        }
    }
    if current.decided != was.decided {
        if current.decided.is_some() {
            conn.prepare_cached(
                "DELETE FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2",
            )?
            .execute(folder)?;
        }
        if let Some(member) = was.decided {
            // 撤销恢复已有决定。图进了回收站也要保留，不能套用新加入时的过滤条件。
            conn.prepare_cached(
                "INSERT INTO folder_decision (folder_id, image_id, member) VALUES (?1, ?2, ?3)",
            )?
            .execute(params![was.folder_id, image_id, member])?;
        }
    }
    Ok(current != *was)
}

/// 同时记下画师的文件夹决定，之后 Eagle 重导不再改这些归属。
pub(super) fn set_folder(
    conn: &Connection,
    folder_id: &str,
    batch: &str,
    member: bool,
    now: i64,
) -> Result<(), Error> {
    if member {
        conn.prepare_cached(
            "INSERT OR IGNORE INTO folder_member (folder_id, image_id, added_at)
             SELECT ?1, id, ?3 FROM image WHERE id IN (SELECT value FROM json_each(?2))
             AND deleted_at IS NULL",
        )?
        .execute(params![folder_id, batch, now])?;
    } else {
        conn.prepare_cached(
            "DELETE FROM folder_member WHERE folder_id = ?1
             AND image_id IN (SELECT value FROM json_each(?2))",
        )?
        .execute(params![folder_id, batch])?;
    }
    conn.prepare_cached(
        "INSERT INTO folder_decision (folder_id, image_id, member)
         SELECT ?1, id, ?3 FROM image WHERE id IN (SELECT value FROM json_each(?2))
         AND (?3 = 0 OR deleted_at IS NULL)
         ON CONFLICT (folder_id, image_id) DO UPDATE SET member = excluded.member",
    )?
    .execute(params![folder_id, batch, member])?;
    Ok(())
}

/// 返回是否有图因分级改变跨过安全模式范围 `scope`（被安全模式封印或放出）。
fn apply(
    conn: &Connection,
    ids: &[String],
    batches: &[String],
    edit: &ImageEdit,
    scope: SafeModeScope,
) -> Result<bool, Error> {
    let update = |sql: &str, value: &dyn rusqlite::ToSql| -> Result<(), Error> {
        let mut stmt = conn.prepare_cached(sql)?;
        for batch in batches {
            stmt.execute(params![batch, value])?;
        }
        Ok(())
    };
    match edit {
        ImageEdit::AddToFolder { folder_id } | ImageEdit::RemoveFromFolder { folder_id } => {
            folders::ensure_folder(conn, folder_id)?;
            let member = matches!(edit, ImageEdit::AddToFolder { .. });
            let now = now_ms();
            for batch in batches {
                set_folder(conn, folder_id, batch, member, now)?;
            }
        }
        ImageEdit::SetNote { .. } | ImageEdit::RevertNote => {
            let note = match edit {
                ImageEdit::SetNote { text } => Some(text),
                _ => None,
            };
            update(
                "UPDATE image SET note_manual = ?2 WHERE id IN (SELECT value FROM json_each(?1))",
                &note,
            )?;
        }
        ImageEdit::Delete | ImageEdit::Restore => update(
            "UPDATE image SET deleted_at = CASE WHEN ?2 IS NOT NULL THEN coalesce(deleted_at, ?2) END,
             eagle_initial_trash = 0 WHERE id IN (SELECT value FROM json_each(?1))",
            &matches!(edit, ImageEdit::Delete).then(now_ms),
        )?,
        ImageEdit::SetRating { rating } => {
            return rating::set_manual(conn, batches, Some(*rating), scope);
        }
        ImageEdit::RevertRating => return rating::set_manual(conn, batches, None, scope),
        ImageEdit::RetryTagging => tagging_state::retry_images(conn, ids)?,
    }
    Ok(false)
}

/// `lens` 是浏览视角的过滤条件（安全模式），用于只列出看得见的新旧版本。
pub(super) fn detail(conn: &Connection, lens: &str, id: &str) -> Result<ImageDetail, Error> {
    let (width, height, manual_note, deleted_at, original_name, collected_at, previous) = conn
        .prepare_cached(&format!(
            "SELECT i.width, i.height, i.note_manual, i.deleted_at, i.original_name,
                    coalesce(i.collected_at, i.imported_at), image.id
             FROM image i LEFT JOIN image ON image.id = i.previous_image_id AND ({lens})
             WHERE i.id = ?1"
        ))?
        .query_row([id], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .optional()?
        .ok_or(Error::UnknownImage)?;
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT image.id FROM image WHERE image.previous_image_id = ?1 AND {lens} ORDER BY image.seq"
    ))?;
    let newer = stmt
        .query_map([id], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    let mut stmt = conn.prepare_cached(
        "SELECT f.id, f.name FROM folder_member m JOIN folder f ON f.id = m.folder_id
         WHERE m.image_id = ?1 ORDER BY f.name, f.id",
    )?;
    let folders = stmt
        .query_map([id], |row| {
            Ok(FolderRef {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut stmt = conn.prepare_cached(
        "SELECT source, note FROM image_source WHERE image_id = ?1 AND note IS NOT NULL
         ORDER BY recorded_at, source, location",
    )?;
    let sources = stmt
        .query_map([id], |row| {
            Ok(SourceNote {
                source: row.get(0)?,
                text: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut stmt = conn
        .prepare_cached("SELECT source, url FROM image_source WHERE image_id = ?1 ORDER BY url")?;
    let rows = stmt
        .query_map([id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let pixiv_work_id =
        super::image_set::unique_pixiv_work(rows.iter().map(|(s, u)| (s.as_str(), u.as_deref())));
    let native_pixiv = rows.iter().any(|(s, _)| s.starts_with("pixiv:"));
    let mut source_links: Vec<_> = rows
        .into_iter()
        .filter_map(|(_, url)| url.filter(|u| !u.is_empty()))
        .collect();
    source_links.dedup();
    Ok(ImageDetail {
        id: id.to_owned(),
        original_name,
        collected_at,
        source_links,
        pixiv_work_id,
        native_pixiv,
        width,
        height,
        folders,
        note: ImageNote {
            manual: manual_note,
            sources,
        },
        deleted_at,
        rating: rating::rating_of(conn, id)?,
        versions: ImageVersions { previous, newer },
        tagging_failure: tagging_state::failure_of(conn, id)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{Library, LibraryEvent};

    fn folder_library() -> (tempfile::TempDir, Library, String) {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::create(&dir.path().join("lib"), "test").unwrap();
        library.inner.commit(|tx, _| {
            tx.execute_batch("INSERT INTO image
                (id, sha256, size, format, rel_path, width, height, orientation, original_name, imported_at)
                VALUES ('a', 'hash-a', 1, 'png', 'a.png', 1, 1, 1, 'a.png', 0),
                       ('b', 'hash-b', 1, 'png', 'b.png', 1, 1, 1, 'b.png', 0)")?;
            Ok(())
        }).unwrap();
        let folder = library.create_folder("target", None).unwrap();
        (dir, library, folder)
    }

    #[test]
    fn moving_images_reject_standalone_rating_updates_until_applied() {
        use crate::library::{FactSource, RatingFact};

        let (_dir, library, _) = folder_library();
        library
            .inner
            .write(|tx| {
                tx.execute_batch(
                    "INSERT INTO capture_move VALUES
                ('move','source','prepared','placement','a','hash-a','{}',0)",
                )?;
                Ok(())
            })
            .unwrap();
        let rate = || {
            library.replace_source_rating(
                &FactSource::model("test"),
                "a",
                Some(RatingFact {
                    rating: ContentRating::Explicit,
                    score: None,
                }),
            )
        };
        assert!(matches!(rate(), Err(Error::CaptureMoveConflict)));
        assert_eq!(library.image_rating("a").unwrap().effective, None);
        library
            .inner
            .write(|tx| {
                tx.execute_batch("UPDATE capture_move SET phase='applied'")?;
                Ok(())
            })
            .unwrap();
        rate().unwrap();
        assert!(matches!(library.image("a"), Err(Error::UnknownImage)));
    }

    #[test]
    fn batch_rating_and_notes_roll_back_across_chunks() {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::create(&dir.path().join("lib"), "test").unwrap();
        library.inner.write(|tx| {
            tx.execute_batch("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<257)
                INSERT INTO image (id, sha256, size, format, rel_path, width, height, orientation, original_name, imported_at)
                SELECT i,i,1,'png',i,1,1,1,i,0 FROM n;
                CREATE TEMP TRIGGER deny_last BEFORE UPDATE OF note_manual ON image
                WHEN new.id='257' BEGIN SELECT RAISE(ABORT,'permission denied'); END;")?;
            Ok(())
        }).unwrap();
        let ids: Vec<_> = (1..=257).map(|i| i.to_string()).collect();
        let edits = [
            ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            },
            ImageEdit::SetNote { text: "x".into() },
        ];
        let count = || {
            library.inner.readers.get().query_row(
                "SELECT count(*) FROM image WHERE rating_manual IS NOT NULL OR note_manual IS NOT NULL",
                [], |r| r.get::<_, i64>(0),
            ).unwrap()
        };
        assert!(library.edit_batch(&ids, &edits).is_err());
        assert_eq!(count(), 0);
        library
            .inner
            .write(|tx| {
                tx.execute_batch("DROP TRIGGER deny_last")?;
                Ok(())
            })
            .unwrap();
        library
            .inner
            .write(|tx| {
                tx.execute_batch(
                    "INSERT INTO capture_move VALUES
                ('move','target','published','placement','257','257','{}',0)",
                )?;
                Ok(())
            })
            .unwrap();
        assert!(matches!(
            library.edit_batch(&ids, &edits),
            Err(Error::CaptureMoveConflict)
        ));
        assert_eq!(count(), 0);
        library
            .inner
            .write(|tx| {
                tx.execute_batch("UPDATE capture_move SET phase='applied'")?;
                Ok(())
            })
            .unwrap();
        library.edit_batch(&ids, &edits).unwrap();
        assert_eq!(count(), 257);
        assert!(matches!(
            library.edit_batch(&ids, &[ImageEdit::RevertRating]),
            Err(Error::UnknownImage)
        ));
        library.set_safe_mode(false);
        library
            .edit_batch(&ids, &[ImageEdit::RevertRating, ImageEdit::RevertNote])
            .unwrap();
        assert_eq!(count(), 0);
    }

    #[test]
    fn folder_move_already_at_target_is_silent() {
        let (_dir, library, folder) = folder_library();
        let ids = ["a".to_owned()];
        library.move_to_folder(&ids, &folder, None).unwrap();
        let revision = library.provider_revision().unwrap();
        let events = library.events();

        assert_eq!(library.move_to_folder(&ids, &folder, None).unwrap(), []);
        assert_eq!(library.move_to_folder(&[], &folder, None).unwrap(), []);
        library.undo_folder_move(&[]).unwrap();
        assert!(matches!(
            library.move_to_folder(&[], "missing", None),
            Err(Error::UnknownFolder)
        ));
        assert_eq!(library.provider_revision().unwrap(), revision);
        assert_eq!(events.try_iter().collect::<Vec<_>>(), []);
    }

    #[test]
    fn folder_move_undo_replay_keeps_the_restored_revision() {
        let (_dir, library, folder) = folder_library();
        let source = library.create_folder("source", None).unwrap();
        let ids = ["a".to_owned()];
        library.move_to_folder(&ids, &source, None).unwrap();
        let moves = library
            .move_to_folder(&ids, &folder, Some(&source))
            .unwrap();
        library.undo_folder_move(&moves).unwrap();
        assert_eq!(library.image("a").unwrap().folders[0].id, source);
        let revision = library.provider_revision().unwrap();
        let events = library.events();

        library.undo_folder_move(&moves).unwrap();
        assert_eq!(library.provider_revision().unwrap(), revision);
        assert_eq!(events.try_iter().collect::<Vec<_>>(), []);
    }

    #[test]
    fn folder_move_notifies_only_changed_images_once() {
        let (_dir, library, folder) = folder_library();
        let ids = ["a".to_owned(), "b".to_owned(), "b".to_owned()];
        let first = library.move_to_folder(&ids[..1], &folder, None).unwrap();
        let events = library.events();
        let library_id = library.info().id.clone();
        let expected = [
            LibraryEvent::ListStale {
                library_id: library_id.clone(),
            },
            LibraryEvent::ImagesChanged {
                library_id,
                image_ids: vec!["b".into()],
            },
        ];

        let mut moves = library.move_to_folder(&ids, &folder, None).unwrap();
        assert_eq!(moves.len(), 1);
        assert_eq!(moves[0].image_id, "b");
        assert_eq!(events.try_iter().collect::<Vec<_>>(), expected);

        library.undo_folder_move(&first).unwrap();
        let events = library.events();
        moves.extend(first);
        library.undo_folder_move(&moves).unwrap();
        assert_eq!(events.try_iter().collect::<Vec<_>>(), expected);
    }

    #[test]
    fn folder_move_undo_restores_only_the_decision_without_rewriting_membership() {
        let (_dir, library, folder) = folder_library();
        let ids = ["a".to_owned()];
        // A restored Eagle membership follows reimport until the artist explicitly drops it here.
        let original = [FolderMove {
            image_id: ids[0].clone(),
            before: vec![FolderPlace {
                folder_id: folder.clone(),
                added_at: Some(7),
                decided: None,
            }],
        }];
        library.undo_folder_move(&original).unwrap();
        let revision = library.provider_revision().unwrap();
        library
            .edit(
                &ids,
                &[ImageEdit::AddToFolder {
                    folder_id: folder.clone(),
                }],
            )
            .unwrap();

        let events = library.events();
        library.undo_folder_move(&original).unwrap();
        assert_eq!(library.provider_revision().unwrap(), revision);
        assert!(matches!(
            events.try_recv(),
            Ok(LibraryEvent::ListStale { .. })
        ));
        assert!(
            matches!(events.try_recv(), Ok(LibraryEvent::ImagesChanged { image_ids, .. }) if image_ids == ids)
        );
        assert!(events.try_recv().is_err());
        let other = library.create_folder("other", None).unwrap();
        let moved = library.move_to_folder(&ids, &other, Some(&folder)).unwrap();
        assert_eq!(moved[0].before[0], original[0].before[0]);
    }

    #[test]
    fn folder_move_undo_rolls_back_before_retrying_a_missing_source_folder() {
        let (_dir, library, folder) = folder_library();
        let source = library.create_folder("source", None).unwrap();
        let ids = ["a".to_owned(), "b".to_owned()];
        library.move_to_folder(&ids[1..], &source, None).unwrap();
        let moves = library
            .move_to_folder(&ids, &folder, Some(&source))
            .unwrap();
        let deleted = library.delete_folder(&source).unwrap();
        let revision = library.provider_revision().unwrap();
        let events = library.events();

        assert!(matches!(
            library.undo_folder_move(&moves),
            Err(Error::UnknownFolder)
        ));
        assert_eq!(library.provider_revision().unwrap(), revision);
        assert_eq!(events.try_iter().collect::<Vec<_>>(), []);
        assert_eq!(library.image("a").unwrap().folders[0].id, folder);

        library.restore_folder(deleted).unwrap();
        library.undo_folder_move(&moves).unwrap();
        assert!(library.image("a").unwrap().folders.is_empty());
        assert_eq!(library.image("b").unwrap().folders[0].id, source);
    }

    #[test]
    fn batch_edit_skips_detail_but_commits_the_same_effects() {
        let dir = tempfile::tempdir().unwrap();
        let library = Library::create(&dir.path().join("lib"), "test").unwrap();
        // Shadow the detail-only source table on the writer connection.
        library.inner.commit(|tx, _| {
            tx.execute_batch("INSERT INTO image
                (id, sha256, size, format, rel_path, width, height, orientation, original_name, imported_at)
                VALUES ('a', 'hash', 1, 'png', 'a.png', 1, 1, 1, 'a.png', 0);
                CREATE TEMP TABLE image_source (image_id TEXT)")?;
            Ok(())
        }).unwrap();
        let events = library.events();
        let revision = library.vocabulary_revision().unwrap();
        let ids = ["a".to_owned(), "a".to_owned()];
        assert!(library.edit(&ids, &[ImageEdit::Delete]).is_err());
        assert_eq!(library.sidebar().unwrap().trash, 0);
        assert!(events.try_recv().is_err());
        assert!(
            library
                .edit_batch(
                    &ids,
                    &[
                        ImageEdit::Delete,
                        ImageEdit::AddToFolder {
                            folder_id: "missing".into()
                        },
                    ]
                )
                .is_err()
        );
        assert_eq!(library.sidebar().unwrap().trash, 0);
        assert_eq!(library.vocabulary_revision().unwrap(), revision);
        assert!(events.try_recv().is_err());
        library.edit_batch(&ids, &[ImageEdit::Delete]).unwrap();
        assert_eq!(library.sidebar().unwrap().trash, 1);
        assert_eq!(library.vocabulary_revision().unwrap(), revision + 1);
        assert!(matches!(
            events.try_recv(),
            Ok(LibraryEvent::ListStale { .. })
        ));
        assert!(
            matches!(events.try_recv(), Ok(LibraryEvent::ImagesChanged { image_ids, .. }) if image_ids == ["a"])
        );
        assert!(
            matches!(events.try_recv(), Ok(LibraryEvent::VocabularyChanged { revision: r, .. }) if r == revision + 1)
        );
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn add_to_folder_rechecks_trash_before_writing_membership_and_decision() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE folder (id TEXT PRIMARY KEY);
             CREATE TABLE image (id TEXT PRIMARY KEY, deleted_at INTEGER, eagle_initial_trash INTEGER);
             CREATE TABLE folder_member (folder_id TEXT, image_id TEXT, added_at INTEGER);
             INSERT INTO folder VALUES ('f');
             INSERT INTO image (id) VALUES ('a'), ('b');",
        )
        .unwrap();
        db.execute_batch(include_str!("migrations/0077_folder_decision.sql"))
            .unwrap();
        let ids = ["a".to_owned(), "b".to_owned()];
        let edit = |ids: &[String], edit| {
            apply(
                &db,
                ids,
                &crate::library::write::batches(ids).unwrap(),
                &edit,
                SafeModeScope::default(),
            )
            .unwrap();
        };
        edit(&ids[..1], ImageEdit::Delete);
        edit(
            &ids,
            ImageEdit::AddToFolder {
                folder_id: "f".into(),
            },
        );
        edit(&ids[..1], ImageEdit::Restore);
        for table in ["folder_member", "folder_decision"] {
            let sql = format!("SELECT group_concat(image_id) FROM {table}");
            let written: String = db.query_row(&sql, [], |r| r.get(0)).unwrap();
            assert_eq!(written, "b");
        }
    }
}
