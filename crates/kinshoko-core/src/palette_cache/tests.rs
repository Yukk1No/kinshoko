use super::*;
use crate::data_dirs::DataDirs;
use sha2::{Digest, Sha256};

fn key(bytes: &[u8]) -> PaletteKey {
    PaletteKey::from_sha256(&format!("{:x}", Sha256::digest(bytes))).unwrap()
}

#[test]
fn cold_cache_has_no_palette() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    assert_eq!(
        cache.read(&[key(b"original")], || false).unwrap(),
        [PaletteState::Pending]
    );
}

fn png(rgba: [u8; 4]) -> Vec<u8> {
    use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(&rgba, 1, 1, ExtendedColorType::Rgba8)
        .unwrap();
    out
}

#[test]
fn same_name_replacement_misses_but_identical_originals_share_a_card_after_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let red = png([255, 0, 0, 255]);
    let clear = png([0; 4]);
    let original = dir.path().join("page.png");
    std::fs::write(&original, &red).unwrap();
    let first = std::fs::read(&original).unwrap();
    let cards = [
        PreparedPalette::extract(key(&first), &first).unwrap(),
        PreparedPalette::extract(key(&clear), &clear).unwrap(),
    ];
    PaletteCache::open(&dirs)
        .unwrap()
        .write(&cards, || false)
        .unwrap();
    std::fs::write(&original, png([0, 0, 255, 255])).unwrap();
    let replacement = std::fs::read(&original).unwrap();
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let rows = cache
        .read(
            &[key(&clear), key(&replacement), key(&red), key(&first)],
            || false,
        )
        .unwrap();
    assert!(matches!(rows[0], PaletteState::Ready(p) if p.is_colourless()));
    assert_eq!(rows[1], PaletteState::Pending);
    assert_eq!(
        rows[2],
        PaletteState::Ready(crate::library::extract_palette(&red).unwrap())
    );
    assert_eq!(rows[3], rows[2]);
}

#[test]
fn cannot_prepare_different_bytes_under_an_authorized_key() {
    let red = png([255, 0, 0, 255]);
    let blue = png([0, 0, 255, 255]);
    assert!(PreparedPalette::extract(key(&red), &blue).is_err());
}

#[test]
fn swapped_valid_cards_are_invalid_and_can_be_rebuilt() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let red = png([255, 0, 0, 255]);
    let blue = png([0, 0, 255, 255]);
    let keys = [key(&red), key(&blue)];
    let cards = [
        PreparedPalette::extract(keys[0], &red).unwrap(),
        PreparedPalette::extract(keys[1], &blue).unwrap(),
    ];
    let mut cache = PaletteCache::open(&dirs).unwrap();
    cache.write(&cards, || false).unwrap();
    let db = Connection::open(dirs.device().join(FILE)).unwrap();
    for (bytes, other) in [(&red, &blue), (&blue, &red)] {
        let swapped = extract_palette(other).unwrap().encode();
        assert_eq!(swapped.len(), 48);
        assert!(ImagePalette::decode(&swapped).is_ok());
        db.execute(
            "UPDATE palette SET card=?1 WHERE sha=?2",
            (&swapped, &key(bytes).0),
        )
        .unwrap();
    }
    assert_eq!(
        cache.read(&keys, || false).unwrap(),
        [PaletteState::Invalid, PaletteState::Invalid]
    );
    cache.write(&cards, || false).unwrap();
    assert_eq!(
        cache.read(&keys, || false).unwrap(),
        [
            PaletteState::Ready(extract_palette(&red).unwrap()),
            PaletteState::Ready(extract_palette(&blue).unwrap()),
        ]
    );
}

#[test]
fn cancelled_read_does_not_return_a_partial_view() {
    let dir = tempfile::tempdir().unwrap();
    let mut cache = PaletteCache::open(&DataDirs::resolve(dir.path(), None)).unwrap();
    let mut calls = 0;
    let result = cache.read(&[key(b"page"); 1024], || {
        calls += 1;
        calls > 1
    });
    assert_eq!(result, Err(CacheError::Cancelled { committed: 0 }));
}

#[test]
fn cancelling_a_write_keeps_only_the_committed_prefix() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let red = png([255, 0, 0, 255]);
    let blue = png([0, 0, 255, 255]);
    let mut cards = vec![PreparedPalette::extract(key(&red), &red).unwrap(); BATCH];
    cards.push(PreparedPalette::extract(key(&blue), &blue).unwrap());
    let mut calls = 0;
    assert_eq!(
        cache.write(&cards, || {
            calls += 1;
            calls > 1
        }),
        Err(CacheError::Cancelled { committed: BATCH })
    );
    let keys = [key(&red), key(&blue)];
    assert_eq!(
        cache.read(&keys, || false).unwrap(),
        [
            PaletteState::Ready(extract_palette(&red).unwrap()),
            PaletteState::Pending
        ]
    );
}

#[test]
fn pruning_drops_only_older_cards_and_allows_rebuilding() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let a = png([0; 4]);
    let b = png([255; 4]);
    let cards = [
        PreparedPalette::extract(key(&a), &a).unwrap(),
        PreparedPalette::extract(key(&b), &b).unwrap(),
    ];
    cache.write(&cards, || false).unwrap();
    let db = Connection::open(dirs.device().join(FILE)).unwrap();
    db.execute("UPDATE palette SET written_ms=1 WHERE sha=?1", [&key(&a).0])
        .unwrap();
    assert_eq!(cache.prune(1), Ok(0));
    assert_eq!(cache.prune(2), Ok(1));
    let keys = [key(&a), key(&b)];
    let rows = cache.read(&keys, || false).unwrap();
    assert_eq!(
        rows,
        [
            PaletteState::Pending,
            PaletteState::Ready(extract_palette(&b).unwrap())
        ]
    );
    cache.write(&cards[..1], || false).unwrap();
    assert!(matches!(
        cache.read(&keys, || false).unwrap()[0],
        PaletteState::Ready(_)
    ));
}

#[test]
fn only_canonical_provider_hashes_can_name_an_original() {
    let sha = "ab".repeat(32);
    for bad in [
        sha.to_uppercase(),
        format!("+1{}", &sha[2..]),
        format!("{sha}:4:lib1page"),
        "page.png".into(),
    ] {
        assert!(PaletteKey::from_sha256(&bad).is_none());
    }
}

#[test]
fn a_misplaced_device_root_cannot_create_files_inside_a_library() {
    let dir = tempfile::tempdir().unwrap();
    let library = dir.path().join("existing");
    std::fs::create_dir(&library).unwrap();
    let old = library.join("library.sqlite");
    std::fs::write(&old, b"synthetic old database").unwrap();
    for root in [library.clone(), library.join("nested")] {
        let dirs = DataDirs::resolve(dir.path(), Some(root));
        assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
    }
    assert_eq!(std::fs::read(&old).unwrap(), b"synthetic old database");
    assert_eq!(std::fs::read_dir(&library).unwrap().count(), 1);
}

#[test]
fn an_existing_unrelated_database_is_not_repurposed_as_a_cache() {
    let dir = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(dir.path(), None);
    std::fs::create_dir(dirs.device()).unwrap();
    let old = dir.path().join("unrelated.sqlite");
    Connection::open(&old)
        .unwrap()
        .execute_batch("CREATE TABLE library(id TEXT);")
        .unwrap();
    let before = std::fs::read(&old).unwrap();
    std::fs::hard_link(&old, dirs.device().join(FILE)).unwrap();
    assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
    assert_eq!(std::fs::read(old).unwrap(), before);
}
