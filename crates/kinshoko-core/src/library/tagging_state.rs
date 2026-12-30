//! 打标进度（#52、#475）：按模型来源记下每张参考图打没打过。没有记录的图就是待打标的图；打不上标的图
//! 分两类记下原因：无法解码的只在画师手动重试时再打，反复让打标子进程崩溃的下次启动时重试一次。

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::rating::require_image;
use super::tags::FactSource;
use super::{Error, Inner, LibraryEvent, now_ms};

/// 一张图的打标结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaggingOutcome {
    /// 建议已写入。
    Done,
    /// 这张图无法解码，附原因；只有画师手动重试时才再打（[`RetryTagging::AllFailed`]）。
    BadImage(String),
    /// 这张图反复让打标子进程崩溃，附原因。不一定怪这张图（驱动或子进程的偶发故障），
    /// 下次启动时重试一次（[`RetryTagging::CrashedOnly`]）。
    Crashed(String),
}

/// 让哪些打不上标的图重新成为待打标的图（#475）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RetryTagging {
    /// 只重试反复崩溃的图：启动时自动重试用。
    CrashedOnly,
    /// 两类都重试：画师手动重试用。
    AllFailed,
}

/// 一张图为什么没有完成自动标签（#475）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum TaggingFailure {
    /// 无法解码这张图。
    Unreadable,
    /// 这张图反复让打标子进程崩溃。
    Crashed,
}

/// 打不上标的图，按两类分别计数（#475）；不含回收站中的。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FailedTagging {
    pub unreadable: u32,
    pub crashed: u32,
}

impl std::ops::Add for FailedTagging {
    type Output = FailedTagging;

    fn add(self, other: FailedTagging) -> FailedTagging {
        FailedTagging {
            unreadable: self.unreadable.saturating_add(other.unreadable),
            crashed: self.crashed.saturating_add(other.crashed),
        }
    }
}

const BATCH_SQL: &str = "SELECT i.id, i.seq FROM image i
         WHERE i.deleted_at IS NULL AND i.seq <= ?3 AND NOT EXISTS (
            SELECT 1 FROM tagging_state s WHERE s.image_id = i.id AND s.source = ?1)
           AND NOT EXISTS (
            SELECT 1 FROM capture_move m WHERE m.image_id = i.id AND m.phase <> 'applied')
         ORDER BY i.seq DESC LIMIT ?2";

pub(super) fn images_to_tag(
    conn: &Connection,
    source: &FactSource,
    limit: u32,
    max_seq: i64,
) -> Result<(Vec<String>, i64), Error> {
    let mut stmt = conn.prepare_cached(BATCH_SQL)?;
    let mut rows = stmt.query(params![source.as_str(), limit, max_seq])?;
    let mut ids = Vec::new();
    let mut next = i64::MAX;
    while let Some(row) = rows.next()? {
        ids.push(row.get(0)?);
        next = row.get::<_, i64>(1)?.checked_sub(1).unwrap_or(i64::MAX);
    }
    Ok((ids, next))
}

const PENDING: &str = "SELECT COUNT(*) FROM image i
         WHERE i.deleted_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM tagging_state s WHERE s.image_id = i.id AND s.source = ?1)
           AND NOT EXISTS (
            SELECT 1 FROM capture_move m WHERE m.image_id = i.id AND m.phase <> 'applied')";
// CROSS JOIN keeps sparse failures on the outer loop. Read-only libraries
// without the partial index can still use the original source index.
const FAILED: &str = "SELECT coalesce(SUM(s.failure = 'bad_image'), 0),
                coalesce(SUM(s.failure = 'crashed'), 0)
         FROM tagging_state s CROSS JOIN image i ON i.id = s.image_id
         WHERE s.source = ?1 AND s.status = 'failed' AND i.deleted_at IS NULL";

fn pending_count(conn: &Connection, source: &FactSource) -> Result<u32, Error> {
    Ok(conn
        .prepare_cached(PENDING)?
        .query_row([source.as_str()], |r| r.get(0))?)
}

fn failure_counts(conn: &Connection, source: &FactSource) -> Result<FailedTagging, Error> {
    let mut stmt = conn.prepare_cached(FAILED)?;
    Ok(stmt.query_row([source.as_str()], |r| {
        Ok(FailedTagging {
            unreadable: r.get(0)?,
            crashed: r.get(1)?,
        })
    })?)
}

pub(super) fn count_images_to_tag(inner: &Inner, source: &FactSource) -> Result<u32, Error> {
    pending_count(&inner.readers.get(), source)
}

pub(super) fn count_failed_tagging(
    inner: &Inner,
    source: &FactSource,
) -> Result<FailedTagging, Error> {
    failure_counts(&inner.readers.get(), source)
}

// data_version observes other connections only. On the library's single writer,
// track changes to the two predicates transactionally, without changing the file
// format. A normal tagging commit changes exactly one tagging_state row, even
// when it also writes many tags, ratings and search projections.
fn track_tagging_changes(conn: &mut Connection) -> rusqlite::Result<()> {
    if conn
        .prepare_cached("SELECT 1 FROM sqlite_temp_schema WHERE name='tagging_revision'")?
        .exists([])?
    {
        return Ok(());
    }
    let tx = conn.transaction()?;
    tx.execute_batch(
        "CREATE TEMP TABLE tagging_revision(value INTEGER NOT NULL);
         INSERT INTO tagging_revision VALUES(0);",
    )?;
    for table in ["image", "capture_move", "tagging_state"] {
        for op in ["INSERT", "DELETE", "UPDATE"] {
            let columns = match (table, op) {
                ("image", "UPDATE") => " OF id, seq, deleted_at",
                ("capture_move", "UPDATE") => " OF image_id, phase",
                _ => "",
            };
            tx.execute_batch(&format!(
                "CREATE TEMP TRIGGER tagging_{table}_{op} AFTER {op}{columns} ON main.{table}
                 BEGIN UPDATE tagging_revision SET value = value + 1; END;"
            ))?;
        }
    }
    tx.commit()
}

impl super::Library {
    pub(crate) fn tagging_version(&self) -> Result<(i64, i64), Error> {
        self.inner.writer.run(|conn| {
            track_tagging_changes(conn)?;
            let external = conn
                .prepare_cached("PRAGMA main.data_version")?
                .query_row([], |r| r.get(0))?;
            let local = conn
                .prepare_cached("SELECT value FROM temp.tagging_revision")?
                .query_row([], |r| r.get(0))?;
            Ok((external, local))
        })
    }

    pub(crate) fn tagging_counts(
        &self,
        source: &FactSource,
    ) -> Result<(u32, FailedTagging), Error> {
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        Ok((pending_count(&tx, source)?, failure_counts(&tx, source)?))
    }

    #[doc(hidden)]
    pub fn tagging_count_runs(&self) -> (i32, i32) {
        let conn = self.inner.readers.first();
        let runs = |sql: &str| {
            conn.prepare_cached(sql)
                .unwrap()
                .get_status(rusqlite::StatementStatus::Run)
        };
        (runs(PENDING), runs(FAILED))
    }
}

/// 反复崩溃时记下的原因以它开头；#475 之前的失败记录靠它分类。
// 不上界面：只记进资料库的打标记录，界面不读
pub(crate) const CRASHED_REASON: &str = "打标子进程在这张图上反复出错";

/// 迁移（#475）：打不上标的图分两类。`failure` 只在 `status = 'failed'` 的行有值：`bad_image` 无法解码，
/// 只在画师手动重试时再打；`crashed` 反复让打标子进程崩溃，不一定怪这张图，下次启动时重试一次。
/// 之前的失败只有原因文字，按 [`CRASHED_REASON`] 前缀分类。可以重跑：列已经在时只补分类。
pub(super) fn add_tagging_failure(tx: &rusqlite::Transaction) -> rusqlite_migration::HookResult {
    let has_column = tx
        .prepare("SELECT 1 FROM pragma_table_info('tagging_state') WHERE name = 'failure'")?
        .exists([])?;
    if !has_column {
        tx.execute_batch(
            "ALTER TABLE tagging_state
             ADD COLUMN failure TEXT CHECK (failure IN ('bad_image', 'crashed'))",
        )?;
    }
    tx.execute(
        "UPDATE tagging_state
         SET failure = CASE WHEN reason LIKE ?1 || '%' THEN 'crashed' ELSE 'bad_image' END
         WHERE status = 'failed' AND failure IS NULL",
        [CRASHED_REASON],
    )?;
    Ok(())
}

/// 这张图有没有打不上标、属于哪类；有几个模型来源都打不上时取最近记下的。
pub(super) fn failure_of(conn: &Connection, id: &str) -> Result<Option<TaggingFailure>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT failure FROM tagging_state WHERE image_id = ?1 AND status = 'failed'
         ORDER BY at DESC LIMIT 1",
    )?;
    Ok(stmt
        .query_row([id], |row| {
            Ok(match row.get_ref(0)?.as_str()? {
                "crashed" => TaggingFailure::Crashed,
                _ => TaggingFailure::Unreadable,
            })
        })
        .optional()?)
}

/// 让这些图重新待打标（画师在详情里重试，#475）：只清掉打不上标的记录，打完的不重打。
pub(super) fn retry_images(conn: &Connection, ids: &[String]) -> Result<(), Error> {
    let mut stmt =
        conn.prepare_cached("DELETE FROM tagging_state WHERE image_id = ?1 AND status = 'failed'")?;
    for id in ids {
        stmt.execute([id])?;
    }
    Ok(())
}

pub(super) fn retry_failed_tagging(
    inner: &Inner,
    source: &FactSource,
    which: RetryTagging,
) -> Result<u32, Error> {
    let source = source.clone();
    let cleared = inner.writer.run(move |conn| {
        let sql = match which {
            RetryTagging::CrashedOnly => {
                "DELETE FROM tagging_state
                 WHERE source = ?1 AND status = 'failed' AND failure = 'crashed'
                 RETURNING image_id"
            }
            RetryTagging::AllFailed => {
                "DELETE FROM tagging_state WHERE source = ?1 AND status = 'failed'
                 RETURNING image_id"
            }
        };
        let mut stmt = conn.prepare(sql)?;
        let ids = stmt
            .query_map([source.as_str()], |r| r.get(0))?
            .collect::<Result<Vec<String>, _>>()?;
        Ok::<_, Error>(ids)
    })?;
    let count = u32::try_from(cleared.len()).unwrap_or(u32::MAX);
    // 查找条件「自动标签未完成」与详情里的未完成一行都跟着变（#475）。
    failures_changed(inner, cleared);
    Ok(count)
}

/// 打不上标的记录变了：这些图的详情与按「自动标签未完成」查找的结果要重新读取（#475）。
fn failures_changed(inner: &Inner, image_ids: Vec<String>) {
    if image_ids.is_empty() {
        return;
    }
    inner.hub.publish(LibraryEvent::ImagesChanged {
        library_id: inner.info.id.clone(),
        image_ids,
    });
}

pub(super) fn finish_tagging(
    inner: &Inner,
    source: &FactSource,
    image_id: &str,
    outcome: TaggingOutcome,
) -> Result<(), Error> {
    let (source, id) = (source.clone(), image_id.to_owned());
    let failed = outcome != TaggingOutcome::Done;
    let changed = inner.writer.run(move |conn| {
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let changed = record_tagging_in(&tx, &source, &id, &outcome)?;
        tx.commit()?;
        Ok::<_, Error>(changed)
    })?;
    if failed && changed {
        failures_changed(inner, vec![image_id.to_owned()]);
    }
    Ok(())
}

pub(super) fn record_tagging_in(
    tx: &rusqlite::Transaction,
    source: &FactSource,
    id: &str,
    outcome: &TaggingOutcome,
) -> Result<bool, Error> {
    require_image(tx, id)?;
    let (status, failure, reason) = match outcome {
        TaggingOutcome::Done => ("done", None, None),
        TaggingOutcome::BadImage(reason) => ("failed", Some("bad_image"), Some(reason.as_str())),
        TaggingOutcome::Crashed(reason) => ("failed", Some("crashed"), Some(reason.as_str())),
    };
    // A late failure must not invalidate an already committed result for this model.
    let changed = tx.execute(
        "INSERT INTO tagging_state (image_id, source, status, failure, reason, at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (image_id, source)
         DO UPDATE SET status = excluded.status, failure = excluded.failure,
                       reason = excluded.reason, at = excluded.at
         WHERE excluded.status = 'done' OR tagging_state.status <> 'done'",
        params![id, source.as_str(), status, failure, reason, now_ms()],
    )?;
    Ok(changed != 0)
}

#[test]
fn failure_counts_seek_sparse_failures_and_work_without_the_index() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("test.db");
    let db = super::store::create_db(&path, "test").unwrap();
    let source = FactSource::model("test");
    db.execute_batch(
        "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         SELECT x,x,x,1,'png',x,1,1,1,x,0 FROM n;
         INSERT INTO tagging_state(image_id,source,status,at) SELECT id,'model:test','done',0 FROM image;
         INSERT INTO tagging_state(image_id,source,status,failure,at) VALUES ('1','model:other','failed','crashed',0);",
    ).unwrap();
    assert_eq!(
        failure_counts(&db, &source).unwrap(),
        FailedTagging::default()
    );
    let plan: String = db
        .query_row(
            &format!("EXPLAIN QUERY PLAN {FAILED}"),
            [source.as_str()],
            |r| r.get(3),
        )
        .unwrap();
    assert!(plan.contains("tagging_failed_by_source"), "{plan}");
    db.execute_batch(
        "UPDATE tagging_state SET status='failed', failure='crashed'
                      WHERE source='model:test' AND image_id='1'",
    )
    .unwrap();
    assert_eq!(failure_counts(&db, &source).unwrap().crashed, 1);
    db.execute_batch(
        "UPDATE tagging_state SET status='failed', failure='bad_image'
         WHERE source='model:test' AND CAST(image_id AS INTEGER) BETWEEN 2 AND 50;
         UPDATE image SET deleted_at=1 WHERE id='50';",
    )
    .unwrap();
    let expected = FailedTagging {
        unreadable: 48,
        crashed: 1,
    };
    assert_eq!(failure_counts(&db, &source).unwrap(), expected);
    db.execute_batch("DROP INDEX tagging_failed_by_source")
        .unwrap();
    assert_eq!(failure_counts(&db, &source).unwrap(), expected);
    drop(db);
    let db = super::store::open_db(&path).unwrap();
    assert!(
        db.prepare("SELECT 1 FROM sqlite_schema WHERE name='tagging_failed_by_source'")
            .unwrap()
            .exists([])
            .unwrap()
    );
    retry_images(&db, &["1".into()]).unwrap();
    assert_eq!(failure_counts(&db, &source).unwrap().crashed, 0);
    assert_eq!(pending_count(&db, &source).unwrap(), 1);
}

#[test]
fn local_reordering_invalidates_the_tagging_frontier() {
    let temp = tempfile::tempdir().unwrap();
    let library = super::Library::create(temp.path(), "test").unwrap();
    library.inner.writer.run(|db| db.execute_batch(
        "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         VALUES('a','a',1,'png','a',1,1,1,'a',0)",
    )).unwrap();
    let before = library.tagging_version().unwrap();
    library
        .inner
        .writer
        .run(|db| db.execute_batch("UPDATE image SET seq=42 WHERE id='a'"))
        .unwrap();
    assert_ne!(library.tagging_version().unwrap(), before);
}

#[test]
fn bounded_tail_seeks_past_completed_images() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE image(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, deleted_at INTEGER);
         CREATE INDEX image_deleted ON image(deleted_at, seq);
         CREATE TABLE tagging_state(image_id TEXT, source TEXT, PRIMARY KEY(image_id,source));
         CREATE TABLE capture_move(image_id TEXT PRIMARY KEY, phase TEXT);
         WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000)
         INSERT INTO image SELECT x,x,NULL FROM n;
         INSERT INTO tagging_state SELECT id,'model:test' FROM image WHERE seq>100;",
    )
    .unwrap();
    let source = FactSource::model("test");
    let steps = || {
        db.prepare_cached(BATCH_SQL)
            .unwrap()
            .reset_status(rusqlite::StatementStatus::VmStep)
    };
    let full = images_to_tag(&db, &source, 16, i64::MAX).unwrap();
    let full_steps = steps();
    let bounded = images_to_tag(&db, &source, 16, 100).unwrap();
    let bounded_steps = steps();
    assert_eq!(full, bounded);
    assert_eq!(bounded.1, 84);
    assert!(
        bounded_steps * 100 < full_steps,
        "{bounded_steps} vs {full_steps}"
    );
}

#[test]
fn latest_failure_is_scoped_to_the_image_and_refreshes_after_retry() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE tagging_state(image_id TEXT, status TEXT, failure TEXT, at INTEGER);
         INSERT INTO tagging_state VALUES ('a','failed','bad_image',1),
         ('a','failed','crashed',2), ('a','done',NULL,3), ('b','failed','bad_image',4);",
    )
    .unwrap();
    assert_eq!(
        failure_of(&conn, "a").unwrap(),
        Some(TaggingFailure::Crashed)
    );
    retry_images(&conn, &["a".into()]).unwrap();
    assert_eq!(failure_of(&conn, "a").unwrap(), None);
    assert_eq!(
        failure_of(&conn, "b").unwrap(),
        Some(TaggingFailure::Unreadable)
    );
}

#[test]
fn late_failure_cannot_undo_a_completed_model_result() {
    let mut conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE image(id TEXT PRIMARY KEY);
         INSERT INTO image VALUES ('a');
         CREATE TABLE tagging_state(image_id TEXT, source TEXT, status TEXT, failure TEXT,
             reason TEXT, at INTEGER, PRIMARY KEY(image_id, source));",
    )
    .unwrap();
    let model = FactSource::model("one");
    let tx = conn.transaction().unwrap();
    let failed = TaggingOutcome::Crashed("late".into());
    record_tagging_in(&tx, &model, "a", &failed).unwrap();
    record_tagging_in(&tx, &model, "a", &TaggingOutcome::Done).unwrap();
    assert!(!record_tagging_in(&tx, &model, "a", &failed).unwrap());
    assert_eq!(failure_of(&tx, "a").unwrap(), None);
    record_tagging_in(&tx, &FactSource::model("two"), "a", &failed).unwrap();
    assert_eq!(failure_of(&tx, "a").unwrap(), Some(TaggingFailure::Crashed));
}
