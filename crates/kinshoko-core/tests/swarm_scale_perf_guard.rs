//! Fixed workloads, one isolated device. Time whole batches to tolerate CI scheduling jitter.
use std::io::Write;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::data_dirs::DataDirs;
use kinshoko_core::library::{
    BrowseScope, ColorTolerance, ContentRating, ImportOutcome, ImportSource, SafeMode,
    SmartFolderEdit, SmartFolderScope, TagTranslations,
};
use kinshoko_core::palette_cache::{PaletteCache, PaletteKey, PreparedPalette};
use kinshoko_core::search::{CatalogSearch, ConditionInput, SearchInput, TermInput};
use kinshoko_core::visual_search::{
    Cache, Features, Key, Rows, similar_ref::Spatial, source_match::Fingerprint,
};
use kinshoko_core::workspace::selection::SelectionSeed;
use kinshoko_core::workspace::{ColorFilter, PendingPage, WorkspaceQuery, WorkspaceScope};
use kinshoko_core::{Library, WorkspaceSession};
use sha2::{Digest, Sha256};

const PER_LIBRARY: usize = 1024;
const RED: [u8; 3] = [240, 20, 20];

fn measure(name: &str, seconds: u64, run: impl FnOnce()) {
    let start = Instant::now();
    run();
    let elapsed = start.elapsed();
    // Keep successful samples visible with the default libtest capture settings.
    writeln!(std::io::stderr().lock(), "{name}: {elapsed:?}").unwrap();
    assert!(
        elapsed < Duration::from_secs(seconds),
        "{name}: {elapsed:?}"
    );
}

// Only the duplicate-import workload needs files on disk. Populate the inventory in
// one transaction before the first workspace snapshot, with real PNG hashes and palettes.
fn seed(lib: &Library, offset: usize, palettes: &mut PaletteCache) {
    let mut db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    tx.execute_batch(
        "WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<127)
         INSERT INTO folder(id,name,ord,created_at) SELECT 'f'||i,'Folder '||i,i,1 FROM n;",
    )
    .unwrap();
    let mut originals = Vec::new();
    {
        let mut insert = tx
            .prepare(
                "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,
                                   original_name,imported_at,rating_manual)
                 VALUES (?1,?2,?3,'png',?4,8,8,1,?5,?6,'general')",
            )
            .unwrap();
        for i in 0..PER_LIBRARY {
            let n = offset + i;
            let mut pixels = image::RgbImage::from_pixel(
                8,
                8,
                image::Rgb(if i % 2 == 0 { RED } else { [20, 20, 240] }),
            );
            // Keep each PNG unique without adding a searchable accent to its palette.
            for (bit, pixel) in pixels.pixels_mut().enumerate() {
                pixel[1] += ((n as u64 >> bit) & 1) as u8;
            }
            let mut png = std::io::Cursor::new(Vec::new());
            pixels.write_to(&mut png, image::ImageFormat::Png).unwrap();
            let bytes = png.into_inner();
            let sha = format!("{:x}", Sha256::digest(&bytes));
            let key = PaletteKey::from_sha256(&sha).unwrap();
            let size = bytes.len() as i64;
            originals.push((key, bytes));
            let path = format!("originals/{}/{sha}.png", &sha[..2]);
            insert
                .execute(rusqlite::params![
                    format!("img-{n}"),
                    sha,
                    size,
                    path,
                    format!("{n}.png"),
                    n as i64 + 1
                ])
                .unwrap();
        }
    }
    tx.execute_batch(
        "INSERT INTO folder_member(folder_id,image_id,added_at)
         SELECT 'f'||(seq%128),id,1 FROM image;",
    )
    .unwrap();
    tx.commit().unwrap();
    // Bound CPU work during setup and keep the database writes on the test thread.
    let cards = std::thread::scope(|scope| {
        let workers: Vec<_> = originals
            .chunks(PER_LIBRARY.div_ceil(4))
            .map(|chunk| {
                scope.spawn(move || {
                    chunk
                        .iter()
                        .map(|(key, bytes)| PreparedPalette::extract(*key, bytes).unwrap())
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap())
            .collect::<Vec<_>>()
    });
    palettes.write(&cards, || false).unwrap();
}

fn add_smart_folder(session: &WorkspaceSession, lib: &Library) {
    let catalog = session.with_catalog(|c| c.synchronize(lib)).unwrap();
    lib.create_smart_folder(
        SmartFolderEdit {
            name: "General".into(),
            parent: None,
            containing_folder_id: None,
            scope: SmartFolderScope::Library,
            query: SearchInput {
                conditions: vec![ConditionInput {
                    any: vec![TermInput::Rating {
                        ratings: vec![ContentRating::General],
                    }],
                    negate: false,
                }],
                exact: true,
            },
        },
        catalog,
    )
    .unwrap();
}

fn paging(session: &WorkspaceSession, all: &WorkspaceQuery, lib: &Library) {
    let mut queries = [
        all.clone(),
        WorkspaceQuery {
            scope: WorkspaceScope::Library {
                library_id: lib.info().id,
                scope: BrowseScope::All,
            },
            ..all.clone()
        },
    ];
    let browse = |q: &WorkspaceQuery| {
        session
            .browse(false, q, PendingPage::fill_placeholders)
            .unwrap()
    };
    let builds = || {
        session
            .with_workspace_resources(|w, _, _| Ok(w.browse_builds()))
            .unwrap()
    };
    for q in &mut queries {
        q.cursor = Some(browse(q).next_cursor.unwrap());
    }
    let warm = builds();
    measure("alternating pages x16", 5, || {
        let mut seen = [
            std::collections::HashSet::new(),
            std::collections::HashSet::new(),
        ];
        for _ in 0..8 {
            for (i, q) in queries.iter_mut().enumerate() {
                let page = browse(q);
                assert_eq!(page.total as usize, (2 - i) * PER_LIBRARY);
                assert_eq!(page.cards.len(), 64);
                for card in page.cards {
                    assert!(seen[i].insert(card.id));
                }
                q.cursor = Some(page.next_cursor.unwrap());
            }
        }
    });
    assert_eq!(builds(), warm, "paging rebuilt a warmed result");
}

fn visual_reads(dir: &Path) {
    let mut cache = Cache::open(dir).unwrap();
    let gray = image::GrayImage::from_fn(128, 128, |x, y| image::Luma([(x ^ y) as u8]));
    let features = Arc::new(Features {
        source: Fingerprint::extract(&gray),
        similar: Spatial::extract(&gray).unwrap(),
    });
    let keys: Vec<_> = (0..PER_LIBRARY)
        .map(|i| Key {
            image_id: format!("img-{i}"),
            sha: Sha256::digest(i.to_le_bytes()).into(),
        })
        .collect();
    let rows: Rows = keys
        .iter()
        .cloned()
        .map(|k| (k, features.clone()))
        .collect();
    cache.upsert(&rows).unwrap();
    assert_eq!(cache.read(&keys).unwrap().len(), keys.len());
    measure("visual hot reads x3", 6, || {
        for _ in 0..3 {
            assert_eq!(cache.read(&keys).unwrap().len(), keys.len());
        }
    });
}

fn duplicate_imports(dir: &Path, libraries: &[Arc<Library>]) {
    let paths: Vec<_> = (0u8..32)
        .map(|i| {
            let path = dir.join(format!("duplicate-{i}.png"));
            image::RgbImage::from_pixel(8, 8, image::Rgb([i, 100, 50]))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    let import = |lib: &Library| {
        lib.import(ImportSource {
            paths: paths.clone(),
        })
        .wait()
    };
    for lib in libraries {
        let report = import(lib);
        assert_eq!(report.items.len(), paths.len());
        for item in report.items {
            assert!(matches!(item.outcome, ImportOutcome::Imported { .. }));
        }
    }
    measure("parallel duplicate imports 2x32", 8, || {
        std::thread::scope(|scope| {
            for lib in libraries {
                let import = &import;
                let expected = paths.len();
                scope.spawn(move || {
                    let report = import(lib);
                    assert_eq!(report.items.len(), expected);
                    for item in report.items {
                        assert!(matches!(item.outcome, ImportOutcome::Merged { .. }));
                    }
                });
            }
        });
    });
}

fn selection(session: &WorkspaceSession, all: &WorkspaceQuery, libraries: &[Arc<Library>]) {
    let ids: Vec<_> = (0..2 * PER_LIBRARY).map(|i| format!("img-{i}")).collect();
    let grant = session.grant();
    measure("cross-library selection and overviews x3", 6, || {
        for _ in 0..3 {
            let summary = session
                .freeze_selection_from(grant, all, SelectionSeed::All)
                .unwrap();
            assert_eq!(summary.count, ids.len());
            assert_eq!(summary.libraries.len(), 2);
            for (lib, chunk) in libraries.iter().zip(ids.chunks(PER_LIBRARY)) {
                let id = lib.info().id;
                assert!(
                    summary
                        .libraries
                        .iter()
                        .any(|entry| { entry.library_id == id && entry.count == PER_LIBRARY })
                );
                let overview = session
                    .with_workspace_resources(|w, d, c| {
                        w.selection_overview(d, c, session.safe_mode(), &id, chunk, "en")
                    })
                    .unwrap();
                assert_eq!(overview.folders.len(), 128);
                assert_eq!(overview.ratings.len(), 1);
                assert_eq!(overview.ratings[0].count as usize, PER_LIBRARY);
            }
            session.release_selection(grant, summary.handle).unwrap();
        }
    });
}

#[test]
fn scale_perf_guard() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let app = dirs.device().to_owned();
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::default(),
    );
    let session = WorkspaceSession::new(app, SafeMode::new(false, Default::default()), search);
    let mut palettes = PaletteCache::open(&dirs).unwrap();
    let libraries = [(0, "alpha"), (PER_LIBRARY, "beta")].map(|(offset, name)| {
        let lib = session
            .with_libraries(|d| d.create(&dir.path().join(name), name))
            .unwrap();
        session.configure_library(&lib);
        seed(&lib, offset, &mut palettes);
        add_smart_folder(&session, &lib);
        lib
    });
    drop(palettes);

    let status = || {
        session
            .with_workspace_resources(|w, d, c| w.status(d, c, false))
            .unwrap()
    };
    let warm = status();
    assert_eq!(warm.libraries.len(), 2);
    measure("hot snapshot x50", 4, || {
        for _ in 0..50 {
            assert_eq!(status().revision, warm.revision);
        }
    });

    let all = WorkspaceQuery {
        scope: WorkspaceScope::All,
        limit: 64,
        stack_sets: false,
        ..Default::default()
    };
    paging(&session, &all, &libraries[0]);
    let counts = || {
        for lib in &libraries {
            let result = session.smart_folder_counts(&lib.info().id, false).unwrap();
            assert_eq!(result.len(), 1);
            assert_eq!(result[0].count as usize, PER_LIBRARY);
        }
    };
    counts();
    measure("smart folder counts 2x10", 5, || {
        for _ in 0..10 {
            counts();
        }
    });

    let red = ColorFilter {
        all: vec![RED],
        any: vec![],
        tolerance: ColorTolerance::Medium,
    };
    let colors = || {
        let result = session
            .count_colors(false, &all, std::slice::from_ref(&red))
            .unwrap();
        assert_eq!(result.palettes.ready as usize, 2 * PER_LIBRARY);
        assert_eq!(result.counts, vec![PER_LIBRARY as u32]);
    };
    colors();
    measure("color search x8", 5, || {
        for _ in 0..8 {
            colors();
        }
    });
    selection(&session, &all, &libraries);
    visual_reads(dir.path());
    duplicate_imports(dir.path(), &libraries);
}
