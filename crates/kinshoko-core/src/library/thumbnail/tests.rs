use super::*;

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
        cached(inner, "absent", "128", 128, Some(&sha))
            .unwrap()
            .bytes,
        bytes
    );
    remove_for(&inner.root, &sha);
    assert!(matches!(
        cached(inner, "absent", "128", 128, Some(&sha)),
        Err(Error::UnknownImage)
    ));
}

#[test]
fn changing_the_downscale_changes_the_pipeline_version() {
    assert_ne!(
        pipeline(Downscale::LinearLight),
        pipeline(Downscale::EncodedValue)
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
