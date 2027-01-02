//! 文件夹（Folder）：资料库内组织参考图的层级分组。建、改名、移动在这里；
//! 放入与移出参考图走 [`super::Library::edit`]。

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{Error, Inner, LIVE, now_ms};

/// 侧栏文件夹树的一个节点。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FolderNode {
    pub id: String,
    pub name: String,
    /// 直接放在这个文件夹里、可见的参考图张数（不含子文件夹，不含回收站）。
    pub count: u32,
    pub children: Vec<FolderNode>,
}

/// 删掉的一棵文件夹（根在前、父在子前），连同让它原样放回所需的一切。
/// 由 [`delete`] 返回、交给 [`restore`]；后端不留存，前端拿着它就是“可撤销”，丢了就不能撤销。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedFolders {
    folders: Vec<DeletedFolder>,
    members: Vec<DeletedMember>,
    decisions: Vec<DeletedDecision>,
    eagle: Vec<DeletedEagleLink>,
    // Only roots hidden by this deletion, paired with their tombstone timestamps.
    #[serde(default)]
    #[ts(type = "Array<[string, number]>")]
    smart_roots: Vec<(String, i64)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedFolder {
    id: String,
    name: String,
    parent_id: Option<String>,
    #[ts(type = "number")]
    ord: i64,
    #[ts(type = "number")]
    created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedMember {
    folder_id: String,
    image_id: String,
    #[ts(type = "number")]
    added_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedDecision {
    folder_id: String,
    image_id: String,
    member: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedEagleLink {
    source_id: String,
    external_id: String,
    folder_id: String,
}

pub(super) fn valid_name(name: &str) -> Result<String, Error> {
    let name = name.trim();
    if name.is_empty() {
        return Err(Error::InvalidFolderName);
    }
    Ok(name.to_owned())
}

pub(super) fn ensure_folder(conn: &Connection, id: &str) -> Result<(), Error> {
    conn.prepare_cached("SELECT 1 FROM folder WHERE id = ?1")?
        .query_row([id], |_| Ok(()))
        .optional()?
        .ok_or(Error::UnknownFolder)
}

fn parent_of(conn: &Connection, id: &str) -> Result<Option<String>, Error> {
    conn.prepare_cached("SELECT parent_id FROM folder WHERE id = ?1")?
        .query_row([id], |row| row.get(0))
        .optional()?
        .ok_or(Error::UnknownFolder)
}

fn reorder(
    conn: &Connection,
    parent: Option<&str>,
    id: &str,
    position: Option<usize>,
) -> Result<(), Error> {
    let mut ids = conn
        .prepare_cached(
            "SELECT id FROM folder WHERE parent_id IS ?1 AND id<>?2 ORDER BY ord, created_at, id",
        )?
        .query_map(params![parent, id], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if let Some(at) = position {
        ids.insert(at.min(ids.len()), id.to_owned());
    }
    let mut stmt = conn.prepare_cached(
        "UPDATE folder SET parent_id=?1, ord=?2 WHERE id=?3 AND (parent_id IS NOT ?1 OR ord<>?2)",
    )?;
    for (ord, id) in ids.iter().enumerate() {
        stmt.execute(params![parent, ord as i64, id])?;
    }
    Ok(())
}

pub(super) fn create(inner: &Inner, name: &str, parent: Option<&str>) -> Result<String, Error> {
    let name = valid_name(name)?;
    let parent = parent.map(str::to_owned);
    inner.write(move |tx| {
        if let Some(p) = &parent {
            ensure_folder(tx, p)?;
        }
        insert(tx, &name, parent.as_deref())
    })
}

/// 排在同级最后。
fn insert(conn: &Connection, name: &str, parent: Option<&str>) -> Result<String, Error> {
    let id = uuid::Uuid::now_v7().simple().to_string();
    conn.prepare_cached(
        "INSERT INTO folder (id, name, parent_id, ord, created_at)
             SELECT ?1, ?2, ?3, coalesce(max(ord) + 1, 0), ?4 FROM folder WHERE parent_id IS ?3",
    )?
    .execute(params![id, name, parent, now_ms()])?;
    Ok(id)
}

/// `parent` 下面叫这个名字的文件夹，没有就新建；有几个同名的取排在最前的。
pub(super) fn child_named(
    conn: &Connection,
    parent: Option<&str>,
    name: &str,
) -> Result<String, Error> {
    let existing = conn
        .prepare_cached(
            "SELECT id FROM folder WHERE parent_id IS ?1 AND name = ?2
             ORDER BY ord, created_at, id LIMIT 1",
        )?
        .query_row(params![parent, name], |row| row.get(0))
        .optional()?;
    match existing {
        Some(id) => Ok(id),
        None => insert(conn, name, parent),
    }
}

pub(super) fn rename(inner: &Inner, id: &str, name: &str) -> Result<(), Error> {
    let name = valid_name(name)?;
    let id = id.to_owned();
    inner.write(move |tx| {
        match tx.execute(
            "UPDATE folder SET name = ?1 WHERE id = ?2",
            params![name, id],
        )? {
            0 => Err(Error::UnknownFolder),
            _ => Ok(()),
        }
    })
}

pub(super) fn move_to(
    inner: &Inner,
    id: &str,
    parent: Option<&str>,
    position: u32,
) -> Result<(), Error> {
    let id = id.to_owned();
    let parent = parent.map(str::to_owned);
    inner.write(move |tx| {
        let old_parent = parent_of(tx, &id)?;
        if old_parent != parent {
            if let Some(target) = &parent {
                let cycle = tx
                    .prepare_cached(
                        "WITH RECURSIVE ancestors(id, parent_id) AS (
                            SELECT id, parent_id FROM folder WHERE id=?1
                            UNION SELECT f.id, f.parent_id FROM folder f
                            JOIN ancestors a ON f.id=a.parent_id
                         ) SELECT MAX(id=?2) FROM ancestors",
                    )?
                    .query_row(params![target, id], |r| r.get::<_, Option<bool>>(0))?
                    .ok_or(Error::UnknownFolder)?;
                if cycle {
                    return Err(Error::FolderCycle);
                }
            }
            reorder(tx, old_parent.as_deref(), &id, None)?;
        }
        reorder(tx, parent.as_deref(), &id, Some(position as usize))
    })
}

/// 删除文件夹及其子文件夹。图片不删，只去掉这些文件夹的归属；没有其他文件夹的图因此回到
/// 未归类。Eagle 文件夹的对应一并去掉：重导时 Eagle 还有、本库却没有对应的文件夹视为画师删掉的，
/// 不再建回来（见 `eagle::sync_folders`）。
///
/// 这个文件夹或它的子文件夹是正在进行的导入的保存位置时拒绝（[`Error::FolderReceivingImport`]），
/// 导入结束后再删。从核对到提交一直持有导入登记表的锁；导入在同一把锁里核对保存位置并登记
/// （[`super::Library::import_to`]），所以导入要么先登记（这里拒绝），要么等提交后看到文件夹已不在。
pub(super) fn delete(inner: &Inner, id: &str) -> Result<DeletedFolders, Error> {
    let id = id.to_owned();
    inner.write_holding(inner.import_folders.clone(), move |tx, receiving| {
        let mut folders = subtree(tx, &id)?;
        let root = folders.first().ok_or(Error::UnknownFolder)?;
        if folders.iter().any(|f| receiving.contains(&f.id)) {
            return Err(Error::FolderReceivingImport);
        }
        let ids = json(&folders.iter().map(|f| &f.id).collect::<Vec<_>>())?;
        // 截图收藏换位置（#149）已在这个资料库准备收下一张图：它的目标文件夹（含上级）到整笔移动做完前不能删。
        let moving: bool = tx
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM capture_move
                 WHERE role = 'target' AND phase <> 'applied'
                 AND json_extract(detail, '$.folderId') IN (SELECT value FROM json_each(?1)))",
            )?
            .query_row([&ids], |row| row.get(0))?;
        if moving {
            return Err(Error::FolderReceivingImport);
        }
        #[cfg(test)]
        tests::after_receiving_check(&id);
        let parent = root.parent_id.clone();
        // Sync can leave gaps. Undo inserts into the renumbered siblings,
        // so save the display position using the same tie-breakers as reorder.
        folders[0].ord = tx
            .prepare_cached(
                "SELECT COUNT(*) FROM folder WHERE parent_id IS ?1
                 AND (ord, created_at, id) < (?2, ?3, ?4)",
            )?
            .query_row(params![parent, root.ord, root.created_at, id], |r| r.get(0))?;
        let mut deleted = snapshot(tx, folders, &ids)?;
        // A root tombstone hides its smart descendants. Keep folder_id for undo.
        deleted.smart_roots = tx
            .prepare_cached(&format!(
                "UPDATE smart_folder SET deleted_at={touch}, edited_at={touch}
             WHERE folder_id IN (SELECT value FROM json_each(?1)) AND deleted_at IS NULL
             RETURNING id, deleted_at",
                touch = super::smart_folders::TOUCH
            ))?
            .query_map(params![ids, now_ms()], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?;
        for (table, key) in [
            ("folder_member", "folder_id"),
            ("folder_decision", "folder_id"),
            ("eagle_folder", "folder_id"),
            ("folder", "id"),
        ] {
            tx.prepare_cached(&format!(
                "DELETE FROM {table} WHERE {key} IN (SELECT value FROM json_each(?1))"
            ))?
            .execute([&ids])?;
        }
        reorder(tx, parent.as_deref(), &id, None)?;
        Ok(deleted)
    })
}

// Parents must precede their children for foreign keys during undo.
fn subtree(conn: &Connection, root: &str) -> Result<Vec<DeletedFolder>, Error> {
    // Each folder has one parent, so a reachable cycle must revisit the root.
    let folders = conn
        .prepare_cached(
            "WITH RECURSIVE tree(id, depth) AS (
                SELECT id, 0 FROM folder WHERE id=?1
                UNION ALL SELECT f.id, depth+1 FROM folder f JOIN tree t ON f.parent_id=t.id WHERE f.id<>?1
             ) SELECT id, name, parent_id, ord, created_at FROM folder JOIN tree USING(id)
               ORDER BY depth, ord, created_at, id",
        )?
        .query_map([root], |row| {
            Ok(DeletedFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                parent_id: row.get(2)?,
                ord: row.get(3)?,
                created_at: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    if let Some(parent) = folders.first().and_then(|f| f.parent_id.as_ref())
        && folders.iter().any(|f| &f.id == parent)
    {
        return Err(Error::FolderCycle);
    }
    Ok(folders)
}

fn snapshot(
    conn: &Connection,
    folders: Vec<DeletedFolder>,
    ids: &str,
) -> Result<DeletedFolders, Error> {
    let members = conn
        .prepare_cached(
            "SELECT folder_id, image_id, added_at FROM folder_member
             WHERE folder_id IN (SELECT value FROM json_each(?1)) ORDER BY rowid",
        )?
        .query_map([ids], |row| {
            Ok(DeletedMember {
                folder_id: row.get(0)?,
                image_id: row.get(1)?,
                added_at: row.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let decisions = conn
        .prepare_cached(
            "SELECT folder_id, image_id, member FROM folder_decision
             WHERE folder_id IN (SELECT value FROM json_each(?1))",
        )?
        .query_map([ids], |row| {
            Ok(DeletedDecision {
                folder_id: row.get(0)?,
                image_id: row.get(1)?,
                member: row.get::<_, i64>(2)? != 0,
            })
        })?
        .collect::<Result<_, _>>()?;
    let eagle = conn
        .prepare_cached(
            "SELECT source_id, external_id, folder_id FROM eagle_folder
             WHERE folder_id IN (SELECT value FROM json_each(?1))",
        )?
        .query_map([ids], |row| {
            Ok(DeletedEagleLink {
                source_id: row.get(0)?,
                external_id: row.get(1)?,
                folder_id: row.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(DeletedFolders {
        folders,
        members,
        decisions,
        eagle,
        smart_roots: Vec::new(),
    })
}

fn json(rows: &[impl Serialize]) -> Result<String, Error> {
    Ok(serde_json::to_string(rows).map_err(std::io::Error::other)?)
}

/// 把 [`delete`] 删掉的文件夹原样放回：名称、子文件夹、成员、同级里的位置都照旧。
/// 原来的上级已经不在了就放到顶层；删除之后被永久删除的图、被去掉的导入来源不再放回。
pub(super) fn restore(inner: &Inner, deleted: DeletedFolders) -> Result<(), Error> {
    inner.write(move |tx| {
        // 换位置（#149）锁着的图不放回文件夹：例如移到未归类、复用的那张，放回就与回执不符。
        let members = json(&deleted.members)?;
        if tx
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM capture_move WHERE role IN ('source','target')
                 AND phase <> 'applied' AND image_id IN (SELECT value->>'imageId' FROM json_each(?1)))",
            )?
            .query_row([&members], |r| r.get(0))?
        {
            return Err(Error::CaptureMoveConflict);
        }
        let root = deleted.folders.first().ok_or(Error::UnknownFolder)?;
        // Receipts cross IPC. SQLite checks foreign keys after the entire
        // INSERT, so even mutually referencing rows could otherwise pass.
        let mut seen = std::collections::HashSet::with_capacity(deleted.folders.len());
        seen.insert(&root.id);
        for folder in &deleted.folders[1..] {
            let parent = folder.parent_id.as_ref().ok_or(Error::UnknownFolder)?;
            if !seen.contains(parent) || !seen.insert(&folder.id) {
                return Err(Error::FolderCycle);
            }
        }
        let parent = match &root.parent_id {
            Some(p) if seen.contains(p) => return Err(Error::FolderCycle),
            Some(p) => match ensure_folder(tx, p) {
                Ok(()) => Some(p.as_str()),
                Err(Error::UnknownFolder) => None,
                Err(err) => return Err(err),
            },
            None => None,
        };
        tx.prepare_cached(
            "INSERT INTO folder (id, name, parent_id, ord, created_at)
             SELECT value->>'id', value->>'name', CASE WHEN key=0 THEN ?2 ELSE value->>'parentId' END,
                    value->>'ord', value->>'createdAt' FROM json_each(?1) ORDER BY key",
        )?
        .execute(params![json(&deleted.folders)?, parent])?;
        let restored = tx
            .prepare_cached(
                "UPDATE smart_folder SET deleted_at=NULL WHERE folder_id IN (SELECT id FROM folder)
                 AND (id, deleted_at) IN (SELECT value->>0, value->>1 FROM json_each(?1))",
            )?
            .execute([json(&deleted.smart_roots)?])?;
        if restored != deleted.smart_roots.len() {
            return Err(Error::SmartFolderUndoStale);
        }
        reorder(tx, parent, &root.id, Some(root.ord.max(0) as usize))?;
        tx.prepare_cached(
            "INSERT INTO folder_member (folder_id, image_id, added_at)
             SELECT j.value->>'folderId', i.id, j.value->>'addedAt'
             FROM json_each(?1) j JOIN image i ON i.id=j.value->>'imageId' ORDER BY j.key",
        )?
        .execute([members])?;
        tx.prepare_cached(
            "INSERT INTO folder_decision (folder_id, image_id, member)
             SELECT j.value->>'folderId', i.id, j.value->>'member'
             FROM json_each(?1) j JOIN image i ON i.id=j.value->>'imageId'",
        )?
        .execute([json(&deleted.decisions)?])?;
        tx.prepare_cached(
            "INSERT OR IGNORE INTO eagle_folder (source_id, external_id, folder_id)
             SELECT s.id, j.value->>'externalId', j.value->>'folderId'
             FROM json_each(?1) j JOIN import_source s ON s.id=j.value->>'sourceId'",
        )?
        .execute([json(&deleted.eagle)?])?;
        Ok(())
    })
}

/// 文件夹树，计数只算可见的图；空文件夹保留，父级不累计子级。
pub(super) fn tree(conn: &Connection, lens: &str) -> Result<Vec<FolderNode>, Error> {
    read_tree(
        conn,
        &format!(
            "SELECT id, name, parent_id, coalesce(n, 0) FROM folder LEFT JOIN (
                SELECT m.folder_id, COUNT(*) AS n FROM folder_member m
                JOIN image ON image.id=m.image_id WHERE {LIVE} AND {lens} GROUP BY m.folder_id
             ) ON folder_id=id ORDER BY ord, created_at, id"
        ),
    )
}

pub(super) fn structure(conn: &Connection) -> Result<Vec<FolderNode>, Error> {
    read_tree(
        conn,
        "SELECT id, name, parent_id, 0 FROM folder ORDER BY ord, created_at, id",
    )
}

fn read_tree(conn: &Connection, sql: &str) -> Result<Vec<FolderNode>, Error> {
    type Children = std::collections::HashMap<String, Vec<FolderNode>>;
    fn attach(nodes: &mut [FolderNode], children: &mut Children) {
        for node in nodes {
            if let Some(mut branch) = children.remove(&node.id) {
                attach(&mut branch, children);
                node.children = branch;
            }
        }
    }

    let mut roots = Vec::new();
    let mut children = Children::new();
    let mut stmt = conn.prepare_cached(sql)?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let siblings = match row.get::<_, Option<String>>(2)? {
            Some(parent) => children.entry(parent).or_default(),
            None => &mut roots,
        };
        siblings.push(FolderNode {
            id: row.get(0)?,
            name: row.get(1)?,
            count: row.get(3)?,
            children: Vec::new(),
        });
    }
    attach(&mut roots, &mut children);
    Ok(roots)
}

#[cfg(test)]
mod tests;
