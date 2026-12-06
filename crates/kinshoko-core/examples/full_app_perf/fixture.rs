//! The dense two-library fixture, and its description counted back from the databases.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use kinshoko_core::library::{
    FactSource, ImportOutcome, ImportSource, SourceTag, TagNamespace, TagRef,
};
use kinshoko_core::{DeviceLibraries, Library};
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};

use crate::Res;

const MODEL_SOURCE: &str = "bench";

pub(crate) struct Shape {
    pub(crate) mode: &'static str,
    pub(crate) libraries: [(&'static str, i64, i64); 2],
    pub(crate) tags: usize,
    pub(crate) rounds: usize,
}

pub(crate) const FULL: Shape = Shape {
    mode: "full",
    libraries: [("a", 1, 55_000), ("b", 50_001, 100_000)],
    tags: 2_000,
    rounds: 3,
};

pub(crate) const QUICK: Shape = Shape {
    mode: "quick",
    libraries: [("a", 1, 5_500), ("b", 5_001, 10_000)],
    tags: 400,
    rounds: 3,
};

fn seed_images(dir: &Path, first: i64, last: i64) -> Res<()> {
    let mut db = Connection::open(dir.join("library.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(30))?;
    let tx = db.transaction()?;
    tx.execute(
        "WITH RECURSIVE n(i) AS (VALUES(?1) UNION ALL SELECT i+1 FROM n WHERE i<?2)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         SELECT i,printf('%032x',i),printf('%064x',i),0,'png','sample.png',
                640,320+(i*73)%960,1,printf('sample-%d.png',i),i FROM n",
        params![first, last],
    )?;
    tx.execute(
        "INSERT INTO image_source(image_id,source,location,recorded_at,url,note)
         SELECT id,printf('pixiv:%d',seq/10),printf('artwork#p%d',seq%10),0,
                printf('https://www.pixiv.net/artworks/%d',seq/10),
                CASE WHEN seq%25=0 THEN printf('pixiv note %d',seq) END
         FROM image WHERE seq%10 < 3",
        [],
    )?;
    tx.execute(
        "UPDATE image SET note_manual=printf('bench note %d',seq) WHERE seq%40=0",
        [],
    )?;
    tx.execute(
        "UPDATE image SET rating_manual='general' WHERE seq%101=0",
        [],
    )?;
    tx.commit()?;
    Ok(())
}

/// Dense organisation data over the seeded rows. Tags already exist (created through the public API
/// on the one real image); this only distributes them, so every row satisfies the schema's checks.
fn seed_organisation(dir: &Path, tags: usize, dense: bool) -> Res<()> {
    let tags = i64::try_from(tags)?;
    let source = FactSource::model(MODEL_SOURCE).as_str().to_owned();
    let mut db = Connection::open(dir.join("library.sqlite"))?;
    db.busy_timeout(std::time::Duration::from_secs(30))?;
    let failure_column = {
        let mut stmt = db.prepare("SELECT name FROM pragma_table_info('tagging_state')")?;
        let names = stmt
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        names.iter().any(|name| name == "failure")
    };
    let tx = db.transaction()?;
    tx.execute_batch(
        "CREATE TEMP TABLE bench_tag AS
         SELECT row_number() OVER (ORDER BY name) - 1 AS idx, tag_id FROM tag_external;
         CREATE INDEX temp.bench_tag_idx ON bench_tag(idx);",
    )?;
    // Slot 0 is one of 20 popular tags in both density profiles.
    tx.execute(
        "WITH RECURSIVE k(j) AS (VALUES(0) UNION ALL SELECT j+1 FROM k WHERE j+1<?3)
         INSERT OR IGNORE INTO tag_fact(image_id,tag_id,source,score)
         SELECT image.id, t.tag_id, ?2, 0.35 + ((image.seq + k.j) % 60) / 100.0
         FROM image CROSS JOIN k
         JOIN bench_tag t ON t.idx = CASE WHEN k.j = 0 THEN image.seq % 20
                                          ELSE 20 + ((image.seq * 31 + (k.j - 1) * 977) % (?1 - 20)) END",
        params![tags, source, if dense { 16 } else { 8 }],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO tag_decision(image_id,tag_id,decision,decided_at)
         SELECT image.id, t.tag_id, 'add', image.seq FROM image
         JOIN bench_tag t ON t.idx = (image.seq * 7 + 3) % ?1
         WHERE image.seq % 13 = 0",
        params![tags],
    )?;
    tx.execute(
        "INSERT OR IGNORE INTO tag_decision(image_id,tag_id,decision,decided_at)
         SELECT image.id, t.tag_id, 'reject', image.seq FROM image
         JOIN bench_tag t ON t.idx = (image.seq * 31 + 977) % ?1
         WHERE image.seq % 17 = 0",
        params![tags],
    )?;
    tx.execute(
        "WITH RECURSIVE models(j) AS (VALUES(0) UNION ALL SELECT j+1 FROM models WHERE j+1<?2)
         INSERT OR IGNORE INTO rating_fact(image_id,source,rating,score)
         SELECT id, CASE WHEN j=0 THEN ?1 ELSE ?1 || '-' || j END,
                CASE WHEN seq % 50 = 0 THEN 'explicit'
                     WHEN seq % 10 = 9 THEN 'questionable'
                     WHEN seq % 10 >= 7 THEN 'sensitive'
                     ELSE 'general' END,
                0.8
         FROM image CROSS JOIN models",
        params![source, if dense { 10 } else { 1 }],
    )?;
    let tagging = if failure_column {
        "INSERT OR IGNORE INTO tagging_state(image_id,source,status,failure,reason,at)
         SELECT id, ?1,
                CASE WHEN seq % 997 = 0 THEN 'failed' ELSE 'done' END,
                CASE WHEN seq % 997 = 0 THEN 'bad_image' END,
                CASE WHEN seq % 997 = 0 THEN 'synthetic decode failure' END,
                seq
         FROM image"
    } else {
        "INSERT OR IGNORE INTO tagging_state(image_id,source,status,reason,at)
         SELECT id, ?1,
                CASE WHEN seq % 997 = 0 THEN 'failed' ELSE 'done' END,
                CASE WHEN seq % 997 = 0 THEN 'synthetic decode failure' END,
                seq
         FROM image"
    };
    tx.execute(tagging, params![source])?;
    // Plain SQL writers only mark image_fts_dirty. The fixture text is ASCII, so lower() matches
    // kinshoko_fold here and the searches measure the indexed path instead of an all-dirty fallback.
    if has_text_index(&tx)? {
        tx.execute_batch(
            "DELETE FROM image_fts WHERE rowid IN (SELECT seq FROM image_fts_dirty);
         INSERT INTO image_fts(rowid,original_name,note_manual,source_notes,source_urls,source_locations)
         SELECT image.seq, lower(image.original_name), lower(coalesce(image.note_manual,'')),
                (SELECT group_concat(lower(s.note), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.note IS NOT NULL),
                (SELECT group_concat(lower(s.url), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.url IS NOT NULL),
                (SELECT group_concat(lower(s.location), char(10)) FROM image_source s
                 WHERE s.image_id=image.id AND s.source<>'file')
         FROM image WHERE image.seq IN (SELECT seq FROM image_fts_dirty);
         DELETE FROM image_fts_dirty",
        )?;
    }
    // Copy the real image's placeholder (current pipeline, real bytes) to every synthetic row.
    tx.execute(
        "INSERT OR IGNORE INTO placeholder(sha256,pipeline,mime,bytes)
         SELECT image.sha256, p.pipeline, p.mime, p.bytes
         FROM image JOIN (SELECT pipeline, mime, bytes FROM placeholder LIMIT 1) p",
        [],
    )?;
    tx.execute("DROP TABLE temp.bench_tag", [])?;
    tx.execute(
        "UPDATE vocabulary_revision SET value = value + 1 WHERE only = 1",
        [],
    )?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn build_fixture(
    root: &Path,
    shape: &Shape,
    dense: bool,
) -> Res<(DeviceLibraries, Vec<Arc<Library>>)> {
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app)?;
    let mut libraries = Vec::new();
    for (index, (name, first, last)) in shape.libraries.iter().copied().enumerate() {
        let library = device.create(&root.join(name), name)?;
        library.set_safe_mode(false);
        let dir = library.info().root.clone();
        seed_images(&dir, first, last)?;
        image::RgbImage::from_fn(640, 393, |x, y| {
            image::Rgb([x as u8, y as u8, (x ^ y) as u8])
        })
        .save(dir.join("sample.png"))?;
        // One real import per library: it creates a real placeholder row and hosts the tag set.
        let tint: u8 = if index == 0 { 40 } else { 200 };
        let seed_png = root.join(format!("seed-{name}.png"));
        image::RgbImage::from_fn(320, 200, |x, y| image::Rgb([x as u8, y as u8, tint]))
            .save(&seed_png)?;
        let report = library
            .import(ImportSource {
                paths: vec![seed_png],
            })
            .wait();
        let host = report
            .items
            .iter()
            .find_map(|item| match &item.outcome {
                ImportOutcome::Imported { image_id } => Some(image_id.clone()),
                _ => None,
            })
            .ok_or("the seed image was not imported")?;
        let tags: Vec<SourceTag> = (0..shape.tags)
            .map(|i| SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: format!("bench_tag_{i:05}"),
                },
                score: Some(0.5),
            })
            .collect();
        library.replace_source_tags(&FactSource::model(MODEL_SOURCE), &host, &tags)?;
        seed_organisation(&dir, shape.tags, dense)?;
        libraries.push(library);
    }
    device.set_safe_mode(false);
    Ok((device, libraries))
}

fn count(conn: &Connection, sql: &str) -> Res<i64> {
    Ok(conn.query_row(sql, [], |row| row.get(0))?)
}

fn has_text_index(conn: &Connection) -> Res<bool> {
    Ok(count(
        conn,
        "SELECT count(*) FROM sqlite_schema WHERE name='image_fts_dirty'",
    )? != 0)
}

pub(crate) fn describe_fixture(libraries: &[Arc<Library>], shape: &Shape) -> Res<Value> {
    let mut per_library = Vec::new();
    let mut unique = HashSet::new();
    let mut rows = 0usize;
    for library in libraries {
        let conn = Connection::open(library.info().root.join("library.sqlite"))?;
        let shas = {
            let mut stmt = conn.prepare("SELECT sha256 FROM image")?;
            stmt.query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        rows += shas.len();
        unique.extend(shas);
        let mut ratings = Map::new();
        {
            let mut stmt =
                conn.prepare("SELECT rating, count(*) FROM rating_fact GROUP BY rating")?;
            let grouped = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            for (rating, n) in grouped {
                ratings.insert(rating, json!(n));
            }
        }
        per_library.push(json!({
            "name": library.info().name,
            "images": count(&conn, "SELECT count(*) FROM image")?,
            "tags": count(&conn, "SELECT count(*) FROM tag")?,
            "tagFacts": count(&conn, "SELECT count(*) FROM tag_fact")?,
            "tagDecisionsAdd": count(&conn, "SELECT count(*) FROM tag_decision WHERE decision='add'")?,
            "tagDecisionsReject": count(&conn, "SELECT count(*) FROM tag_decision WHERE decision='reject'")?,
            "ratingFacts": ratings,
            "manualRatings": count(&conn, "SELECT count(*) FROM image WHERE rating_manual IS NOT NULL")?,
            "taggingDone": count(&conn, "SELECT count(*) FROM tagging_state WHERE status='done'")?,
            "taggingFailed": count(&conn, "SELECT count(*) FROM tagging_state WHERE status='failed'")?,
            "pixivSources": count(&conn, "SELECT count(*) FROM image_source WHERE source LIKE 'pixiv:%'")?,
            "sourceNotes": count(&conn, "SELECT count(*) FROM image_source WHERE note IS NOT NULL")?,
            "manualNotes": count(&conn, "SELECT count(*) FROM image WHERE note_manual IS NOT NULL")?,
            "placeholders": count(&conn, "SELECT count(*) FROM placeholder")?,
            "ftsDirty": if has_text_index(&conn)? { Some(count(&conn, "SELECT count(*) FROM image_fts_dirty")?) } else { None },
        }));
    }
    Ok(json!({
        "mode": shape.mode,
        "imageRows": rows,
        "uniqueImages": unique.len(),
        "crossLibraryDuplicates": rows - unique.len(),
        "tagVocabularyPerLibrary": shape.tags,
        "subscriptions": 0,
        "subscriptionsNote": "the subscription store is not seeded; pixiv provenance lives in image_source rows",
        "libraries": per_library,
    }))
}
