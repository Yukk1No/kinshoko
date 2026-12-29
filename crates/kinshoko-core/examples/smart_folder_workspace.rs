//! S3 backend benchmark. Run in release mode with:
//! cargo run --release -p kinshoko-core --example smart_folder_workspace --locked
//! Each fixture is created in a fresh system temp directory and removed before the next run.

use kinshoko_core::DeviceLibraries;
use kinshoko_core::library::ContentRating;
use kinshoko_core::library::SmartFolderEdit;
use kinshoko_core::library::SmartFolderScope;
use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};
use rusqlite::{Connection, params};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

fn seed(db: &std::path::Path, images: i64, folders: &[String]) -> rusqlite::Result<()> {
    let mut db = Connection::open(db)?;
    let tx = db.transaction()?;
    tx.execute(
        "WITH RECURSIVE fixture(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM fixture WHERE n < ?1)
         INSERT INTO image(seq,id,sha256,size,format,rel_path,width,height,orientation,original_name,
                           imported_at,collected_at,deleted_at,rating_manual)
         SELECT n,printf('image-%07d',n),printf('%064x',n),750000,'png',printf('fixture/%d.png',n),
             1280,960,1,printf('Reference %d.png',n),1775000000000,
             1775000000000 - (n/11 % 90)*86400000,
             CASE WHEN n%47=0 THEN 1775000000000 END,
             CASE WHEN n%17=0 THEN 'explicit' WHEN n%11=0 THEN 'sensitive' ELSE 'general' END
         FROM fixture",
        [images],
    )?;
    tx.execute_batch(
        "INSERT INTO image_source(image_id,source,location,recorded_at,url)
         SELECT id,'file',rel_path,imported_at,printf('https://source-%d.example/%d',seq/7%4,seq)
         FROM image WHERE seq%3<>0;",
    )?;
    for (i, folder) in folders.iter().enumerate() {
        let label = format!("fixture-tag-{i}");
        tx.execute("INSERT INTO tag VALUES (?1,'general',0)", [&label])?;
        tx.execute("INSERT INTO tag_name VALUES (?1,'en',?1)", [&label])?;
        tx.execute(
            "INSERT INTO tag_fact SELECT id,?1,'file',NULL FROM image WHERE seq%4=?2 OR seq%13=?2",
            params![label, i as i64],
        )?;
        tx.execute(
            "INSERT INTO folder_member SELECT ?1,id,0 FROM image WHERE seq/3%5=?2",
            params![folder, i as i64],
        )?;
    }
    tx.commit()
}

fn stats(label: &str, samples: &mut [Duration]) {
    samples.sort_unstable();
    let ms = |p: usize| samples[(samples.len() * p).div_ceil(100) - 1].as_secs_f64() * 1000.0;
    println!(
        "{label} n={} p50={:.2} ms p95={:.2} ms max={:.2} ms",
        samples.len(),
        ms(50),
        ms(95),
        ms(100)
    );
}

fn run(root: &std::path::Path, images: i64) -> Result<(), Box<dyn std::error::Error>> {
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app)?;
    let library = device.create(&root.join("library"), "Fixture")?;
    let library_id = library.info().id;
    let mut folders = Vec::new();
    for i in 0..4 {
        folders.push(library.create_folder(&format!("Folder {i}"), None)?);
    }
    seed(
        &root.join("library").join("library.sqlite"),
        images,
        &folders,
    )?;
    let mut catalog = TagCatalog::open(&app)?;
    let inspection = catalog.synchronize(&library)?;
    let mut saved = Vec::new();
    for (i, folder) in folders.into_iter().enumerate() {
        let label = format!("fixture-tag-{i}");
        let tag = inspection
            .mappings
            .iter()
            .find(|m| m.local_tag_id == label)
            .unwrap()
            .catalog_id
            .clone();
        let conditions = [
            TermInput::Tag {
                id: tag,
                dismissed: vec![],
            },
            TermInput::Rating {
                ratings: vec![ContentRating::General],
            },
            TermInput::Folder { id: folder },
            TermInput::Collected {
                after: Some(1775000000000 - (20 + i as i64 * 10) * 86400000),
                before: None,
                within_days: None,
            },
            TermInput::SourceLink {
                text: format!("source-{i}.example"),
            },
        ];
        let mut parent: Option<String> = None;
        for (kind, term) in conditions.into_iter().enumerate() {
            let id = library.create_smart_folder(
                SmartFolderEdit {
                    name: format!("Fixture {i}/{kind}"),
                    parent: parent.clone(),
                    containing_folder_id: None,
                    scope: parent.as_deref().map_or(SmartFolderScope::Library, |id| {
                        SmartFolderScope::SmartFolder { id: id.to_owned() }
                    }),
                    query: SearchInput {
                        exact: false,
                        conditions: vec![ConditionInput {
                            any: vec![term],
                            negate: false,
                        }],
                    },
                },
                inspection.clone(),
            )?;
            if kind == 0 {
                parent = Some(id.clone());
            }
            saved.push(id);
        }
    }
    println!(
        "images={images} smart_folders={} safe_mode=true limit=120",
        saved.len()
    );
    let mut cold_counts = Vec::new();
    let mut warm_counts = Vec::new();
    let mut new_opens = Vec::new();
    let mut repeat_opens = Vec::new();
    let mut runtime = Workspace::open(&app)?;
    let initial = Instant::now();
    runtime.status(&device, &mut catalog, true)?;
    println!(
        "initial workspace snapshot {:.2} ms",
        initial.elapsed().as_secs_f64() * 1000.0
    );
    for _ in 0..10 {
        let mut workspace = Workspace::open(&app)?;
        workspace.status(&device, &mut catalog, true)?;
        let start = Instant::now();
        let counts = workspace.smart_folder_counts(&device, &mut catalog, &library_id, true)?;
        cold_counts.push(start.elapsed());
        assert_eq!(counts.len(), 20);
        assert!(counts.iter().all(|entry| entry.count > 0));
    }
    let counts: BTreeMap<_, _> = runtime
        .smart_folder_counts(&device, &mut catalog, &library_id, true)?
        .into_iter()
        .map(|entry| (entry.id, entry.count))
        .collect();
    for _ in 0..50 {
        let start = Instant::now();
        std::hint::black_box(runtime.smart_folder_counts(
            &device,
            &mut catalog,
            &library_id,
            true,
        )?);
        warm_counts.push(start.elapsed());
    }
    for id in &saved {
        let query = WorkspaceQuery {
            scope: WorkspaceScope::SmartFolder {
                library_id: library_id.clone(),
                id: id.clone(),
            },
            conditions: Default::default(),
            limit: 120,
            cursor: None,
            known_placeholders: vec![],
            stack_sets: false,
            ..Default::default()
        };
        let start = Instant::now();
        let page = runtime.browse(&device, &mut catalog, &query, true)?;
        new_opens.push(start.elapsed());
        assert_eq!(page.total, counts[id]);
        for _ in 0..5 {
            let start = Instant::now();
            std::hint::black_box(runtime.browse(&device, &mut catalog, &query, true)?);
            repeat_opens.push(start.elapsed());
        }
    }
    stats("cold 20-folder count", &mut cold_counts);
    stats("warm 20-folder count", &mut warm_counts);
    stats("first folder open", &mut new_opens);
    stats("repeat folder open", &mut repeat_opens);
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for images in [10_000, 100_000] {
        let temp = tempfile::Builder::new()
            .prefix("kinshoko-smart-folders-")
            .tempdir_in(std::env::temp_dir())?;
        println!("fixture: {}", temp.path().display());
        let result = run(temp.path(), images);
        temp.close()?;
        result?;
    }
    Ok(())
}
