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

#[test]
fn unwritable_pack_serves_grid_and_fit_but_still_requires_source_and_clearance() {
    use crate::library::{ContentRating, ImageEdit, ImportSource, SafeMode};
    use crate::session::WorkspaceLensError;
    use std::fs;

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let search = crate::search::CatalogSearch::new(
        app.clone(),
        Default::default(),
        crate::approx::BuiltinApproxTable::bundled(),
    );
    let session = crate::WorkspaceSession::new(app, SafeMode::from(true), search);
    let root = dir.path().join("library");
    let library = session
        .with_libraries(|device| device.create(&root, "test"))
        .unwrap();
    session.configure_library(&library);
    // Block even the import-time grid write, independently of filesystem privileges.
    let sdr = root
        .join(CACHE_DIR)
        .join(THUMBS_DIR)
        .join(PIPELINE)
        .join(SDR);
    fs::create_dir_all(&sdr).unwrap();
    fs::write(sdr.join("pack"), b"blocked").unwrap();
    let path = dir.path().join("source.png");
    image::RgbImage::new(256, 128).save(&path).unwrap();
    let report = library.import(ImportSource { paths: vec![path] }).wait();
    let image = report.items[0].outcome.image_id().unwrap();
    let id = library.info().id;
    let access = session.authorize_image(&id, image).unwrap();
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
