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
