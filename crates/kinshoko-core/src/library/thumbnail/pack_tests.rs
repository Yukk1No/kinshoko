use super::*;
use std::time::Instant;

fn seed(pack: &MediaCachePack, key: &str, bytes: &[u8]) {
    pack.put(key, bytes, 0, None, &Default::default()).unwrap();
}

fn selected(pack: &MediaCachePack, key: &str) -> Entry {
    let db = Connection::open(pack.dir.join("index.sqlite")).unwrap();
    db.query_row(&format!("{SELECT} WHERE key=?1"), [key], Entry::row)
        .unwrap()
}

#[test]
fn import_grids_share_a_segment_and_keep_existing_keys() {
    let tmp = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(tmp.path().join("pack"));
    seed(&pack, "existing", b"original");
    pack.put_missing(&[
        ("existing".into(), b"ignored"),
        ("a".into(), b"one"),
        ("a".into(), b"duplicate"),
        ("b".into(), b"two"),
    ])
    .unwrap();
    assert_eq!(pack.get("existing").unwrap(), b"original");
    assert_eq!(pack.get("a").unwrap(), b"one");
    assert_eq!(
        selected(&pack, "a").generation,
        selected(&pack, "b").generation
    );
    assert_eq!(pack.get("b").unwrap(), b"two");
    pack.remove_prefix("a").unwrap();
    assert_eq!(pack.get("a"), None);
    assert_eq!(pack.get("b").unwrap(), b"two");
}

#[test]
fn a_compacting_writer_invalidates_the_readers_prefetched_offsets() {
    let temp = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(temp.path().join("pack"));
    pack.put_missing(&[
        ("a".into(), b"first"),
        ("b".into(), b"neighbor"),
        ("c".into(), b"retired"),
    ])
    .unwrap();
    let reader = PackReader::default();
    for (key, expected) in [("a", b"first".as_slice()), ("b", b"neighbor")] {
        assert_eq!(reader.get(|| pack.clone(), key).as_deref(), Some(expected));
    }
    let before_remove = verified_bytes::epoch();
    pack.remove_prefix("c").unwrap();
    assert!(pack.remember_file("c", b"retired", before_remove).is_none());
    assert!(reader.get(|| pack.clone(), "c").is_none());
    seed(&pack, "c", b"new generation");
    assert_eq!(reader.get(|| pack.clone(), "c").unwrap(), b"new generation");
    assert_eq!(reader.get(|| pack.clone(), "a").unwrap(), b"first");
}

#[test]
fn incomplete_unpublished_and_corrupt_records_are_misses() {
    let temp = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(temp.path().to_owned());
    let staged = Segment::create(temp.path(), 0).unwrap();
    let orphan = pack.path(&staged.id).unwrap();
    drop(staged);
    let unrelated = temp.path().join("artist.pack");
    fs::write(&unrelated, b"outside format").unwrap();
    pack.recover().unwrap();
    assert!(!orphan.exists() && unrelated.is_file());
    let key = "test-128";
    for damage in [
        "payload",
        "mime",
        "length",
        "generation",
        "truncate",
        "offset",
        "index",
    ] {
        seed(&pack, key, b"GIF89a-content");
        let entry = selected(&pack, key);
        let path = pack.path(&entry.generation).unwrap();
        if damage == "index" {
            fs::write(temp.path().join("index.sqlite"), b"broken").unwrap();
        } else if damage == "offset" {
            let db = Connection::open(temp.path().join("index.sqlite")).unwrap();
            db.execute("UPDATE entry SET pos=-1", []).unwrap();
        } else {
            let mut file = OpenOptions::new().write(true).open(path).unwrap();
            if damage == "truncate" {
                file.set_len(HEADER + 1).unwrap();
            } else {
                let offset = match damage {
                    "payload" => entry.pos + RECORD as u64,
                    "mime" => entry.pos + 44,
                    "length" => entry.pos + 32,
                    _ => 8,
                };
                file.seek(SeekFrom::Start(offset)).unwrap();
                file.write_all(&[0xff; 4]).unwrap();
            }
        }
        assert_eq!(pack.get(key), None, "{damage}");
    }
    seed(&pack, key, b"rebuilt");
    pack.recover().unwrap();
    assert_eq!(pack.get(key).unwrap(), b"rebuilt");
    assert!(unrelated.exists());
}

#[test]
fn compacted_reader_finishes_its_generation_and_sha_removal_preserves_neighbors() {
    let tmp = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(tmp.path().join("pack"));
    seed(&pack, "sha-128", b"first");
    let entry = selected(&pack, "sha-128");
    let mut old = File::open(pack.path(&entry.generation).unwrap()).unwrap();
    seed(&pack, "sha-256", b"second");
    for n in 0..6 {
        seed(&pack, &format!("other-{n}"), &[n]);
    }
    pack.remove_prefix("sha-").unwrap();
    assert_eq!(entry.read(&mut old).unwrap(), b"first");
    drop(old);
    assert_eq!(pack.get("sha-128"), None);
    assert_eq!(pack.get("sha-256"), None);
    for n in 0..6 {
        assert_eq!(pack.get(&format!("other-{n}")).unwrap(), [n]);
    }
    pack.recover().unwrap();
}

#[cfg(windows)]
#[test]
fn a_locked_retired_segment_is_retried_after_reopen() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("pack");
    let pack = MediaCachePack::new(dir.clone());
    seed(&pack, "remove-128", b"remove");
    let entry = selected(&pack, "remove-128");
    let path = pack.path(&entry.generation).unwrap();
    let held = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .unwrap();
    pack.remove_prefix("remove-").unwrap();
    assert_eq!(pack.get("remove-128"), None);
    assert!(path.is_file());
    drop(held);
    MediaCachePack::new(dir).recover().unwrap();
    assert!(!path.exists());
}

#[test]
fn relocating_one_cache_root_preserves_its_index_and_leaves_the_other_alone() {
    let tmp = tempfile::tempdir().unwrap();
    let thumbnails = MediaCachePack::new(tmp.path().join("thumbs"));
    let remote = MediaCachePack::new(tmp.path().join("pixiv"));
    seed(&thumbnails, "same", b"thumbnail");
    seed(&remote, "same", b"remote");
    let moved = tmp.path().join("moved");
    fs::rename(&thumbnails.dir, &moved).unwrap();
    let thumbnails = MediaCachePack::new(moved);
    assert_eq!(thumbnails.get("same").unwrap(), b"thumbnail");
    remote.remove_prefix("").unwrap();
    assert_eq!(thumbnails.get("same").unwrap(), b"thumbnail");
}

#[test]
fn compare_loose_sqlite_and_pack_on_the_same_images() {
    let dir = tempfile::tempdir().unwrap();
    let payloads: Vec<_> = (0..64u8)
        .map(|i| {
            let mut data = vec![i; 4096];
            data[..4].copy_from_slice(b"GIF8");
            data
        })
        .collect();
    let keys: Vec<_> = (0..payloads.len()).map(|i| format!("image-{i}")).collect();
    let bench = |name: &str, write: &dyn Fn(&str, &[u8]), read: &dyn Fn(&str) -> Vec<u8>| {
        let start = Instant::now();
        for (key, data) in keys.iter().zip(&payloads) {
            write(key, data);
        }
        let writing = start.elapsed();
        let start = Instant::now();
        for i in (0..keys.len()).map(|i| (i * 17) % keys.len()) {
            assert_eq!(read(&keys[i]), payloads[i]);
        }
        let report = format!(
            "{name}: 64 x 4096 bytes, write {writing:?}, warm read {:?}",
            start.elapsed()
        );
        eprintln!("{report}");
        if let Some(path) = std::env::var_os("GITHUB_STEP_SUMMARY") {
            writeln!(
                OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(path)
                    .unwrap(),
                "- {report}"
            )
            .unwrap();
        }
    };
    bench(
        "loose",
        &|key, bytes| {
            let mut f = File::create(dir.path().join(key)).unwrap();
            f.write_all(bytes).unwrap();
            f.sync_all().unwrap();
        },
        &|key| fs::read(dir.path().join(key)).unwrap(),
    );
    let db = Connection::open(dir.path().join("blobs.sqlite")).unwrap();
    db.execute_batch("CREATE TABLE blob(key TEXT PRIMARY KEY, data BLOB NOT NULL)")
        .unwrap();
    bench(
        "SQLite BLOB",
        &|key, data| {
            db.execute("INSERT INTO blob VALUES(?1,?2)", params![key, data])
                .unwrap();
        },
        &|key| {
            db.query_row("SELECT data FROM blob WHERE key=?1", [key], |r| r.get(0))
                .unwrap()
        },
    );
    let pack = MediaCachePack::new(dir.path().join("pack"));
    bench(
        "MediaCachePack",
        &|key, data| seed(&pack, key, data),
        &|key| pack.get(key).unwrap(),
    );
}

fn count_copies(pack: &MediaCachePack) -> Connection {
    let index = Connection::open(pack.dir.join("index.sqlite")).unwrap();
    index
        .execute_batch(
            "CREATE TABLE copies(key TEXT);
             CREATE TRIGGER count_copies AFTER UPDATE OF generation ON entry
             BEGIN INSERT INTO copies VALUES(NEW.key); END;",
        )
        .unwrap();
    index
}

#[test]
fn retiring_a_batch_rewrites_only_survivors_once() {
    let tmp = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(tmp.path().join("pack"));
    pack.put_missing(&[
        ("a-128".into(), b"one"),
        ("a-full".into(), b"two"),
        ("b-128".into(), b"three"),
        ("ab-128".into(), b"neighbor"),
    ])
    .unwrap();
    let index = count_copies(&pack);
    let mut prefixes: Vec<_> = (0..512).map(|i| format!("{i}-")).collect();
    let whole_segment: Vec<_> = prefixes
        .iter()
        .map(|prefix| (format!("{prefix}128"), b"grid".as_slice()))
        .collect();
    pack.put_missing(&whole_segment).unwrap();
    prefixes.extend(["a-".to_owned(), "b-".to_owned()]);
    pack.remove_prefixes(&prefixes).unwrap();
    assert_eq!(
        index
            .query_row("SELECT count(*) FROM entry", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert_eq!(pack.get("ab-128").unwrap(), b"neighbor");
    for key in ["a-128", "a-full", "b-128"] {
        assert_eq!(pack.get(key), None);
    }
    assert_eq!(
        index
            .query_row("SELECT count(*) FROM copies", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
}

#[test]
fn reopening_rewrites_each_surviving_thumbnail_once() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("library");
    drop(crate::Library::create(&root, "batch").unwrap());
    let pack = crate::library::thumbnail::pack(&root);
    let entries: Vec<_> = (0..512)
        .map(|i| (format!("{i:064x}-128"), b"grid".as_slice()))
        .collect();
    pack.put_missing(&entries).unwrap();
    let index = count_copies(&pack);
    let mut db = Connection::open(root.join("library.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    for i in 0..128 {
        let sha = format!("{i:064x}");
        tx.execute(
            "INSERT INTO original_removal(rel_path,sha256) VALUES(?1,?2)",
            params![format!("originals/00/{sha}.png"), sha],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    let _library = crate::Library::open(&root).unwrap();
    let copies: (i64, i64) = index
        .query_row(
            "SELECT count(*), count(DISTINCT key) FROM copies",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(copies, (384, 384));
    assert_eq!(pack.get(&entries[127].0), None);
    assert_eq!(pack.get(&entries[128].0).unwrap(), b"grid");
}

#[test]
fn subscription_cache_upgrades_a_current_kmp1_cookie_and_trims_in_touch_order() {
    let root = tempfile::tempdir().unwrap();
    let pack = MediaCachePack::new(root.path().to_owned());
    for key in ["e", "d", "c", "b", "a"] {
        pack.put(key, b"data", 7, Some(20), &Default::default())
            .unwrap();
    }
    {
        let db = Connection::open(root.path().join("index.sqlite")).unwrap();
        db.execute_batch(
            "DROP INDEX IF EXISTS entry_use_key;
             CREATE INDEX IF NOT EXISTS entry_use ON entry(used);
             CREATE TABLE touches(key TEXT);
             CREATE TABLE victims(key TEXT);
             CREATE TRIGGER track_delete AFTER DELETE ON entry
             BEGIN INSERT INTO victims VALUES(OLD.key); END;
             CREATE TRIGGER track_touch AFTER UPDATE OF used ON entry
             BEGIN INSERT INTO touches VALUES(NEW.key); END;
             PRAGMA application_id=0x4b4d5031;",
        )
        .unwrap();
        let cookie: i32 = db
            .query_row("PRAGMA schema_version", [], |r| r.get(0))
            .unwrap();
        db.pragma_update(None, "user_version", cookie).unwrap();
    }

    let reopened = MediaCachePack::new(root.path().to_owned());
    let reads = [("a".into(), 9), ("b".into(), 7), ("e".into(), 6)].into();
    reopened.put("f", b"latest", 8, Some(20), &reads).unwrap();
    // At the cap all five survived. Crossing it must evict b then c to reach <= 18.
    assert_eq!(reopened.get("f").as_deref(), Some(b"latest".as_slice()));
    for key in ["a", "d", "e"] {
        assert_eq!(reopened.get(key).as_deref(), Some(b"data".as_slice()));
    }
    for key in ["b", "c"] {
        assert!(reopened.get(key).is_none());
    }
    let db = reopened.open_index_read_only().unwrap();
    let stats: (i64, i64, i64) = db
        .query_row(
            "SELECT total, (SELECT count(*) FROM touches),
         (SELECT count(*) FROM sqlite_schema WHERE name='entry_use') FROM usage",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!(stats, (18, 1, 0));
    let victims: String = db
        .query_row(
            "SELECT group_concat(key ORDER BY rowid) FROM victims",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(victims, "b,c");
    let mut oldest = db.prepare(OLDEST).unwrap();
    assert_eq!(
        oldest.query_row([], |r| r.get::<_, String>(0)).unwrap(),
        "d"
    );
    assert_eq!(oldest.get_status(rusqlite::StatementStatus::Sort), 0);
}
