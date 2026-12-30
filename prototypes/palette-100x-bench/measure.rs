use kinshoko_core::{meter, workspace::WorkspaceQuery};
use std::time::Instant;

fn inputs() -> PathBuf {
    std::env::var_os("INPUTS").unwrap().into()
}

#[test]
fn quality() {
    kinshoko_core::library::compare(&inputs());
}

fn run(label: &str, paths: Vec<PathBuf>) {
    let f = Fixture::new(false);
    let lib = f.library("bench");
    let started = Instant::now();
    let report = import_all(&lib, &paths);
    println!(
        "IMPORT {label} {:.4}",
        started.elapsed().as_secs_f64() * 1000.
    );
    let sources: Vec<_> = paths
        .iter()
        .zip(&report.items)
        .map(|(path, item)| WorkspaceSourceTarget {
            library_id: lib.info().id,
            image_id: item.outcome.image_id().expect("import").to_owned(),
            content_id: sha(&std::fs::read(path).unwrap()),
        })
        .collect();
    assert_eq!(sources.len(), paths.len());
    let n = sources.len();
    let query = WorkspaceQuery::default();
    let now = Instant::now();
    let job = f
        .session
        .start_palette_fill(false, &query)
        .unwrap()
        .unwrap();
    let setup = now.elapsed().as_secs_f64() * 1000.;
    meter::reset();
    let now = Instant::now();
    f.session.run_palette_fill(job, || {});
    let took = now.elapsed().as_secs_f64() * 1000.;
    println!(
        "TASK {label} setup={setup:.4} ms={took:.4} {}",
        meter::reset()
    );
    assert_eq!(
        f.session.palette_fill_status(false).unwrap().filled as usize,
        n
    );
    let now = Instant::now();
    let expected = f.read(&sources);
    println!(
        "READ {label} ms={:.4} {}",
        now.elapsed().as_secs_f64() * 1000.,
        meter::reset()
    );
    assert_eq!(expected.ready, n);
    let now = Instant::now();
    assert!(
        f.session
            .start_palette_fill(false, &query)
            .unwrap()
            .is_none()
    );
    println!(
        "KNOWN {label} ms={:.4}",
        now.elapsed().as_secs_f64() * 1000.
    );
    for _ in 0..3 {
        let app = f.session.device_dir().to_path_buf();
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let cold =
            WorkspaceSession::new(app, SafeMode::new(false, SafeModeScope::Explicit), search);
        let now = Instant::now();
        let found = cold.read_palettes(false, &sources).unwrap();
        println!(
            "REOPEN {label} ms={:.4}",
            now.elapsed().as_secs_f64() * 1000.
        );
        assert_eq!(found, expected);
    }
    meter::reset();
    let mut identical = 0;
    let now = Instant::now();
    for (source, (_, ready)) in sources.iter().zip(&expected.entries) {
        let bytes = f
            .session
            .read_image(&source.library_id, &source.image_id, |a| {
                Ok::<_, WorkspaceLensError>(a.thumbnail_bytes(384).unwrap().1)
            })
            .unwrap();
        let card = extract_palette(&bytes).unwrap();
        identical += usize::from(*ready == PaletteReadiness::Ready(card));
    }
    println!(
        "PACK {label} identical={identical} ms={:.4} {}",
        now.elapsed().as_secs_f64() * 1000.,
        meter::reset()
    );
    let repeats = if n == 1 {
        5
    } else if n == 1000 {
        1
    } else {
        3
    };
    let mut modes = vec![(1, 16, 0), (1, 16, 1), (2, 16, 1), (4, 16, 1), (4, 64, 1)];
    if n == 1 {
        modes.truncate(2);
    }
    if n == 1000 {
        modes = vec![
            (4, 16, 1),
            (4, 16, 0),
            (3, 16, 1),
            (4, 64, 1),
            (2, 16, 1),
            (1, 16, 1),
            (1, 16, 0),
        ];
    }
    for lap in 0..repeats {
        for &(workers, batch, fast) in &modes {
            assert_eq!(f.cache_db().execute("DELETE FROM palette", []).unwrap(), n);
            meter::WORKERS.store(workers, Ordering::Relaxed);
            meter::BATCH.store(batch, Ordering::Relaxed);
            meter::FAST.store(fast, Ordering::Relaxed);
            meter::reset();
            let now = Instant::now();
            let result = f.fill(&sources);
            let took = now.elapsed().as_secs_f64() * 1000.;
            println!(
                "FILL {label} lap={lap} w={workers} batch={batch} fast={fast} ms={took:.4} {}",
                meter::reset()
            );
            assert_eq!(result.filled, n);
            assert_eq!(f.read(&sources), expected);
        }
        modes.reverse();
    }
    meter::WORKERS.store(1, Ordering::Relaxed);
    meter::BATCH.store(16, Ordering::Relaxed);
    meter::FAST.store(0, Ordering::Relaxed);
}

#[test]
fn wall_pipeline() {
    for n in [1, 100, 1000] {
        let paths = (0..n)
            .map(|i| {
                let ext = if i % 5 == 0 { "png" } else { "jpg" };
                inputs().join(format!("wall{i}.{ext}"))
            })
            .collect();
        run(&format!("wall{n}"), paths);
    }
}

#[test]
fn large() {
    for ext in ["jpg", "png"] {
        run(ext, vec![inputs().join(format!("large0.{ext}"))]);
    }
}

// Exercise the repository's public behavioural guards in the same executable.
mod palette_fill;
mod palette_query;
mod palette_task;
