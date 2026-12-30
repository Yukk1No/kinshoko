//! Release benchmark. Run from the checkout root with cargo run --release -p
//! kinshoko-core --example wall_large_library. Fixture setup is outside timings.
use std::error::Error;
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use kinshoko_core::DeviceLibraries;
use kinshoko_core::search::{Condition, ConditionTree, Term};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{ImageGate, Workspace, WorkspaceQuery};
use rusqlite::{Connection, params};

fn seed(path: &Path, first: i64, last: i64) -> rusqlite::Result<()> {
    let mut db = Connection::open(path.join("library.sqlite"))?;
    let tx = db.transaction()?;
    tx.execute(
        "WITH RECURSIVE n(i) AS (VALUES(?1) UNION ALL SELECT i+1 FROM n WHERE i<?2)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
         SELECT i,printf('%032x',i),printf('%064x',i),0,'png','sample.png',
                640,320+(i*73)%960,1,printf('sample-%d.png',i),i FROM n",
        params![first, last],
    )?;
    tx.execute(
        "INSERT INTO image_source(image_id,source,location,recorded_at)
         SELECT id,printf('pixiv:%d',seq/10),printf('artwork#p%d',seq%10),0
         FROM image WHERE seq%10 < 3",
        [],
    )?;
    tx.commit()
}

/// Prepare one cold directory for both executable versions in the native benchmark.
fn native_fixture(root: &Path) -> Result<(), Box<dyn Error>> {
    std::fs::create_dir(root)?;
    let root = root.canonicalize()?;
    kinshoko_core::AppSettings::open(&root.join("app"))?.set_run_log(true)?;
    let mut device = DeviceLibraries::open(&root.join("app"))?;
    for (name, first, last) in [("a", 1, 55_000), ("b", 50_001, 100_000)] {
        let dir = root.join(name);
        let library = device.create(&dir, name)?;
        seed(&dir, first, last)?;
        let mut db = Connection::open(dir.join("library.sqlite"))?;
        let tx = db.transaction()?;
        for kind in 0..16 {
            let height = 320 + 60 * kind;
            let raster = image::RgbImage::from_fn(640, height, |x, y| {
                image::Rgb([(x / 20) as u8, (y / 12) as u8, (kind * 15) as u8])
            });
            let file = format!("sample-{kind}.png");
            raster.save(dir.join(&file))?;
            let small = image::DynamicImage::from(raster).thumbnail(32, 32);
            let mut p32 = std::io::Cursor::new(Vec::new());
            small.write_to(&mut p32, image::ImageFormat::Png)?;
            tx.execute(
                "UPDATE image SET rel_path=?1,height=?2 WHERE seq%16=?3",
                params![file, height, kind],
            )?;
            tx.execute("INSERT INTO placeholder (sha256,pipeline,mime,bytes) SELECT sha256,'v1','image/png',?1 FROM image WHERE seq%16=?2",
                params![p32.into_inner(), kind])?;
        }
        tx.commit()?;
        drop(library);
    }
    Ok(())
}

fn timed<T>(name: &str, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let value = f();
    println!("{name}_ms={:.3}", start.elapsed().as_secs_f64() * 1000.0);
    value
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args_os().skip(1);
    let export = args.next();
    if export.as_deref() == Some(std::ffi::OsStr::new("--native-fixture")) {
        return native_fixture(Path::new(
            &args.next().ok_or("missing new fixture directory")?,
        ));
    }
    let fixture = tempfile::Builder::new()
        .prefix(".wall-bench-")
        .tempdir_in(".")?;
    let root = fixture.path().canonicalize()?;
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app)?;
    for (name, first, last) in [("a", 1, 55_000), ("b", 50_001, 100_000)] {
        let lib = device.create(&root.join(name), name)?;
        seed(&lib.info().root, first, last)?;
        if first == 1 {
            // One actual PNG for the cold/hot disk-cache probe; other rows are metadata only.
            let sample = image::RgbImage::from_fn(640, 393, |x, y| {
                image::Rgb([x as u8, y as u8, (x ^ y) as u8])
            });
            sample.save(lib.info().root.join("sample.png"))?;
            let id = format!("{:032x}", 1);
            for label in ["thumbnail_cold", "thumbnail_hot"] {
                timed(label, || -> Result<_, Box<dyn Error>> {
                    Ok(std::fs::read(lib.thumbnail(&id, 192)?)?)
                })?;
            }
        }
    }
    let gate = Arc::new(ImageGate::default());
    let mut workspace = Workspace::open_with_gate(&app, gate.clone())?;
    let mut catalog = TagCatalog::open(&app)?;
    let start = Instant::now();
    timed("cold_snapshot", || {
        workspace.status(&device, &mut catalog, false)
    })?;
    let mut query = WorkspaceQuery {
        scope: Default::default(),
        conditions: Default::default(),
        cursor: None,
        // Match the requested viewport; the default retains the original 500-card control.
        limit: std::env::var("WALL_FIRST_LIMIT").map_or(Ok(500), |v| v.parse())?,
        known_placeholders: vec![],
        stack_sets: true,
        ..Default::default()
    };
    let mut pending = timed("cold_match_sort_page", || {
        workspace.browse_rows(&device, &mut catalog, &query, false)
    })?;
    timed("placeholder_sql", || pending.fill_placeholders(&gate));
    let first = workspace.confirm(&device, &mut catalog, pending)?;
    assert_eq!(first.images, Some(100_000));
    let bytes = timed("serialize_page", || serde_json::to_vec(&first))?;
    println!(
        "first_page_backend_ms={:.3} bytes={}",
        start.elapsed().as_secs_f64() * 1000.0,
        bytes.len()
    );
    query.cursor = first.next_cursor;
    query.limit = 500;
    for _ in 0..5 {
        let page = timed("next_page", || {
            workspace.browse(&device, &mut catalog, &query, false)
        })?;
        query.cursor = page.next_cursor;
    }
    let all = timed("select_all", || {
        workspace.select_all(&device, &mut catalog, &query, false)
    })?;
    let all_bytes = timed("serialize_all", || serde_json::to_vec(&all))?;
    println!("select_all_bytes={}", all_bytes.len());
    let mut selection = query.clone();
    selection.limit = 4096;
    let mut expected = all.iter().flat_map(|card| {
        card.set
            .as_ref()
            .map_or_else(|| std::slice::from_ref(card), |set| set.pages.as_slice())
    });
    let mut position = None;
    let mut sum = 0;
    let mut peak = 0;
    let mut chunks = 0;
    timed(
        "select_chunks_with_encoding",
        || -> Result<(), Box<dyn Error>> {
            loop {
                let chunk = workspace.selection_chunk(
                    &device,
                    &mut catalog,
                    &selection,
                    false,
                    position,
                )?;
                assert!(chunk.1.iter().all(|c| expected.next() == Some(c)));
                let bytes = chunk.encode_compact()?.len();
                sum += bytes;
                peak = peak.max(bytes);
                chunks += 1;
                position = chunk.0;
                if position.is_none() {
                    break;
                }
            }
            assert!(expected.next().is_none());
            Ok(())
        },
    )?;
    println!("selection_chunk_count={chunks} selection_bytes={sum} largest_chunk_bytes={peak}");
    if let Some(path) = export {
        std::fs::write(path, &all_bytes)?;
    }
    let ten: std::collections::HashSet<_> =
        (0..10).map(|i| format!("{:064x}", 1 + i * 7919)).collect();
    let expected: Vec<_> = all
        .iter()
        .flat_map(|card| {
            card.set
                .as_ref()
                .map_or_else(|| std::slice::from_ref(card), |s| s.pages.as_slice())
        })
        .filter(|c| ten.contains(&c.id))
        .cloned()
        .collect();
    for _ in 0..5 {
        let control = timed(
            "review_via_full_result_with_serialization",
            || -> Result<_, Box<dyn Error>> {
                let reply = workspace.select_all(&device, &mut catalog, &query, false)?;
                Ok(serde_json::to_vec(&reply)?)
            },
        )?;
        assert_eq!(control.len(), all_bytes.len());
        drop(control);
        let bytes = timed(
            "review_ten_with_serialization",
            || -> Result<_, Box<dyn Error>> {
                let reply =
                    workspace.selection_cards(&device, &mut catalog, &query, false, Some(&ten))?;
                assert_eq!(reply, expected);
                Ok(serde_json::to_vec(&reply)?)
            },
        )?;
        println!("review_bytes={}", bytes.len());
    }
    query.cursor = None;
    query.conditions = ConditionTree {
        conditions: vec![Condition {
            any: vec![Term::TaggingUnfinished],
            negate: true,
        }],
    };
    for _ in 0..6 {
        let page = timed("special_page", || {
            workspace.browse(&device, &mut catalog, &query, false)
        })?;
        query.cursor = page.next_cursor;
    }
    query.cursor = None;
    for (operation, text, images) in [
        ("text_first_miss", "no-matching-label", 0),
        ("text_refined_miss", "no-matching-label-x", 0),
        ("text_first_hit", "sample-999", 111),
        ("text_refined_hit", "sample-9999", 11),
    ] {
        query.conditions = ConditionTree {
            conditions: vec![Condition {
                negate: false,
                any: vec![Term::Text {
                    text: text.into(),
                    tags: vec![],
                    similar: vec![],
                    ratings: vec![],
                }],
            }],
        };
        let page = timed(operation, || {
            workspace.browse(&device, &mut catalog, &query, false)
        })?;
        assert_eq!(page.images, Some(images));
    }
    let builds = workspace.browse_builds();
    query.conditions = ConditionTree::default();
    timed("clear_text", || {
        workspace.browse(&device, &mut catalog, &query, false)
    })?;
    println!(
        "clear_text_result_builds={}",
        workspace.browse_builds() - builds
    );
    Ok(())
}
