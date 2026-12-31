//! 永久删除（#67，#42“永久删除两步”）：只删回收站里的图。
//!
//! 1. 预览：核对每张图都在回收站里，经参考组用途 port（[`ReferenceGroupUsage`]）查出用到它们的
//!    参考组，给出令牌。令牌绑定资料库、图片集合、回收站修订号、安全模式与受影响的参考组。
//! 2. 执行：重新查参考组、在写事务里重新算令牌，不一致就拒绝（[`Error::DeletePreviewStale`]），
//!    要求重新预览。参考组读不懂时无法核对，预览与执行都报错，不跳过。
//!
//! 执行时在同一个事务里删掉参考图记录及其全部整理结果，并记下待清除的原文件；提交后删除
//! 原文件与缩略图，再删记录。提交后崩溃时，下次打开资料库接着清（见 `recovery.rs`）。
//! 参考组文件不改：成员与布局都保留，核对时这张图显示为“已从资料库中删除”。

use std::path::Path;
use std::sync::OnceLock;

use rusqlite::{Connection, Transaction, params};
use serde::Serialize;
use sha2::{Digest, Sha256};
use ts_rs::TS;

use super::{
    Error, Inner, LibraryEvent, SafeMode, fault, lens, recovery::ownership, tags, thumbnail,
};
use crate::reference_groups::{GroupUsage, ReferenceGroupUsage};

/// 永久删除预览：将删除的图、受影响的参考组和执行时要交回的令牌。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PermanentDeletePreview {
    /// 将永久删除的参考图（去重，按给出的先后）。
    pub image_ids: Vec<String>,
    /// 用到这些图的参考组；为空时直接确认。
    pub groups: Vec<GroupUsage>,
    /// 执行永久删除时交回；回收站、受影响的参考组或安全模式变化后失效。
    pub token: String,
}

fn trash_revision(conn: &Connection) -> Result<i64, Error> {
    Ok(conn.query_row("SELECT value FROM trash_revision", [], |r| r.get(0))?)
}

/// 进程内的随机盐：令牌只在这次运行内有效，不能凭内容拼出来。
fn salt() -> &'static str {
    static SALT: OnceLock<String> = OnceLock::new();
    SALT.get_or_init(|| uuid::Uuid::new_v4().simple().to_string())
}

struct Bound<'a> {
    library_id: &'a str,
    image_ids: &'a [String],
    trash_revision: i64,
    /// 安全模式的开关与范围（#223）：任一项变了，预览就过期。
    safe_mode: SafeMode,
    groups: &'a [GroupUsage],
}

impl Bound<'_> {
    fn token(&self) -> String {
        let mut ids = self.image_ids.to_vec();
        ids.sort();
        let mut h = Sha256::new();
        for part in [salt(), self.library_id] {
            h.update(part.as_bytes());
            h.update([0]);
        }
        for id in &ids {
            h.update(id.as_bytes());
            h.update([0]);
        }
        h.update(self.trash_revision.to_le_bytes());
        h.update([self.safe_mode.encode()]);
        h.update(serde_json::to_vec(self.groups).unwrap_or_default());
        format!("{:x}", h.finalize())
    }
}

fn groups_using(
    inner: &Inner,
    ids: &[String],
    usage: &dyn ReferenceGroupUsage,
) -> Result<Vec<GroupUsage>, Error> {
    usage
        .groups_using(&inner.info.id, ids)
        .map_err(Error::reference_groups)
}

pub(super) fn preview(
    inner: &Inner,
    ids: &[String],
    usage: &dyn ReferenceGroupUsage,
) -> Result<PermanentDeletePreview, Error> {
    let ids = super::write::unique(ids);
    let safe_mode = inner.safe();
    let lens = lens::lens_filter(safe_mode);
    let batches = super::write::batches(&ids)?;
    let checked_revision = || -> Result<_, Error> {
        let mut conn = inner.readers.get();
        let tx = conn.transaction()?;
        super::write::require_images(&tx, &batches, &lens, true)?;
        trash_revision(&tx)
    };
    let revision = checked_revision()?;
    let groups = groups_using(inner, &ids, usage)?;
    // Group lookup runs outside SQLite. Ratings can change without a trash revision.
    if checked_revision()? != revision || inner.safe() != safe_mode {
        return Err(Error::DeletePreviewStale);
    }
    let token = Bound {
        library_id: &inner.info.id,
        image_ids: &ids,
        trash_revision: revision,
        safe_mode,
        groups: &groups,
    }
    .token();
    Ok(PermanentDeletePreview {
        image_ids: ids,
        groups,
        token,
    })
}

/// Locally visible trash in the artist's deletion order.
pub(super) fn trash_ids(inner: &Inner) -> Result<Vec<String>, Error> {
    let lens = inner.lens_filter();
    let conn = inner.readers.get();
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT image.id FROM image WHERE image.deleted_at IS NOT NULL AND {lens}
             ORDER BY image.deleted_at, image.id"
    ))?;
    Ok(stmt
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?)
}

pub(super) fn execute(
    inner: &Inner,
    ids: &[String],
    token: &str,
    usage: &dyn ReferenceGroupUsage,
) -> Result<(), Error> {
    let ids = super::write::unique(ids);
    let groups = groups_using(inner, &ids, usage)?;
    let safe_mode = inner.safe();
    let lens = lens::lens_filter(safe_mode);
    let library_id = inner.info.id.clone();
    let token = token.to_owned();
    let batches = super::write::batches(&ids)?;
    let guard = super::import::lock_file(&inner.root, ".import.lock")?;
    guard.lock()?;
    {
        let conn = inner.readers.get();
        let mut paths = conn.prepare_cached(
            "SELECT rel_path FROM image WHERE id IN (SELECT value FROM json_each(?1))",
        )?;
        for batch in &batches {
            for path in paths.query_map([batch], |row| row.get::<_, String>(0))? {
                ownership::remember_path(&inner.root, &path?)?;
            }
        }
    }
    let deleted = ids.clone();
    let revision = inner.write(move |tx| {
        let expected = Bound {
            library_id: &library_id,
            image_ids: &deleted,
            trash_revision: trash_revision(tx)?,
            safe_mode,
            groups: &groups,
        }
        .token();
        if expected != token {
            return Err(Error::DeletePreviewStale);
        }
        super::write::require_images(tx, &batches, &lens, true)?;
        super::capture_move::require_unreserved_batches(tx, &batches)?;
        for batch in batches {
            remove_batch(tx, &batch, true)?;
        }
        tags::bump_revision(tx)
    })?;
    drop(guard);
    fault::hit(fault::PERMANENT_DELETE_AFTER_COMMIT);
    let removed = clear_after_commit(inner);
    let library_id = inner.info.id.clone();
    inner.hub.publish(LibraryEvent::ImagesChanged {
        library_id: library_id.clone(),
        image_ids: ids,
    });
    inner.hub.publish(LibraryEvent::VocabularyChanged {
        library_id,
        revision,
    });
    thumbnail::remove_many(&inner.root, &removed?);
    Ok(())
}

/// 删掉一张参考图的记录及其全部整理结果，记下待清除的原文件。
/// `record_eagle_deletion` 为真时（永久删除）同时记录已删内容，防止 Eagle 再次导入；
/// 为假时（如跨库移动释放原图）不记录，同一内容以后照常可以再收进来。
pub(crate) fn remove_image(
    tx: &Transaction,
    id: &str,
    record_eagle_deletion: bool,
) -> Result<(), Error> {
    super::rating::require_image(tx, id)?;
    remove_batch(
        tx,
        &serde_json::json!([id]).to_string(),
        record_eagle_deletion,
    )
}

fn remove_batch(tx: &Transaction, batch: &str, record_eagle_deletion: bool) -> Result<(), Error> {
    if record_eagle_deletion {
        tx.prepare_cached(
            "INSERT INTO eagle_deleted_content (sha256, deleted_at)
             SELECT sha256, ?2 FROM image WHERE id IN (SELECT value FROM json_each(?1))
             ON CONFLICT(sha256) DO UPDATE SET deleted_at = excluded.deleted_at",
        )?
        .execute(params![batch, super::now_ms()])?;
    }
    for sql in [
        "INSERT OR IGNORE INTO original_removal (rel_path, sha256)
         SELECT rel_path, sha256 FROM image WHERE id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM region_note WHERE (source_id, external_id, sha256) IN
             (SELECT source_id, external_id, sha256 FROM source_binding WHERE image_id IN (SELECT value FROM json_each(?1)))",
        "DELETE FROM source_binding WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM image_source WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM image_colour WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM folder_member WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM folder_decision WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM rating_fact WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM tagging_state WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM tag_fact WHERE image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM tag_decision WHERE image_id IN (SELECT value FROM json_each(?1))",
        // 新版本不再指向被删的旧版本。
        "UPDATE image SET previous_image_id = NULL WHERE previous_image_id IN (SELECT value FROM json_each(?1))",
        "DELETE FROM image WHERE id IN (SELECT value FROM json_each(?1))",
    ] {
        tx.prepare_cached(sql)?.execute([batch])?;
    }
    Ok(())
}

/// Acquire before queuing the writer, in the same order as publication.
pub(super) fn clear_after_commit(inner: &Inner) -> Result<Vec<String>, Error> {
    let root = inner.root.clone();
    let guard = super::import::lock_file(&root, ".import.lock")?;
    guard.lock()?;
    inner.writer.run(move |conn| clear_removals(conn, &root))
}

/// 清除记下的原文件，返回已清除的 SHA-256（供删除缩略图）。文件又被参考图或进行中的导入
/// 使用时保留文件；活图引用会取消清除，只有导入 pending 时留待撤回后清除。
pub(super) fn clear_removals(conn: &Connection, root: &Path) -> Result<Vec<String>, Error> {
    // 有备份正在复制这个资料库（原文件租约，#69）：一个也不清，留到之后的永久删除或下次打开。
    let library_id: String = conn.query_row("SELECT id FROM library", [], |r| r.get(0))?;
    if super::backup::leased(&library_id) {
        return Ok(Vec::new());
    }
    #[cfg(test)]
    fault::interleave("after_lease_check");
    if !conn.query_row("SELECT EXISTS(SELECT 1 FROM original_removal)", [], |r| {
        r.get::<_, bool>(0)
    })? {
        return Ok(Vec::new());
    }
    let Some(_cleanup) = super::backup::try_cleanup(root, &library_id)? else {
        return Ok(Vec::new());
    };
    // Cancel only debts whose image is live in the very same SQLite statement.
    // Publication is locked; a later delete can only add a fresh debt.
    conn.execute(
        "DELETE FROM original_removal WHERE rel_path IN (
            SELECT r.rel_path FROM image i CROSS JOIN original_removal r ON r.rel_path=i.rel_path
         )",
        [],
    )?;
    let pending = {
        let mut stmt = conn.prepare(
            "SELECT rowid, rel_path, sha256 FROM original_removal
             WHERE rel_path NOT IN (
                SELECT r.rel_path FROM import_pending p CROSS JOIN original_removal r ON r.rel_path=p.rel_path
             )",
        )?;
        stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?
    };
    #[cfg(test)]
    fault::interleave("after_owner_scan");
    let mut removed = Vec::new();
    for (rowid, rel_path, sha) in pending {
        let path = match ownership::removal(root, &rel_path).and_then(|stamp| {
            super::recovery::retire(root, &rel_path, &sha, None, stamp.as_deref())
        }) {
            Ok(path) => path,
            Err(e) => {
                // Keep the debt and proof for retry without blocking library opening.
                crate::diagnostics::warn("permanent_delete.retire", e.kind());
                continue;
            }
        };
        // 占位图跟着原图走（#313）；缩略图等派生图文件由调用方按返回的 SHA-256 删除。
        conn.prepare_cached(
            "DELETE FROM placeholder WHERE sha256 = ?1
             AND NOT EXISTS (SELECT 1 FROM image WHERE sha256 = ?1)",
        )?
        .execute([&sha])?;
        if conn
            .prepare_cached(
                "DELETE FROM original_removal WHERE rowid=?1 AND rel_path=?2 AND sha256=?3",
            )?
            .execute(params![rowid, rel_path, sha])?
            == 0
        {
            continue;
        }
        unlink(ownership::proof(root, &rel_path));
        removed.push(sha);
        if !fault::fail(fault::PERMANENT_DELETE_BEFORE_UNLINK) {
            // If unlink fails, the staging sweep or the next publication removes the witness.
            unlink(path);
        }
    }
    Ok(removed)
}

fn unlink(path: std::path::PathBuf) {
    if let Err(e) = std::fs::remove_file(path)
        && e.kind() != std::io::ErrorKind::NotFound
    {
        crate::diagnostics::warn("permanent_delete.unlink", e.kind());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    #[test]
    fn opening_retries_only_the_original_that_could_not_be_retired() {
        use crate::library::Library;
        use std::fs;

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("lib");
        drop(Library::create(&root, "test").unwrap());
        let blocked = "originals/aa/blocked.png";
        let other = "originals/aa/other.png";
        fs::create_dir_all(root.join("originals/aa")).unwrap();
        let db = Connection::open(root.join("library.sqlite")).unwrap();
        for rel in [blocked, other] {
            fs::write(root.join(rel), rel).unwrap();
            ownership::remember_path(&root, rel).unwrap();
            db.execute(
                "INSERT INTO original_removal (rel_path, sha256) VALUES (?1, ?2)",
                params![rel, format!("{:x}", Sha256::digest(rel.as_bytes()))],
            )
            .unwrap();
        }
        drop(db);

        // A directory at the original path forces withdrawal to fail on every platform.
        let parked = dir.path().join("parked");
        fs::rename(root.join(blocked), &parked).unwrap();
        fs::create_dir(root.join(blocked)).unwrap();
        let library = Library::open(&root).unwrap();
        let pending = || {
            library
                .inner
                .readers
                .get()
                .query_row(
                    "SELECT group_concat(rel_path) FROM original_removal",
                    [],
                    |r| r.get::<_, Option<String>>(0),
                )
                .unwrap()
        };
        assert_eq!(pending().as_deref(), Some(blocked));
        assert!(ownership::proof(&root, blocked).is_file());
        assert!(!root.join(other).exists());

        fs::remove_dir(root.join(blocked)).unwrap();
        fs::rename(parked, root.join(blocked)).unwrap();
        assert_eq!(clear_after_commit(&library.inner).unwrap().len(), 1);
        assert_eq!(pending(), None);
        assert!(!root.join(blocked).exists());
    }

    #[test]
    fn preview_drops_results_when_a_rating_seals_the_image_during_group_lookup() {
        use crate::library::{ContentRating, ImageEdit, Library};

        struct Groups<'a>(&'a Library);
        impl ReferenceGroupUsage for Groups<'_> {
            fn groups_using(
                &self,
                _: &str,
                ids: &[String],
            ) -> Result<Vec<GroupUsage>, crate::reference_groups::GroupError> {
                self.0
                    .edit_batch(
                        ids,
                        &[ImageEdit::SetRating {
                            rating: ContentRating::Explicit,
                        }],
                    )
                    .unwrap();
                Ok(vec![])
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let library = Library::create(&dir.path().join("lib"), "test").unwrap();
        library.inner.write(|tx| {
            tx.execute_batch("INSERT INTO image
                (id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at,deleted_at)
                VALUES ('a','hash-a',1,'png','a.png',1,1,1,'a',0,1)")?;
            Ok(())
        }).unwrap();
        let preview = library.preview_empty_trash(&Groups(&library));
        assert!(library.trash_ids().unwrap().is_empty());
        assert!(matches!(preview, Err(Error::UnknownImage)));
    }

    #[test]
    fn missing_original_and_thumbnail_do_not_block_batch_deletion() {
        struct Groups;
        impl ReferenceGroupUsage for Groups {
            fn groups_using(
                &self,
                _: &str,
                _: &[String],
            ) -> Result<Vec<GroupUsage>, crate::reference_groups::GroupError> {
                Ok(vec![])
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("lib");
        let library = crate::library::Library::create(&root, "test").unwrap();
        let sha = format!("{:x}", Sha256::digest(b"original"));
        let rel = format!("originals/{}/{sha}.png", &sha[..2]);
        let file = root.join(&rel);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, b"original").unwrap();
        library.inner.write(move |tx| {
            tx.execute(
                "INSERT INTO image (id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at,deleted_at)
                 VALUES ('a',?1,8,'png',?2,1,1,1,'a',0,1), ('b',?3,8,'png',?4,1,1,1,'b',0,1)",
                params![sha, rel, "cd".repeat(32), format!("originals/cd/{}.png", "cd".repeat(32))],
            )?;
            Ok(())
        }).unwrap();
        library
            .inner
            .write(|tx| {
                tx.execute_batch(
                    "CREATE TEMP TRIGGER deny_b BEFORE DELETE ON image
                WHEN old.id='b' BEGIN SELECT RAISE(ABORT,'permission denied'); END;",
                )?;
                Ok(())
            })
            .unwrap();
        let ids = ["a".into(), "b".into(), "a".into()];
        let preview = library.preview_permanent_delete(&ids, &Groups).unwrap();
        assert_eq!(preview.image_ids, ["a", "b"]);
        assert!(
            library
                .permanent_delete(&ids, &preview.token, &Groups)
                .is_err()
        );
        assert_eq!(library.trash_ids().unwrap().len(), 2);
        assert!(file.is_file());
        library
            .inner
            .write(|tx| {
                tx.execute_batch("DROP TRIGGER deny_b")?;
                Ok(())
            })
            .unwrap();
        library
            .permanent_delete(&ids, &preview.token, &Groups)
            .unwrap();
        assert!(!file.exists());
        assert!(library.trash_ids().unwrap().is_empty());
        assert!(clear_after_commit(&library.inner).unwrap().is_empty());
    }

    #[test]
    fn removal_scans_each_owner_once_and_retries_pending_imports() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join(super::super::STAGING_DIR)).unwrap();
        let db = Connection::open_in_memory().unwrap();
        let reads = Arc::new(AtomicUsize::new(0));
        let counter = reads.clone();
        db.create_scalar_function(
            "seen",
            1,
            rusqlite::functions::FunctionFlags::SQLITE_UTF8,
            move |ctx| {
                counter.fetch_add(1, Ordering::Relaxed);
                ctx.get::<String>(0)
            },
        )
        .unwrap();
        db.execute_batch(
            "
            CREATE TABLE library(id TEXT);
            INSERT INTO library VALUES('test');
            CREATE TABLE original_removal(rel_path TEXT PRIMARY KEY, sha256 TEXT);
            CREATE TABLE placeholder(sha256 TEXT);
            CREATE TABLE live(path TEXT);
            CREATE TABLE importing(path TEXT);
            CREATE VIEW image AS SELECT seen(path) rel_path, path sha256 FROM live;
            CREATE VIEW import_pending AS SELECT seen(path) rel_path FROM importing;
            INSERT INTO live VALUES('shared'),('other');
            INSERT INTO importing VALUES('shared'),('pending'),('pending');
            INSERT INTO original_removal VALUES('shared','a'),('pending','b');
            WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
            INSERT INTO original_removal SELECT i,i FROM n;
        ",
        )
        .unwrap();
        for path in ["shared", "pending"] {
            std::fs::write(tmp.path().join(path), b"original").unwrap();
        }
        ownership::remember_path(tmp.path(), "pending").unwrap();
        let sha = super::super::hash_file(&tmp.path().join("pending")).unwrap();
        db.execute(
            "UPDATE original_removal SET sha256=?1 WHERE rel_path='pending'",
            [&sha],
        )
        .unwrap();
        assert_eq!(clear_removals(&db, tmp.path()).unwrap().len(), 100);
        assert!(tmp.path().join("shared").exists());
        assert!(tmp.path().join("pending").exists());
        assert_eq!(reads.load(Ordering::Relaxed), 5);
        db.execute_batch("DELETE FROM importing; DELETE FROM live")
            .unwrap();
        assert_eq!(clear_removals(&db, tmp.path()).unwrap(), [sha]);
        assert!(!tmp.path().join("pending").exists());
        assert!(tmp.path().join("shared").exists());
    }
}
