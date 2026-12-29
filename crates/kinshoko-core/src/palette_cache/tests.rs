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
    assert!(matches!(
        PreparedPalette::extract(key(&red), &blue),
        Err(PrepareError::IdentityMismatch)
    ));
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
    std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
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

#[test]
fn schema_only_in_the_real_wal_never_looks_like_a_new_cache() {
    const ROLE: &str = "KINSHOKO_M2_TEST_CACHE_CHILD";
    if std::env::var_os(ROLE).is_some() {
        let dirs = DataDirs::resolve(&std::env::current_dir().unwrap(), None);
        let result = PaletteCache::open(&dirs);
        println!("refused={}", matches!(result, Err(CacheError::Open)));
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    std::fs::create_dir(dirs.device()).unwrap();
    std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
    let library = tmp.path().join("synthetic");
    std::fs::create_dir(&library).unwrap();
    let main = library.join(DB_FILE);
    let wal = library.join("library.sqlite-wal");
    let owner = Connection::open(&main).unwrap();
    owner
        .execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;")
        .unwrap();
    owner
        .execute_batch(include_str!("../library/migrations/0001_library.sql"))
        .unwrap();
    let before = std::fs::read(&main).unwrap();
    let log = std::fs::read(&wal).unwrap();
    assert!(!log.is_empty());
    std::fs::hard_link(&main, dirs.device().join(FILE)).unwrap();
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "palette_cache::tests::schema_only_in_the_real_wal_never_looks_like_a_new_cache",
            "--nocapture",
        ])
        .env(ROLE, "1")
        .current_dir(tmp.path())
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    let refused = String::from_utf8_lossy(&output.stdout).contains("refused=true");
    let after = std::fs::read(&main).unwrap();
    assert_eq!(
        after.len(),
        before.len(),
        "refused={refused}, WAL={} bytes",
        log.len()
    );
    assert_eq!(Sha256::digest(after), Sha256::digest(before));
    assert_eq!(std::fs::read(wal).unwrap(), log);
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
    assert!(refused);
}

#[test]
fn a_foreign_palette_table_cannot_be_pruned() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    std::fs::create_dir(dirs.device()).unwrap();
    std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
    let path = dirs.device().join(FILE);
    Connection::open(&path)
        .unwrap()
        .execute_batch(
            "CREATE TABLE palette(sha TEXT PRIMARY KEY, written_ms INTEGER, title TEXT);
         INSERT INTO palette VALUES('page', 1, 'unrelated');",
        )
        .unwrap();
    let before = std::fs::read(&path).unwrap();
    let result = PaletteCache::open(&dirs).and_then(|mut cache| cache.prune(2));
    let after = std::fs::read(&path).unwrap();
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
    let count: i64 = Connection::open_with_flags(&path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .unwrap()
        .query_row(
            "SELECT count(*) FROM palette WHERE title='unrelated'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(result, Err(CacheError::Open), "remaining={count}");
    assert_eq!(count, 1);
    assert_eq!(Sha256::digest(after), Sha256::digest(before));
}

#[test]
fn ambiguous_files_stay_untouched_and_a_later_cold_open_can_retry() {
    for unknown in [b"".as_slice(), b"not a database"] {
        let dir = tempfile::tempdir().unwrap();
        let dirs = DataDirs::resolve(dir.path(), None);
        std::fs::create_dir(dirs.device()).unwrap();
        std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
        let path = dirs.device().join(FILE);
        std::fs::write(&path, unknown).unwrap();
        assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
        assert_eq!(std::fs::read(&path).unwrap(), unknown);
        assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
        std::fs::rename(&path, dir.path().join("preserved")).unwrap();
        assert!(PaletteCache::open(&dirs).is_ok());
    }
}

#[test]
fn maintenance_does_not_follow_a_changed_schema_on_an_open_handle() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let other = Connection::open(dirs.device().join(FILE)).unwrap();
    other
        .execute_batch(
            "ALTER TABLE palette RENAME TO archived;
         CREATE TABLE palette(sha TEXT PRIMARY KEY, written_ms INTEGER, title TEXT);
         INSERT INTO palette VALUES('page', 1, 'unrelated');",
        )
        .unwrap();
    assert_eq!(cache.prune(2), Err(CacheError::Prune));
    let count: i64 = other
        .query_row("SELECT count(*) FROM palette", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 1);
}

#[test]
fn an_orphan_sidecar_is_not_a_cold_start() {
    for suffix in ["-wal", "-shm", "-journal"] {
        let tmp = tempfile::tempdir().unwrap();
        let dirs = DataDirs::resolve(tmp.path(), None);
        std::fs::create_dir(dirs.device()).unwrap();
        std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
        let artifact = dirs.device().join(format!("{FILE}{suffix}"));
        std::fs::write(&artifact, b"unrelated").unwrap();
        assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
        assert_eq!(std::fs::read(&artifact).unwrap(), b"unrelated");
        assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
    }
}

#[test]
fn two_processes_can_publish_the_first_cards_without_replacing_each_other() {
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};
    const ROLE: &str = "KINSHOKO_M2_TEST_WRITER";
    if std::env::var_os(ROLE).is_some() {
        let dirs = DataDirs::resolve(&std::env::current_dir().unwrap(), None);
        let mut seed = [0];
        std::io::stdin().read_exact(&mut seed).unwrap();
        let original = png([seed[0], 0, 0, 255]);
        let mut cache = PaletteCache::open(&dirs).unwrap();
        let item = PreparedPalette::extract(key(&original), &original).unwrap();
        cache.write(&vec![item; BATCH + 1], || false).unwrap();
        return;
    }
    for blocked in [false, true] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("synthetic #01%20");
        std::fs::create_dir(&root).unwrap();
        let dirs = DataDirs::resolve(&root, None);
        if blocked {
            std::fs::create_dir(dirs.device()).unwrap();
            std::fs::write(dirs.device().join(FILE), b"occupied").unwrap();
        }
        let mut writers = [1, 2].map(|seed| {
            let child = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", std::thread::current().name().unwrap()])
                .env(ROLE, "1")
                .current_dir(&root)
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            (seed, child)
        });
        for (seed, child) in &mut writers {
            child.stdin.take().unwrap().write_all(&[*seed]).unwrap();
        }
        for (_, mut child) in writers {
            assert!(child.wait().unwrap().success());
        }
        let mut db = PaletteCache::open(&dirs).unwrap();
        for seed in [1, 2] {
            let image = png([seed, 0, 0, 255]);
            assert_eq!(
                db.read(&[key(&image)], || false).unwrap(),
                [PaletteState::Ready(extract_palette(&image).unwrap())]
            );
        }
        assert_eq!(
            std::fs::read_dir(dirs.device()).unwrap().count(),
            if blocked { 2 } else { 1 }
        );
        if blocked {
            assert_eq!(
                std::fs::read(dirs.device().join(FILE)).unwrap(),
                b"occupied"
            );
        }
    }
}

#[test]
fn a_known_main_file_does_not_authorize_foreign_sidecars() {
    for suffix in ["-wal", "-shm", "-journal"] {
        let tmp = tempfile::tempdir().unwrap();
        let dirs = DataDirs::resolve(tmp.path(), None);
        let mut open = PaletteCache::open(&dirs).unwrap();
        std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
        let original = png([20, 30, 50, 255]);
        let item = PreparedPalette::extract(key(&original), &original).unwrap();
        let foreign = tmp.path().join("synthetic");
        let sidecar = dirs.device().join(format!("{FILE}{suffix}"));
        std::fs::write(&foreign, b"fixture").unwrap();
        std::fs::hard_link(&foreign, &sidecar).unwrap();
        let result = PaletteCache::open(&dirs);
        let refused = matches!(result, Err(CacheError::Open));
        drop(result);
        assert_eq!(
            open.write(&[item], || false),
            Err(CacheError::Write { committed: 0 })
        );
        assert_eq!(open.prune(2), Err(CacheError::Prune));
        assert_eq!(
            open.read(&[key(&original)], || false),
            Err(CacheError::Read)
        );
        drop(open);
        let bytes = std::fs::read(&foreign).unwrap();
        assert!(
            refused && sidecar.exists() && bytes == b"fixture",
            "{suffix} refused={refused} remaining={} bytes={}",
            sidecar.exists(),
            bytes.len()
        );
    }
}

#[test]
fn an_earlier_wal_main_is_not_converted_or_opened_for_writing() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    std::fs::create_dir(dirs.device()).unwrap();
    std::fs::write(dirs.device().join(SPARE), b"other").unwrap();
    let path = dirs.device().join(FILE);
    {
        let old = Connection::open(&path).unwrap();
        old.execute_batch("PRAGMA journal_mode=WAL; PRAGMA application_id=0x4b504c31;")
            .unwrap();
        old.execute_batch(TABLE).unwrap();
        old.execute_batch(EXPIRY).unwrap();
    }
    let before = std::fs::read(&path).unwrap();
    assert_eq!(&before[18..20], &[2, 2]);
    let cache = PaletteCache::open(&dirs);
    let refused = matches!(cache, Err(CacheError::Open));
    drop(cache);
    let after = std::fs::read(path).unwrap();
    assert!(
        refused && before == after,
        "refused={refused}, mode={:?}",
        &after[18..20]
    );
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
}

#[test]
fn a_snapshot_limits_writer_wait_and_releases_on_cancellation() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let mut reader = PaletteCache::open(&dirs).unwrap();
    let mut writer = PaletteCache::open(&dirs).unwrap();
    let image = png([127; 4]);
    let item = PreparedPalette::extract(key(&image), &image).unwrap();
    let mut calls = 0;
    let read = reader.read(&[key(&image); BATCH + 1], || {
        calls += 1;
        if calls == 2 {
            let start = std::time::Instant::now();
            assert_eq!(
                writer.write(std::slice::from_ref(&item), || false),
                Err(CacheError::Write { committed: 0 })
            );
            assert!(
                start.elapsed().as_secs() < 2,
                "writer waited {:?}",
                start.elapsed()
            );
            return true;
        }
        false
    });
    assert_eq!(read, Err(CacheError::Cancelled { committed: 0 }));
    writer.write(&[item], || false).unwrap();
    assert!(matches!(
        reader.read(&[key(&image)], || false).unwrap()[0],
        PaletteState::Ready(_)
    ));
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 1);
}

#[test]
fn an_occupied_slot_has_one_bounded_rebuild_location() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    std::fs::create_dir(dirs.device()).unwrap();
    let old = dirs.device().join("palettes-v1.sqlite");
    let path = dirs.device().join(FILE);
    let spare = dirs.device().join("palettes-v2-spare.sqlite");
    std::fs::write(&old, b"legacy").unwrap();
    std::fs::write(&path, b"").unwrap();
    let image = png([70; 4]);
    let card = PreparedPalette::extract(key(&image), &image).unwrap();
    PaletteCache::open(&dirs)
        .unwrap()
        .write(&[card], || false)
        .unwrap();
    assert!(matches!(
        PaletteCache::open(&dirs)
            .unwrap()
            .read(&[key(&image)], || false)
            .unwrap()[0],
        PaletteState::Ready(_)
    ));
    assert!(spare.exists());
    std::fs::write(&spare, b"foreign").unwrap();
    for _ in 0..3 {
        assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
    }
    assert_eq!(std::fs::read(old).unwrap(), b"legacy");
    assert!(std::fs::read(path).unwrap().is_empty());
    assert_eq!(std::fs::read(spare).unwrap(), b"foreign");
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 3);
}

#[test]
fn reopening_during_a_read_cannot_unlock_a_writer_in_another_process() {
    const ROLE: &str = "KINSHOKO_M2_SNAPSHOT_WRITER";
    let page = png([42; 4]);
    if std::env::var_os(ROLE).is_some() {
        let dirs = DataDirs::resolve(&std::env::current_dir().unwrap(), None);
        let mut writer = PaletteCache::open(&dirs).unwrap();
        let card = PreparedPalette::extract(key(&page), &page).unwrap();
        assert_eq!(
            writer.write(&[card], || false),
            Err(CacheError::Write { committed: 0 })
        );
        return;
    }
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let mut reader = PaletteCache::open(&dirs).unwrap();
    let mut calls = 0;
    let rows = reader
        .read(&[key(&page); BATCH + 1], || {
            calls += 1;
            if calls == 2 {
                drop(PaletteCache::open(&dirs));
                let child = std::process::Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", std::thread::current().name().unwrap()])
                    .env(ROLE, "1")
                    .current_dir(tmp.path())
                    .output()
                    .unwrap();
                assert!(child.status.success(), "{child:?}");
            }
            false
        })
        .unwrap();
    assert!(rows.iter().all(|row| *row == PaletteState::Pending));
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 1);
}

#[cfg(unix)]
#[test]
fn an_ambiguous_library_marker_refuses_both_locations() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("test-root");
    std::fs::create_dir(&root).unwrap();
    std::os::unix::fs::symlink(root.join("missing"), root.join(DB_FILE)).unwrap();
    let dirs = DataDirs::resolve(&root, None);
    assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
}

#[test]
fn busy_does_not_fork_the_cache_and_retry_starts_at_the_failed_batch() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let holder = PaletteCache::open(&dirs).unwrap();
    holder.db.execute_batch("BEGIN EXCLUSIVE").unwrap();
    assert!(matches!(PaletteCache::open(&dirs), Err(CacheError::Open)));
    holder.db.execute_batch("ROLLBACK").unwrap();
    let a = png([20; 4]);
    let b = png([30; 4]);
    let mut cards = vec![PreparedPalette::extract(key(&a), &a).unwrap(); BATCH];
    cards.push(PreparedPalette::extract(key(&b), &b).unwrap());
    let mut step = 0;
    let result = cache.write(&cards, || {
        step += 1;
        if step == 2 {
            holder.db.execute_batch("BEGIN IMMEDIATE").unwrap();
        }
        false
    });
    assert_eq!(result, Err(CacheError::Write { committed: BATCH }));
    holder.db.execute_batch("ROLLBACK").unwrap();
    let keys = [key(&a), key(&b)];
    let mut reader = PaletteCache::open(&dirs).unwrap();
    assert_eq!(
        reader.read(&keys, || false).unwrap(),
        [
            PaletteState::Ready(extract_palette(&a).unwrap()),
            PaletteState::Pending
        ]
    );
    cache.write(&cards[BATCH..], || false).unwrap();
    assert!(
        reader
            .read(&keys, || false)
            .unwrap()
            .iter()
            .all(|row| matches!(row, PaletteState::Ready(_)))
    );
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 1);
}

#[test]
fn an_abrupt_exit_before_commit_leaves_the_previous_batch_reopenable() {
    const ROLE: &str = "KINSHOKO_M2_EXIT_BEFORE_COMMIT";
    let a = png([20; 4]);
    if std::env::var_os(ROLE).is_some() {
        let dirs = DataDirs::resolve(&std::env::current_dir().unwrap(), None);
        let mut cache = PaletteCache::open(&dirs).unwrap();
        let card = PreparedPalette::extract(key(&a), &a).unwrap();
        cache.write(&vec![card; BATCH], || false).unwrap();
        let tx = cache.transaction(TransactionBehavior::Immediate).unwrap();
        assert_eq!(tx.execute("DELETE FROM palette", []).unwrap(), 1);
        std::process::exit(23);
    }
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", std::thread::current().name().unwrap()])
        .env(ROLE, "1")
        .current_dir(tmp.path())
        .output()
        .unwrap();
    assert_eq!(child.status.code(), Some(23), "{child:?}");
    let mut cache = PaletteCache::open(&dirs).unwrap();
    assert_eq!(
        cache.read(&[key(&a)], || false).unwrap(),
        [PaletteState::Ready(extract_palette(&a).unwrap())]
    );
    assert_eq!(cache.prune(i64::MAX), Ok(1));
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 1);
}

#[test]
fn damaged_btree_is_preserved_and_the_spare_reopens_after_rebuilding() {
    let tmp = tempfile::tempdir().unwrap();
    let dirs = DataDirs::resolve(tmp.path(), None);
    let mut cache = PaletteCache::open(&dirs).unwrap();
    let page = png([75; 4]);
    let item = PreparedPalette::extract(key(&page), &page).unwrap();
    cache.write(std::slice::from_ref(&item), || false).unwrap();
    drop(cache);
    let main = dirs.device().join(FILE);
    let mut bytes = std::fs::read(&main).unwrap();
    let page_size = u16::from_be_bytes([bytes[16], bytes[17]]) as usize;
    bytes[page_size] = 0;
    std::fs::write(&main, &bytes).unwrap();
    let mut rebuilt = PaletteCache::open(&dirs).unwrap();
    assert_eq!(
        rebuilt.read(&[key(&page)], || false).unwrap(),
        [PaletteState::Pending]
    );
    rebuilt.write(&[item], || false).unwrap();
    drop(rebuilt);
    for _ in 0..3 {
        let mut reopened = PaletteCache::open(&dirs).unwrap();
        assert_eq!(
            reopened.read(&[key(&page)], || false).unwrap(),
            [PaletteState::Ready(extract_palette(&page).unwrap())]
        );
    }
    assert_eq!(std::fs::read(main).unwrap(), bytes);
    assert_eq!(std::fs::read_dir(dirs.device()).unwrap().count(), 2);
}
