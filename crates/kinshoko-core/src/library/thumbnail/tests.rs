use super::*;

#[test]
fn materialized_file_is_repaired_after_a_same_length_overwrite() {
    let temp = tempfile::tempdir().unwrap();
    let lib = crate::Library::create(&temp.path().join("library"), "test").unwrap();
    let sha = "af".repeat(32);
    let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    db.execute("INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
                VALUES('id',?1,1,'png','offline.png',1,1,1,'offline.png',0)", [&sha]).unwrap();
    let bytes = b"\x89PNG\r\n\x1a\n";
    pack(&lib.inner.root)
        .put(&format!("{sha}-128"), bytes, 0, None, &Default::default())
        .unwrap();
    let path = lib.thumbnail("id", 128).unwrap();
    std::fs::write(&path, [0; 8]).unwrap();
    assert_eq!(
        std::fs::read(lib.thumbnail("id", 128).unwrap()).unwrap(),
        bytes
    );
    db.execute("DELETE FROM image WHERE id='id'", []).unwrap();
    assert!(matches!(lib.thumbnail("id", 128), Err(Error::UnknownImage)));
}

#[test]
fn authorized_pack_hits_need_no_image_or_colour_row() {
    let dir = tempfile::tempdir().unwrap();
    let library = crate::Library::create(&dir.path().join("library"), "test").unwrap();
    let inner = &library.inner;
    let sha = "de4d".repeat(16);
    let bytes = b"\x89PNG\r\n\x1a\n";
    pack(&inner.root)
        .put(&format!("{sha}-128"), bytes, 0, None, &Default::default())
        .unwrap();
    assert_eq!(
        derivative::cached(inner, "absent", "128", 128, Some(&sha))
            .unwrap()
            .bytes,
        bytes
    );
    remove_for(&inner.root, &sha);
    assert!(matches!(
        derivative::cached(inner, "absent", "128", 128, Some(&sha)),
        Err(Error::UnknownImage)
    ));
}

#[test]
fn changing_the_downscale_changes_the_pipeline_version() {
    assert_ne!(
        thumbnail_pipeline(crate::fidelity::Downscale::LinearLight),
        thumbnail_pipeline(crate::fidelity::Downscale::EncodedValue)
    );
    let frontend = include_str!("../../../../../src/wall/thumbnailTier.ts");
    assert!(frontend.contains(&format!("const THUMBNAIL_PIPELINE = \"{PIPELINE}\"")));
}

#[test]
fn placeholders_keep_the_long_side_near_32_pixels() {
    assert_eq!(placeholder_width(4000, 3000), 32);
    assert_eq!(placeholder_width(1000, 4000), 8);
    assert_eq!(placeholder_width(1, 10_000), 1);
}

fn imported_png(
    dir: &Path,
    block_pack: bool,
) -> (
    crate::WorkspaceSession,
    std::sync::Arc<crate::Library>,
    crate::session::ImageAccess,
) {
    use crate::library::{ImportSource, SafeMode};
    use std::fs;

    let app = dir.join("app");
    let search = crate::search::CatalogSearch::new(
        app.clone(),
        Default::default(),
        crate::approx::BuiltinApproxTable::bundled(),
    );
    let session = crate::WorkspaceSession::new(app, SafeMode::from(true), search);
    let root = dir.join("library");
    let library = session
        .with_libraries(|device| device.create(&root, "test"))
        .unwrap();
    session.configure_library(&library);
    if block_pack {
        // Block even the import-time grid write, independently of filesystem privileges.
        let sdr = root
            .join(CACHE_DIR)
            .join(THUMBS_DIR)
            .join(PIPELINE)
            .join(SDR);
        fs::create_dir_all(&sdr).unwrap();
        fs::write(sdr.join("pack"), b"blocked").unwrap();
    }
    let path = dir.join("source.png");
    image::RgbImage::new(256, 128).save(&path).unwrap();
    let report = library.import(ImportSource { paths: vec![path] }).wait();
    let image = report.items[0].outcome.image_id().unwrap();
    let id = library.info().id;
    let access = session.authorize_image(&id, image).unwrap();
    (session, library, access)
}

#[test]
fn overwritten_source_cannot_publish_cold_derivatives() {
    let dir = tempfile::tempdir().unwrap();
    let (_session, library, access) = imported_png(dir.path(), false);
    pack(&library.inner.root)
        .remove_prefix(&access.sha256)
        .unwrap();
    let path = library.original_path(&access.image_id).unwrap();
    let original = std::fs::read(&path).unwrap();
    image::RgbImage::from_pixel(256, 128, image::Rgb([255, 0, 0]))
        .save(&path)
        .unwrap();

    let grid = access.thumbnail_bytes(128);
    let fit = access.display_bytes(Some(97));
    assert!(matches!(grid, Err(Error::SourceChanged)));
    assert!(matches!(fit, Err(Error::SourceChanged)));

    // Restoring the original must not find the replacement under its key.
    std::fs::write(path, &original).unwrap();
    for (bytes, width) in [
        (access.thumbnail_bytes(128).unwrap().1, tier(128)),
        (access.display_bytes(Some(97)).unwrap().1, 97),
    ] {
        assert_eq!(
            bytes,
            render::render_sdr(&original, width, DEFAULT_DOWNSCALE)
                .unwrap()
                .bytes
        );
    }
}

#[test]
fn cold_render_waits_for_input_budget_before_reading_the_original() {
    use std::sync::mpsc;
    use std::time::Duration;

    let dir = tempfile::tempdir().unwrap();
    let (_session, library, access) = imported_png(dir.path(), false);
    let path = library.original_path(&access.image_id).unwrap();
    let mut bytes = std::fs::read(&path).unwrap();
    let held = INPUT_BUDGET.acquire(u64::MAX, None).unwrap();
    let (tx, rx) = mpsc::channel();
    let worker = std::thread::spawn(move || {
        tx.send(access.display_bytes(Some(97))).unwrap();
    });
    let early = rx.recv_timeout(Duration::from_millis(200));
    // A read made before admission would still render the old bytes.
    bytes[32] ^= 1;
    std::fs::write(path, bytes).unwrap();
    drop(held);
    assert!(matches!(early, Err(mpsc::RecvTimeoutError::Timeout)));
    assert!(matches!(
        rx.recv_timeout(Duration::from_secs(5)).unwrap(),
        Err(Error::SourceChanged)
    ));
    worker.join().unwrap();
}

#[test]
fn original_display_rejects_a_same_length_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let (_session, library, access) = imported_png(dir.path(), false);
    let path = library.original_path(&access.image_id).unwrap();
    let mut bytes = std::fs::read(&path).unwrap();
    assert_eq!(access.display_bytes(None).unwrap().1, bytes);
    bytes[32] ^= 1;
    std::fs::write(path, bytes).unwrap();
    assert!(matches!(
        access.display_bytes(None),
        Err(Error::SourceChanged)
    ));
}

#[test]
fn unwritable_pack_serves_grid_and_fit_but_still_requires_source_and_clearance() {
    use crate::library::{ContentRating, ImageEdit};
    use crate::session::WorkspaceLensError;
    use std::fs;

    let dir = tempfile::tempdir().unwrap();
    let (session, library, access) = imported_png(dir.path(), true);
    let image = access.image_id.as_str();
    let id = library.info().id;
    for ((mime, bytes), width) in [
        (access.thumbnail_bytes(128).unwrap(), tier(128)),
        (access.display_bytes(Some(97)).unwrap(), 97),
    ] {
        assert_eq!(media_type(&bytes), mime);
        assert_eq!(image::load_from_memory(&bytes).unwrap().width(), width);
    }

    let original = library.original_path(image).unwrap();
    let moved = dir.path().join("offline.png");
    fs::rename(&original, &moved).unwrap();
    assert!(access.thumbnail_bytes(128).is_err());
    assert!(access.display_bytes(Some(97)).is_err());
    image::RgbImage::new(128, 128).save(&original).unwrap();
    assert!(matches!(
        access.thumbnail_bytes(128),
        Err(Error::SourceChanged)
    ));
    fs::remove_file(&original).unwrap();
    fs::rename(moved, original).unwrap();

    let result = session.read_image(&id, image, |access| {
        let rendered = access.thumbnail_bytes(128).unwrap();
        library.set_safe_mode(false);
        library
            .edit(
                &[image.to_owned()],
                &[ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                }],
            )
            .unwrap();
        Ok::<_, WorkspaceLensError>(rendered)
    });
    assert!(result.is_err());
    assert!(session.authorize_image(&id, image).is_err());
}

#[test]
fn late_placeholder_fill_cannot_recreate_a_deleted_entry() {
    let dir = tempfile::tempdir().unwrap();
    let library = crate::Library::create(&dir.path().join("library"), "test").unwrap();
    let mut db = rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
    // Simulate the writer receiving a rendered row after its last owner disappeared.
    let sha = "af".repeat(32);
    insert_placeholders(&mut db, &[(sha.clone(), "image/png", vec![1])]).unwrap();
    assert!(placeholders(&db, &[&sha]).unwrap().is_empty());
}

#[test]
fn corrupt_legacy_placeholder_is_regenerated_from_the_original() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    image::RgbImage::new(64, 64)
        .save(root.join("source.png"))
        .unwrap();
    let sha = format!(
        "{:x}",
        Sha256::digest(std::fs::read(root.join("source.png")).unwrap())
    );
    let shard = placeholder_dir(root, &sha);
    std::fs::create_dir_all(&shard).unwrap();
    std::fs::write(shard.join(format!("{sha}-p32.png")), b"\x89PNG").unwrap();
    let source = PlaceholderSource {
        sha,
        rel_path: "source.png".into(),
        width: 64,
        height: 64,
    };
    let ((_, _, bytes), _) = load_placeholder(root, &source).unwrap();
    assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 32);
}

#[test]
fn replaced_original_cannot_supply_clipboard_or_placeholder_pixels() {
    let dir = tempfile::tempdir().unwrap();
    let (_session, library, access) = imported_png(dir.path(), false);
    let path = library.original_path(&access.image_id).unwrap();
    image::RgbImage::from_pixel(256, 128, image::Rgb([255, 0, 0]))
        .save(&path)
        .unwrap();
    let source = PlaceholderSource {
        sha: access.sha256,
        rel_path: path
            .strip_prefix(&library.inner.root)
            .unwrap()
            .to_str()
            .unwrap()
            .into(),
        width: 256,
        height: 128,
    };
    let copied = library.clipboard_pixels(&access.image_id);
    let filled = load_placeholder(&library.inner.root, &source);
    assert!(matches!(copied, Err(Error::SourceChanged)));
    assert!(matches!(filled, Err(Error::SourceChanged)));
}
