use std::sync::atomic::AtomicBool;

use image::{Rgb, RgbImage, codecs::jpeg::JpegEncoder, imageops};
use kinshoko_core::{
    Library, WorkspaceSession,
    approx::BuiltinApproxTable,
    library::{ContentRating, ImageEdit, ImportSource, SafeMode, SafeModeScope, TagTranslations},
    search::CatalogSearch,
    visual_search::session::{QueryError, Seed},
};

fn scene(seed: u64) -> RgbImage {
    let mut state = seed;
    let mut next = |n| {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        (state >> 32) as u32 % n
    };
    let mut img = RgbImage::from_pixel(480, 384, Rgb([240, 220, 175]));
    for _ in 0..150 {
        let (x, y, w, h) = (next(480), next(384), next(70) + 8, next(56) + 8);
        let color = Rgb([next(255) as u8, next(255) as u8, next(180) as u8]);
        for i in x..(x + w).min(480) {
            for j in y..(y + h).min(384) {
                let edge = i == x || j == y || i + 1 == x + w || j + 1 == y + h;
                img.put_pixel(i, j, if edge { Rgb([0; 3]) } else { color });
            }
        }
    }
    img
}

fn screenshot(img: &RgbImage) -> Vec<u8> {
    let crop = imageops::crop_imm(img, 48, 48, 384, 288).to_image();
    let resized = imageops::resize(&crop, 360, 270, imageops::FilterType::Triangle);
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, 45)
        .encode_image(&resized)
        .unwrap();
    bytes
}

fn workspace(dir: &tempfile::TempDir) -> WorkspaceSession {
    let app = dir.path().join("app");
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    WorkspaceSession::new(app, SafeMode::new(false, SafeModeScope::Explicit), search)
}

fn import_images(
    dir: &tempfile::TempDir,
    lib: &Library,
    images: impl Iterator<Item = RgbImage>,
) -> Vec<String> {
    let paths = images
        .enumerate()
        .map(|(i, image)| {
            let path = dir.path().join(format!("{i}.png"));
            image.save(&path).unwrap();
            path
        })
        .collect();
    lib.import(ImportSource { paths })
        .wait()
        .items
        .into_iter()
        .map(|item| item.outcome.image_id().unwrap().to_owned())
        .collect()
}

#[test]
fn unreadable_candidates_leave_other_matches_in_the_same_library() {
    let dir = tempfile::tempdir().unwrap();
    let session = workspace(&dir);
    let lib = session
        .with_libraries(|d| d.create(&dir.path().join("lib"), "lib"))
        .unwrap();
    session.configure_library(&lib);
    let original = scene(42);
    let ids = import_images(
        &dir,
        &lib,
        [scene(1), original.clone(), scene(2)].into_iter(),
    );
    std::fs::remove_file(lib.original_path(&ids[0]).unwrap()).unwrap();
    std::fs::write(lib.original_path(&ids[2]).unwrap(), b"changed").unwrap();
    let cancel = AtomicBool::new(false);
    let shot = screenshot(&original);
    let report = session.find_source(&shot, None, &cancel).unwrap();
    assert!(report.failures.is_empty());
    assert_eq!(report.hits.len(), 1);
    assert_eq!(report.hits[0].image_id, ids[1]);
    let similar = session
        .find_similar(Seed::Bytes(&shot), None, &cancel)
        .unwrap();
    assert!(similar.failures.is_empty());
    assert_eq!(similar.hits.len(), 1);
    assert_eq!(similar.hits[0].image_id, ids[1]);
}

#[test]
fn one_cache_open_per_library_on_cold_and_warm_multi_batch_queries() {
    let dir = tempfile::tempdir().unwrap();
    let session = workspace(&dir);
    let lib = session
        .with_libraries(|d| d.create(&dir.path().join("lib"), "lib"))
        .unwrap();
    session.configure_library(&lib);
    let images =
        (0..257u16).map(|i| RgbImage::from_pixel(16, 16, Rgb([i as u8, (i >> 8) as u8, 99])));
    assert_eq!(import_images(&dir, &lib, images).len(), 257);
    let shot = screenshot(&scene(42));
    for _ in 0..2 {
        super::CACHE_OPENS.set(0);
        let report = session
            .find_source(&shot, None, &AtomicBool::new(false))
            .unwrap();
        assert!(report.failures.is_empty());
        assert_eq!(super::CACHE_OPENS.get(), 1);
        let db = session
            .device_dir()
            .join("visual-search")
            .join(lib.info().id)
            .join("visual-search.sqlite");
        let db = rusqlite::Connection::open(db).unwrap();
        let count: i64 = db
            .query_row("SELECT count(*) FROM features", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 257);
    }
}

#[test]
fn visual_search_across_real_libraries() {
    let dir = tempfile::tempdir().unwrap();
    let session = workspace(&dir);
    let create = |name: &str| {
        let lib = session
            .with_libraries(|d| d.create(&dir.path().join(name), name))
            .unwrap();
        session.configure_library(&lib);
        lib
    };
    let import = |lib: &Library, name: &str, image: &RgbImage| {
        let path = dir.path().join(name);
        image.save(&path).unwrap();
        lib.import(ImportSource { paths: vec![path] })
            .wait()
            .items[0]
            .outcome
            .image_id()
            .unwrap()
            .to_owned()
    };
    let cancel = AtomicBool::new(false);
    let original = scene(42);
    let shot = screenshot(&original);
    let source = |scope: Option<&[&str]>| session.find_source(&shot, scope, &cancel).unwrap();
    let a = create("a");
    assert!(source(None).hits.is_empty());
    let other = import(&a, "other.png", &scene(77));
    let b = create("b");
    let target = import(&b, "target.png", &original);
    let (a_info, b_info) = (a.info(), b.info());
    let (aid, bid) = (a_info.id.as_str(), b_info.id.as_str());
    let cache = session
        .device_dir()
        .join("visual-search")
        .join(bid)
        .join("visual-search.sqlite");
    // Hold publication until the worker has taken its grant and opened the cache.
    // Changing the generation twice also catches an implementation checking only "on".
    std::thread::scope(|threads| {
        let permit = session.visibility();
        let worker = threads.spawn(|| session.find_source(&shot, Some(&[bid]), &cancel));
        let start = std::time::Instant::now();
        while !cache.exists() && !worker.is_finished() && start.elapsed().as_secs() < 15 {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        permit.replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
        permit.replace_safe_mode(SafeMode::new(false, SafeModeScope::Explicit));
        drop(permit);
        assert!(matches!(worker.join().unwrap(), Err(QueryError::Stale)));
    });
    let found = source(None);
    assert!(found.failures.is_empty());
    assert_eq!(found.hits[0].library_id, bid);
    assert_eq!(found.hits[0].image_id, target);
    let rotated = image::load_from_memory(&shot).unwrap().rotate90();
    let mut png = std::io::Cursor::new(Vec::new());
    rotated.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let rotated = session.find_source(png.get_ref(), None, &cancel).unwrap();
    assert_eq!(rotated.hits[0].image_id, target);
    assert!(source(Some(&[aid])).hits.is_empty());

    b.edit(
        std::slice::from_ref(&target),
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let set_mode = |on| {
        session
            .visibility()
            .replace_safe_mode(SafeMode::new(on, SafeModeScope::Explicit));
    };
    set_mode(true);
    assert!(source(None).hits.is_empty());
    set_mode(false);
    assert_eq!(source(None).hits[0].image_id, target);

    let variant = imageops::brighten(&original, 4);
    let seed = import(&a, "seed.png", &variant);
    import(&b, "copy.png", &variant);
    import(&b, "duplicate.png", &scene(77));
    let similar = || {
        session
            .find_similar(Seed::Image(aid, &seed), None, &cancel)
            .unwrap()
            .hits
    };
    let hits = similar();
    assert_eq!(hits, similar());
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].image_id, target);
    assert!(hits[0].score > hits[1].score);
    assert!(hits.iter().all(|h| h.image_id != seed));
    let bytes = std::fs::read(dir.path().join("seed.png")).unwrap();
    let external = || {
        session
            .find_similar(Seed::Bytes(&bytes), None, &cancel)
            .unwrap()
            .hits
    };
    assert_eq!(external(), hits);

    set_mode(true);
    assert!(source(None).hits.iter().all(|h| h.image_id != target));
    assert_eq!(similar(), hits[1..]);
    assert_eq!(external(), hits[1..]);
    assert!(
        session
            .find_similar(Seed::Image(bid, &target), None, &cancel)
            .unwrap()
            .hits
            .is_empty()
    );
    set_mode(false);
    assert_eq!(similar(), hits);
    assert!(source(None).hits.iter().any(|h| h.image_id == target));

    assert!(cache.is_file());
    std::fs::write(&cache, b"damaged").unwrap();
    assert_eq!(similar(), hits);
    assert!(std::fs::metadata(&cache).unwrap().len() > 7);
    std::fs::remove_file(&cache).unwrap();
    std::fs::create_dir(&cache).unwrap();
    let partial = session
        .find_similar(Seed::Bytes(&bytes), None, &cancel)
        .unwrap();
    assert_eq!(partial.failures.len(), 1);
    assert_eq!(partial.hits.len(), 1);
    assert_eq!(partial.hits[0].image_id, other);
    let stopped = AtomicBool::new(true);
    assert!(matches!(
        session.find_source(&shot, None, &stopped),
        Err(QueryError::Cancelled)
    ));
    assert!(matches!(
        session.find_similar(Seed::Bytes(&bytes), None, &stopped),
        Err(QueryError::Cancelled)
    ));
}
