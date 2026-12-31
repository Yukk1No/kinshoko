//! 打开资料库时在后台补齐占位图，并清掉旧版存成文件的占位图。

use std::path::Path;
use std::sync::Weak;

use super::{
    Inner, PIPELINE, PLACEHOLDER, PlaceholderSource, SDR, insert_placeholders, load_placeholder,
};

/// 后台补齐时每攒这么多张写一次库。
const FILL_BATCH: usize = 32;

fn missing_batch(
    conn: &rusqlite::Connection,
    max_seq: i64,
) -> rusqlite::Result<Vec<(i64, PlaceholderSource)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT i.seq, i.sha256, i.rel_path, i.width, i.height FROM image i
         WHERE i.seq <= ?1 AND NOT EXISTS (
             SELECT 1 FROM placeholder p WHERE p.sha256 = i.sha256 AND p.pipeline = ?2)
         ORDER BY i.seq DESC LIMIT ?3",
    )?;
    stmt.query_map(
        rusqlite::params![max_seq, PIPELINE, FILL_BATCH as i64],
        |row| {
            Ok((
                row.get(0)?,
                PlaceholderSource {
                    sha: row.get(1)?,
                    rel_path: row.get(2)?,
                    width: row.get(3)?,
                    height: row.get(4)?,
                },
            ))
        },
    )?
    .collect()
}

/// 为缺少占位图（或只有旧管线版本的）参考图补齐，从新到旧（先补最可能在眼前的）。在后台线程里
/// 调用。之前存成文件的读进来，写进库后删掉文件；没有的现场生成。
/// 只持有弱引用：资料库关闭后在下一批之前停下，不让数据库连接活得比资料库久。
/// 失败只是这张图继续退回中性底色，下次打开再试。
pub(in crate::library) fn fill_placeholders(inner: Weak<Inner>) {
    let started = std::time::Instant::now();
    let Some(root) = inner.upgrade().map(|library| library.root.clone()) else {
        return;
    };
    let mut total = 0;
    let mut failed = 0;
    let mut max_seq = Some(i64::MAX);
    while let Some(ceiling) = max_seq {
        let batch = {
            let Some(library) = inner.upgrade() else {
                return;
            };
            let Ok(batch) = missing_batch(&library.readers.get(), ceiling) else {
                return;
            };
            batch
        };
        if total == 0 {
            crate::diagnostics::took("占位图补齐：查缺", started, Some(batch.len()));
        }
        let Some((last, _)) = batch.last() else {
            break;
        };
        // Advance on selection, even when every file in the batch is unreadable.
        max_seq = if batch.len() == FILL_BATCH {
            last.checked_sub(1)
        } else {
            None
        };
        total += batch.len();
        let mut rows = Vec::new();
        let mut files = Vec::new();
        for (_, source) in &batch {
            if inner.strong_count() == 0 {
                return;
            }
            match load_placeholder(&root, source) {
                Ok((row, file)) => {
                    rows.push(row);
                    files.extend(file);
                }
                Err(_) => failed += 1,
            }
        }
        let Some(inner) = inner.upgrade() else {
            return;
        };
        if inner
            .writer
            .run(move |conn| insert_placeholders(conn, &rows))
            .is_err()
        {
            return;
        }
        for file in files {
            let _ = std::fs::remove_file(file);
        }
    }
    if total > 0 {
        crate::diagnostics::took("占位图补齐：完成", started, Some(total));
    }
    if failed > 0 {
        crate::diagnostics::took("占位图补齐：失败张数", started, Some(failed));
    }
    sweep_placeholder_files(&inner, &root);
}

/// 迁移 0313 留下的标记还在时，删掉缓存目录里剩下的占位图文件，再删掉标记。补齐已经把它们读进
/// 表里（expand 过渡期同时存的文件，表里本来就有，补齐不会再碰）；万一有没读进去的，表里没有，
/// 下次打开补齐现场生成。补齐中途停下（资料库关了）时不扫，留到下次。有目录读不出或文件删不掉
/// （例如别的程序正开着它）时标记留着，下次打开再扫；本来就不在的算删掉了。
/// 扫目录时不握着资料库：Windows 上握着时资料库文件夹改不了名。
fn sweep_placeholder_files(inner: &Weak<Inner>, root: &Path) {
    let pending = {
        let Some(inner) = inner.upgrade() else {
            return;
        };
        inner.readers.get().query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master
                            WHERE type = 'table' AND name = 'placeholder_files_pending')",
            [],
            |r| r.get::<_, bool>(0),
        )
    };
    if !matches!(pending, Ok(true)) {
        return;
    }
    let gone = |result: std::io::Result<()>| match result {
        Ok(()) => true,
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    };
    let sdr = super::pipeline_dir(root).join(SDR);
    let marker = format!("-{PLACEHOLDER}.");
    let swept = (|| -> std::io::Result<bool> {
        let mut all = true;
        let dirs = match std::fs::read_dir(sdr) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(true),
            dirs => dirs?,
        };
        for dir in dirs {
            let dir = dir?;
            if !dir.file_type()?.is_dir() {
                continue;
            }
            for entry in std::fs::read_dir(dir.path())? {
                let entry = entry?;
                if entry.file_name().to_string_lossy().contains(&marker) {
                    all &= gone(std::fs::remove_file(entry.path()));
                }
            }
        }
        Ok(all)
    })();
    if matches!(swept, Ok(true))
        && let Some(inner) = inner.upgrade()
    {
        let _ = inner
            .writer
            .run(|conn| conn.execute_batch("DROP TABLE placeholder_files_pending;"));
    }
}

#[test]
fn fill_advances_past_failures_and_rechecks_the_next_page_after_writing() {
    let dir = tempfile::tempdir().unwrap();
    let library = crate::Library::create(dir.path(), "test").unwrap();
    let db = rusqlite::Connection::open(dir.path().join("library.sqlite")).unwrap();
    // Each readable original must match its own unique SHA, including the late import.
    let [old, concurrent, newest, imported] = [1, 2, 34, 35].map(|seq| {
        let path = dir.path().join(format!("{seq}.png"));
        image::RgbImage::from_pixel(2, 2, image::Rgb([seq, 0, 0]))
            .save(&path)
            .unwrap();
        crate::library::hash_file(&path).unwrap()
    });
    db.execute_batch(&format!(
        "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<34)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         SELECT x,x,CASE x WHEN 1 THEN '{old}' WHEN 2 THEN '{concurrent}'
                   WHEN 34 THEN '{newest}' ELSE printf('%064x', x) END,
                1,'png',x || '.png',2,2,1,x,0 FROM n;
         INSERT INTO placeholder VALUES('{old}','old','image/png',X'00');
         CREATE TRIGGER concurrent_fill AFTER INSERT ON placeholder WHEN NEW.sha256='{newest}'
         BEGIN
            INSERT INTO placeholder VALUES('{concurrent}',NEW.pipeline,'image/png',X'42');
            INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
            VALUES('new','{imported}',1,'png','35.png',2,2,1,'new',0);
         END;",
    )).unwrap();
    let weak = std::sync::Arc::downgrade(&library.inner);
    fill_placeholders(weak.clone());
    let current = || {
        db.query_row(
            "SELECT count(*) FROM placeholder WHERE pipeline=?1",
            [PIPELINE],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
    };
    assert_eq!(current(), 3);
    assert!(
        db.query_row(
            "SELECT bytes=X'42' FROM placeholder WHERE sha256=?1",
            [&concurrent],
            |r| r.get::<_, bool>(0)
        )
        .unwrap()
    );
    drop(library);
    fill_placeholders(weak);
    assert_eq!(current(), 3);
}

#[test]
fn missing_batch_is_bounded_newest_first_and_skips_current_placeholders() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE image(seq INTEGER PRIMARY KEY, sha256 TEXT UNIQUE, rel_path TEXT, width INT, height INT);
         CREATE TABLE placeholder(sha256 TEXT PRIMARY KEY, pipeline TEXT);
         WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<65)
         INSERT INTO image SELECT x,x,x,2,2 FROM n;",
    ).unwrap();
    let batch = missing_batch(&db, i64::MAX).unwrap();
    assert_eq!(batch.len(), FILL_BATCH);
    assert_eq!((batch[0].0, batch.last().unwrap().0), (65, 34));
    db.execute(
        "INSERT INTO placeholder SELECT sha256,?1 FROM image",
        [PIPELINE],
    )
    .unwrap();
    assert!(missing_batch(&db, i64::MAX).unwrap().is_empty());
}
