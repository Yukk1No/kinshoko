//! Library-level scenarios: opening databases, catalog synchronization, the provider snapshot,
//! vocabulary, thumbnails and batch import.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;

use kinshoko_core::Library;
use kinshoko_core::library::{ImportOutcome, ImportSource};
use kinshoko_core::search::Search;
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{ImageGate, Workspace};

use crate::stats::{Op, Sample, ms};
use crate::{Ctx, Res};

const IMPORT_BATCH: usize = 32;
const THUMBNAIL_PX: u32 = 192;
const THUMBNAIL_IMAGES: usize = 32;

fn make_pngs(dir: &Path, round: usize) -> Res<PathBuf> {
    let folder = dir.join(format!("import-{round}"));
    std::fs::create_dir_all(&folder)?;
    for i in 0..IMPORT_BATCH {
        let (a, b) = (i as u8, round as u8);
        image::RgbImage::from_fn(96, 96, |x, y| {
            image::Rgb([
                (x as u8).wrapping_add(a),
                (y as u8).wrapping_add(b.wrapping_mul(16)),
                a.wrapping_mul(7).wrapping_add(b),
            ])
        })
        .save(folder.join(format!("batch-{round}-{i}.png")))?;
    }
    Ok(folder)
}

/// Creating a library (full migration chain) and opening the large one read-only.
pub(crate) fn database(ctx: &Ctx) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let root = ctx.root;
    let library_a = &ctx.libraries[0];
    let mut ops = Vec::new();
    // Create a library: new SQLite file plus the whole migration chain.
    let mut op = Op::new(
        "db_open_and_migrate",
        "Library::create in an empty folder: new database and every migration",
    );
    for round in 0..=rounds {
        let target = root.join(format!("migrate-{round}"));
        let t = Instant::now();
        let created = Library::create(&target, "bench")?;
        let total_ms = ms(t);
        drop(created);
        op.record(Sample {
            total_ms,
            count: 1,
            ..Sample::default()
        });
    }
    ops.push(op);

    let mut op = Op::new(
        "db_open_read_only_large",
        "Library::open_read_only on library a (the path workspace readers take) plus its first query",
    );
    for _ in 0..=rounds {
        let t = Instant::now();
        let reader = Library::open_read_only(&library_a.info().root, &library_a.info().id)?;
        let open_ms = ms(t);
        let t = Instant::now();
        let revision = reader.vocabulary_revision()?;
        let read_ms = ms(t);
        op.record(Sample {
            total_ms: open_ms + read_ms,
            phases: vec![("open", open_ms), ("firstQuery", read_ms)],
            count: u64::try_from(revision).unwrap_or(0),
            ..Sample::default()
        });
    }
    ops.push(op);
    Ok(ops)
}

/// Tag catalog synchronization on an empty catalog, then the same calls again.
pub(crate) fn catalog_sync(ctx: &Ctx) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let root = ctx.root;
    let libraries = ctx.libraries;
    let mut ops = Vec::new();
    // Tag catalog: a fresh catalog database each round, then the same call again.
    let mut cold = Op::new(
        "tag_catalog_sync_cold",
        "TagCatalog::search_vocabulary for both libraries on an empty catalog; includes one Library::vocabulary read per library",
    );
    let mut noop = Op::new(
        "tag_catalog_sync_noop",
        "the same calls again on the synchronized catalog; includes one Library::vocabulary read per library",
    );
    for round in 0..=rounds {
        let mut fresh = TagCatalog::open(&root.join(format!("catalog-{round}")))?;
        for op in [&mut cold, &mut noop] {
            let started = Instant::now();
            let mut phases = Vec::new();
            let mut tags = 0;
            for (library, phase) in libraries.iter().zip(["libraryA", "libraryB"]) {
                let t = Instant::now();
                let vocabulary = fresh.search_vocabulary(library)?;
                phases.push((phase, ms(t)));
                tags += vocabulary.tags.len();
            }
            op.record(Sample {
                total_ms: ms(started),
                phases,
                count: tags as u64,
                ..Sample::default()
            });
        }
    }
    ops.push(cold);
    ops.push(noop);
    Ok(ops)
}

/// The first snapshot of a new workspace.
pub(crate) fn provider_snapshot(ctx: &Ctx, catalog: &mut TagCatalog) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let mut ops = Vec::new();
    let mut op = Op::new(
        "provider_snapshot",
        "first Workspace::status on a new workspace: both provider inventories, vocabularies and safety indexes (Library::provider_snapshot is crate-private)",
    );
    for _ in 0..=rounds {
        let gate = Arc::new(ImageGate::default());
        let mut workspace = Workspace::open_with_gate(ctx.app, gate)?;
        let t = Instant::now();
        let status = workspace.status(ctx.device, catalog, false)?;
        let total_ms = ms(t);
        op.record(Sample {
            total_ms,
            bytes: serde_json::to_vec(&status)?.len(),
            count: status.libraries.len() as u64,
            ..Sample::default()
        });
    }
    ops.push(op);
    Ok(ops)
}

/// Reading library a's vocabulary and building a search index over it.
pub(crate) fn vocabulary(ctx: &Ctx) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let library_a = &ctx.libraries[0];
    let mut ops = Vec::new();
    let mut op = Op::new(
        "build_vocabulary",
        "Library::vocabulary on library a, then Search::new over it with the bundled approximation table",
    );
    for _ in 0..=rounds {
        let started = Instant::now();
        let t = Instant::now();
        let vocabulary = library_a.vocabulary()?;
        let vocabulary_ms = ms(t);
        let t = Instant::now();
        let search = Search::new(&vocabulary, ctx.builtin);
        let search_ms = ms(t);
        std::hint::black_box(&search);
        op.record(Sample {
            total_ms: ms(started),
            phases: vec![
                ("libraryVocabulary", vocabulary_ms),
                ("searchIndex", search_ms),
            ],
            bytes: serde_json::to_vec(&vocabulary)?.len(),
            count: vocabulary.tags.len() as u64,
        });
    }
    ops.push(op);
    Ok(ops)
}

/// Cold thumbnail generation, then cached lookups.
pub(crate) fn thumbnails(ctx: &Ctx) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let library_a = &ctx.libraries[0];
    let mut ops = Vec::new();
    // Thumbnails of general-rated synthetic rows in library a (all share sample.png).
    let ids: Vec<String> = (1i64..)
        .filter(|seq| (1..=6).contains(&(seq % 10)))
        .take(THUMBNAIL_IMAGES)
        .map(|seq| format!("{seq:032x}"))
        .collect();
    let mut generate = Op::new(
        "thumbnail_generate_cold",
        "Library::thumbnail at 192 px with an empty cache, one sample per image",
    );
    for id in &ids {
        let t = Instant::now();
        let path = library_a.thumbnail(id, THUMBNAIL_PX)?;
        let total_ms = ms(t);
        generate.record(Sample {
            total_ms,
            bytes: usize::try_from(std::fs::metadata(path)?.len())?,
            count: 1,
            ..Sample::default()
        });
    }
    ops.push(generate);
    let mut lookup = Op::new(
        "thumbnail_lookup",
        "Library::thumbnail at 192 px with the cache filled, one sample per lookup",
    );
    for _ in 0..=rounds {
        for id in &ids {
            let t = Instant::now();
            let path = library_a.thumbnail(id, THUMBNAIL_PX)?;
            let total_ms = ms(t);
            lookup.record(Sample {
                total_ms,
                bytes: usize::try_from(std::fs::metadata(path)?.len())?,
                count: 1,
                ..Sample::default()
            });
        }
    }
    ops.push(lookup);
    Ok(ops)
}

/// Importing a folder of new images into library a. Run it last: it changes revisions.
pub(crate) fn batch_import(ctx: &Ctx) -> Res<Vec<Op>> {
    let rounds = ctx.rounds;
    let root = ctx.root;
    let library_a = &ctx.libraries[0];
    let mut ops = Vec::new();
    // Last: imports change library a's revisions.
    let mut op = Op::new(
        "batch_import_commit",
        "import a folder of 32 new 96x96 PNGs into library a; phases from ImportTask::wait_with_stages",
    );
    for round in 0..=rounds {
        let folder = make_pngs(root, round)?;
        let t = Instant::now();
        let (report, stages) = library_a
            .import(ImportSource {
                paths: vec![folder],
            })
            .wait_with_stages();
        let total_ms = ms(t);
        let imported = report
            .items
            .iter()
            .filter(|item| matches!(item.outcome, ImportOutcome::Imported { .. }))
            .count();
        let stage = |d: std::time::Duration| d.as_secs_f64() * 1000.0;
        op.record(Sample {
            total_ms,
            phases: vec![
                ("taskTotal", stage(stages.total)),
                ("scan", stage(stages.scan)),
                ("commit", stage(stages.commit)),
                ("placeholder", stage(stages.placeholder)),
                ("finish", stage(stages.finish)),
                ("readWorkersSum", stage(stages.read)),
                ("decodeWorkersSum", stage(stages.decode)),
                ("hashWorkersSum", stage(stages.hash)),
                ("stageWorkersSum", stage(stages.stage)),
            ],
            bytes: 0,
            count: imported as u64,
        });
    }
    ops.push(op);
    Ok(ops)
}
