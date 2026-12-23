//! 整理参考图：一次批量编辑若干张图，返回重新计算后的详情（#42 `edit(ids, 编辑列表)`）；
//! 以及查看单张时的详情 `image(id)`。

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

/// 一张图与一个文件夹的关系。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderPlace {
    pub folder_id: String,
    /// 放进来的时刻；不在里面时为空。
    #[ts(type = "number | null")]
    pub added_at: Option<i64>,
    /// 画师决定过的归属；为空时归属跟随 Eagle 重导。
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
    edit_in(inner, ids, edits, false)
}

/// 同 [`edit`]；`unscoped` 时不经浏览视角，安全模式下被封印的图也能改（订阅移图用，#461）。
pub(super) fn edit_in(
    inner: &Inner,
    ids: &[String],
    edits: &[ImageEdit],
    unscoped: bool,
) -> Result<Vec<ImageDetail>, Error> {
    let mut ids = ids.to_vec();
    let mut seen = std::collections::HashSet::new();
    ids.retain(|id| seen.insert(id.clone()));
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
        for id in &ids {
            lens::require_visible(tx, &lens, id)?;
        }
        // 正在换位置的图（#149）：移动做完或撤回之前不接受整理与回收。
        super::capture_move::require_unreserved(tx, &ids)?;
        let mut resealed = false;
        for edit in &edits {
            resealed |= apply(tx, &ids, edit, mode.scope)?;
        }
        // 人工分级跨过安全模式范围：安全模式下这些图被封印或放出，浏览结果与计数都过期。
        if resealed {
            effects.resealed();
        }
        ids.iter()
            .map(|id| detail(tx, &lens, id))
            .collect::<Result<Vec<_>, _>>()
    })
}

/// 记下画师的文件夹决定：之后 Eagle 重导不再改这些归属。
fn record_folder_decision(
    conn: &Connection,
    folder_id: &str,
    ids: &[String],
    member: bool,
) -> Result<(), Error> {
    let mut stmt = conn.prepare_cached(
        "INSERT INTO folder_decision (folder_id, image_id, member) VALUES (?1, ?2, ?3)
         ON CONFLICT (folder_id, image_id) DO UPDATE SET member = excluded.member",
    )?;
    for id in ids {
        stmt.execute(params![folder_id, id, member])?;
    }
    Ok(())
}

/// 把 `ids` 放进 `folder_id`，并离开 `from` 和它下面的子文件夹（画师正看着的那一支）；`from` 为空时
/// 保留原来的归属。一个事务内全部成功才提交，返回归属变了的那些图，按 `ids` 顺序、去重。
pub(super) fn move_to_folder(
    inner: &Inner,
    ids: &[String],
    folder_id: &str,
    from: Option<&str>,
) -> Result<Vec<FolderMove>, Error> {
    let mut ids = ids.to_vec();
    let mut seen = std::collections::HashSet::new();
    ids.retain(|id| seen.insert(id.clone()));
    let folder_id = folder_id.to_owned();
    let from = from.map(str::to_owned);
    let changed = ids.clone();
    let mode = inner.safe();
    let lens = lens::lens_filter(mode);
    inner.commit(move |tx, effects| {
        effects.list_stale();
        effects.images(changed);
        for id in &ids {
            lens::require_visible(tx, &lens, id)?;
        }
        super::capture_move::require_unreserved(tx, &ids)?;
        folders::ensure_folder(tx, &folder_id)?;
        if let Some(from) = &from {
            folders::ensure_folder(tx, from)?;
        }
        let mut moves = Vec::new();
        for id in &ids {
            let target = place(tx, &folder_id, id)?;
            let mut before = match &from {
                Some(from) => leaving(tx, from, id, &folder_id)?,
                None => Vec::new(),
            };
            let image = std::slice::from_ref(id);
            for left in &before {
                let edit = ImageEdit::RemoveFromFolder {
                    folder_id: left.folder_id.clone(),
                };
                apply(tx, image, &edit, mode.scope)?;
            }
            if target.added_at.is_none() {
                let edit = ImageEdit::AddToFolder {
                    folder_id: folder_id.clone(),
                };
                apply(tx, image, &edit, mode.scope)?;
                before.push(target);
            }
            if !before.is_empty() {
                moves.push(FolderMove {
                    image_id: id.clone(),
                    before,
                });
            }
        }
        Ok(moves)
    })
}

/// 这张图与 `folder_id` 现在的关系。
fn place(conn: &Connection, folder_id: &str, image_id: &str) -> Result<FolderPlace, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT (SELECT added_at FROM folder_member WHERE folder_id = ?1 AND image_id = ?2),
                (SELECT member FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2)",
    )?;
    Ok(stmt.query_row(params![folder_id, image_id], |row| {
        Ok(FolderPlace {
            folder_id: folder_id.to_owned(),
            added_at: row.get(0)?,
            decided: row.get(1)?,
        })
    })?)
}

/// 这张图在 `from` 那一支里、除 `keep` 以外的归属。
fn leaving(
    conn: &Connection,
    from: &str,
    image_id: &str,
    keep: &str,
) -> Result<Vec<FolderPlace>, Error> {
    let mut stmt = conn.prepare_cached(
        "WITH RECURSIVE subtree(id) AS (
            SELECT ?1 UNION ALL SELECT f.id FROM folder f JOIN subtree s ON f.parent_id = s.id
         )
         SELECT folder_id FROM folder_member
         WHERE image_id = ?2 AND folder_id <> ?3 AND folder_id IN (SELECT id FROM subtree)
         ORDER BY folder_id",
    )?;
    let folders = stmt
        .query_map(params![from, image_id, keep], |row| row.get(0))?
        .collect::<Result<Vec<String>, _>>()?;
    folders
        .iter()
        .map(|folder_id| place(conn, folder_id, image_id))
        .collect()
}

/// 撤销 [`move_to_folder`]：动过的归属连同放入时刻和“画师决定过”的记录都回到之前的样子，
/// 之后 Eagle 重导与没移过时一样。原来所在的文件夹已经删除时整批不做；目标文件夹已删除时不用再移出。
pub(super) fn undo_folder_move(inner: &Inner, moves: &[FolderMove]) -> Result<(), Error> {
    let moves = moves.to_vec();
    let ids: Vec<String> = moves.iter().map(|moved| moved.image_id.clone()).collect();
    let lens = lens::lens_filter(inner.safe());
    inner.commit(move |tx, effects| {
        effects.list_stale();
        effects.images(ids.clone());
        for id in &ids {
            lens::require_visible(tx, &lens, id)?;
        }
        super::capture_move::require_unreserved(tx, &ids)?;
        for FolderMove { image_id, before } in &moves {
            for was in before {
                let folder = params![was.folder_id, image_id];
                tx.prepare_cached("DELETE FROM folder_member WHERE folder_id = ?1 AND image_id = ?2")?
                    .execute(folder)?;
                tx.prepare_cached("DELETE FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2")?
                    .execute(folder)?;
                match folders::ensure_folder(tx, &was.folder_id) {
                    Err(Error::UnknownFolder) if was.added_at.is_none() => continue,
                    exists => exists?,
                }
                if let Some(added_at) = was.added_at {
                    tx.prepare_cached(
                        "INSERT INTO folder_member (folder_id, image_id, added_at) VALUES (?1, ?2, ?3)",
                    )?
                    .execute(params![was.folder_id, image_id, added_at])?;
                }
                if let Some(member) = was.decided {
                    let image = std::slice::from_ref(image_id);
                    record_folder_decision(tx, &was.folder_id, image, member)?;
                }
            }
        }
        Ok(())
    })
}

/// 返回是否有图因分级改变跨过安全模式范围 `scope`（被安全模式封印或放出）。
fn apply(
    conn: &Connection,
    ids: &[String],
    edit: &ImageEdit,
    scope: SafeModeScope,
) -> Result<bool, Error> {
    match edit {
        ImageEdit::AddToFolder { folder_id } => {
            folders::ensure_folder(conn, folder_id)?;
            let mut stmt = conn.prepare_cached(
                "INSERT OR IGNORE INTO folder_member (folder_id, image_id, added_at)
                 VALUES (?1, ?2, ?3)",
            )?;
            let now = now_ms();
            for id in ids {
                stmt.execute(params![folder_id, id, now])?;
            }
            record_folder_decision(conn, folder_id, ids, true)?;
        }
        ImageEdit::RemoveFromFolder { folder_id } => {
            folders::ensure_folder(conn, folder_id)?;
            let mut stmt = conn.prepare_cached(
                "DELETE FROM folder_member WHERE folder_id = ?1 AND image_id = ?2",
            )?;
            for id in ids {
                stmt.execute(params![folder_id, id])?;
            }
            record_folder_decision(conn, folder_id, ids, false)?;
        }
        ImageEdit::SetNote { text } => {
            let mut stmt =
                conn.prepare_cached("UPDATE image SET note_manual = ?1 WHERE id = ?2")?;
            for id in ids {
                stmt.execute(params![text, id])?;
            }
        }
        ImageEdit::RevertNote => {
            let mut stmt =
                conn.prepare_cached("UPDATE image SET note_manual = NULL WHERE id = ?1")?;
            for id in ids {
                stmt.execute([id])?;
            }
        }
        ImageEdit::Delete => {
            let mut stmt = conn.prepare_cached(
                "UPDATE image SET deleted_at = coalesce(deleted_at, ?1), eagle_initial_trash = 0
                 WHERE id = ?2",
            )?;
            let now = now_ms();
            for id in ids {
                stmt.execute(params![now, id])?;
            }
        }
        ImageEdit::Restore => {
            let mut stmt = conn.prepare_cached(
                "UPDATE image SET deleted_at = NULL, eagle_initial_trash = 0 WHERE id = ?1",
            )?;
            for id in ids {
                stmt.execute([id])?;
            }
        }
        ImageEdit::SetRating { rating } => {
            return rating::set_manual(conn, ids, Some(*rating), scope);
        }
        ImageEdit::RevertRating => return rating::set_manual(conn, ids, None, scope),
        ImageEdit::RetryTagging => tagging_state::retry_images(conn, ids)?,
    }
    Ok(false)
}

/// `lens` 是浏览视角的过滤条件（安全模式），用于只列出看得见的新旧版本。
pub(super) fn detail(conn: &Connection, lens: &str, id: &str) -> Result<ImageDetail, Error> {
    let (width, height, manual_note, deleted_at, original_name, collected_at) = conn
        .query_row(
            "SELECT width, height, note_manual, deleted_at, original_name, coalesce(collected_at, imported_at) FROM image WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?)),
        )
        .optional()?
        .ok_or(Error::UnknownImage)?;
    let previous = conn
        .query_row(
            &format!(
                "SELECT image.id FROM image JOIN image AS this ON this.previous_image_id = image.id
                 WHERE this.id = ?1 AND {lens}"
            ),
            [id],
            |row| row.get(0),
        )
        .optional()?;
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
