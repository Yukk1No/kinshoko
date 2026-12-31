#[path = "support/library.rs"]
mod support;

use std::collections::HashSet;
use std::path::Path;
use std::sync::Barrier;
use std::thread;
use std::time::Duration;

use kinshoko_core::library::{BrowseQuery, BrowseScope, ImageEdit, ImportSource, LibraryEvent};
use kinshoko_core::reference_groups::{GroupError, GroupUsage, ReferenceGroupUsage};
use kinshoko_core::visual_search::{Cache, Cancel, Key};
use kinshoko_core::{Library, PublicationGate};
use sha2::{Digest, Sha256};

struct NoGroups;

impl ReferenceGroupUsage for NoGroups {
    fn groups_using(&self, _: &str, _: &[String]) -> Result<Vec<GroupUsage>, GroupError> {
        Ok(Vec::new())
    }
}

fn purge(lib: &Library, ids: &[String]) {
    let preview = lib.preview_permanent_delete(ids, &NoGroups).unwrap();
    lib.permanent_delete(ids, &preview.token, &NoGroups)
        .unwrap();
}

fn browse(lib: &Library, scope: BrowseScope) -> HashSet<String> {
    let page = lib
        .browse(&BrowseQuery {
            scope,
            conditions: Default::default(),
            cursor: None,
            limit: 1000,
            thumbnail_px: 64,
        })
        .unwrap();
    let ids: HashSet<_> = page.cards.into_iter().map(|card| card.id).collect();
    assert_eq!(ids.len(), page.total as usize);
    ids
}

// Run the actual workload in a killable process. A blocked scoped join must
// fail the test even if the worker is stuck inside SQLite or a library lock.
fn child(root: &Path, name: &str, crash: bool) {
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command.args(["--exact", name]).env("SWARM_ROOT", root);
    if crash {
        command
            .env("KINSHOKO_FAULT", "permanent_delete_after_commit")
            .env("KINSHOKO_FAULT_ACTION", "crash");
    }
    let mut process = command.spawn().unwrap();
    let started = std::time::Instant::now();
    loop {
        if let Some(status) = process.try_wait().unwrap() {
            assert_eq!(status.code(), Some(if crash { 99 } else { 0 }));
            return;
        }
        if started.elapsed() > Duration::from_secs(90) {
            process.kill().unwrap();
            process.wait().unwrap();
            panic!("{name} timed out");
        }
        thread::sleep(Duration::from_millis(25));
    }
}

fn outstanding(root: &Path) -> (i64, i64) {
    rusqlite::Connection::open(root.join("library.sqlite"))
        .unwrap()
        .query_row(
            "SELECT (SELECT count(*) FROM original_removal), (SELECT count(*) FROM import_pending)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

#[test]
fn committed_delete_recovers_once() {
    if let Some(root) = std::env::var_os("SWARM_ROOT") {
        let lib = Library::open(Path::new(&root)).unwrap();
        lib.recovery();
        let ids: Vec<_> = browse(&lib, BrowseScope::Trash).into_iter().collect();
        purge(&lib, &ids);
        panic!("missed crash point");
    }
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("lib");
    let (lib, ids) = support::library_with_images(dir.path(), 12);
    let (deleted, live) = ids.split_at(8);
    lib.edit(deleted, &[ImageEdit::Delete]).unwrap();
    let paths: Vec<_> = ids
        .iter()
        .map(|id| lib.original_path(id).unwrap())
        .collect();
    drop(lib);
    child(&root, "committed_delete_recovers_once", true);
    assert_eq!(outstanding(&root), (8, 0));
    assert!(paths.iter().all(|path| path.exists()));
    for _ in 0..2 {
        let lib = Library::open(&root).unwrap();
        assert!(lib.recovery().orphans.is_empty());
        assert_eq!(outstanding(&root), (0, 0));
        assert!(browse(&lib, BrowseScope::Trash).is_empty());
        assert_eq!(
            browse(&lib, BrowseScope::All),
            live.iter().cloned().collect()
        );
        for (i, path) in paths.iter().enumerate() {
            assert_eq!(path.exists(), i >= deleted.len());
        }
    }
}

fn incremental_index(lib: &Library, keys: &[Key], root: &Path) {
    let mut cache = Cache::open(root).unwrap();
    let load = |key: &Key| std::fs::read(lib.original_path(&key.image_id).unwrap()).ok();
    let first = cache
        .index(&keys[..2], 2, &Cancel::default(), load, |_| {})
        .unwrap();
    assert_eq!(first.ready, 2);

    // Stop while two workers own uncommitted work. Neither may publish it.
    let token = Cancel::default();
    let controller = token.clone();
    let entered = Barrier::new(3);
    let resume = Barrier::new(3);
    thread::scope(|scope| {
        scope.spawn(|| {
            entered.wait();
            controller.cancel();
            resume.wait();
        });
        let progress = cache
            .index(
                keys,
                2,
                &token,
                |key| {
                    entered.wait();
                    resume.wait();
                    load(key)
                },
                |_| {},
            )
            .unwrap();
        assert_eq!(progress.pending, keys.len());
    });
    assert_eq!(cache.read(keys).unwrap().len(), 2);
    let complete = cache
        .index(
            keys,
            4,
            &Cancel::default(),
            |key| {
                assert!(!keys[..2].contains(key));
                load(key)
            },
            |_| {},
        )
        .unwrap();
    assert_eq!(complete.ready, keys.len());
    drop(cache);
    let mut reopened = Cache::open(root).unwrap();
    let hits = reopened
        .index(
            keys,
            4,
            &Cancel::default(),
            |_| panic!("unexpected cache miss"),
            |_| {},
        )
        .unwrap();
    assert_eq!(hits.ready, keys.len());
}

#[test]
fn concurrent_library_and_index() {
    let Some(dir) = std::env::var_os("SWARM_ROOT") else {
        let dir = tempfile::tempdir().unwrap();
        child(dir.path(), "concurrent_library_and_index", false);
        return;
    };
    let dir = Path::new(&dir);
    let root = dir.join("lib");
    let lib = Library::create(&root, "matrix").unwrap();
    let deleted = support::import_seeded(&lib, dir, 0..8);
    lib.edit(&deleted, &[ImageEdit::Delete]).unwrap();
    let removed: Vec<_> = deleted
        .iter()
        .map(|id| lib.original_path(id).unwrap())
        .collect();
    let keys: Vec<_> = (0..10)
        .map(|i| {
            let path = support::write_png(&dir.join(format!("{i}.png")), 96, 96, i);
            Key {
                image_id: support::import_one(&lib, &path),
                sha: Sha256::digest(std::fs::read(path).unwrap()).into(),
            }
        })
        .collect();
    let paths: Vec<_> = (0..192u8)
        .map(|i| support::write_png(&dir.join(format!("batch/{i}.png")), 64, 64, i))
        .collect();
    let expected: HashSet<_> = keys.iter().map(|key| key.image_id.clone()).collect();
    let lens = lib.take_reference_lens().unwrap();
    let target = &keys[0].image_id;
    let initial = lens.snapshot(target).unwrap();
    let gate = PublicationGate::default();
    lib.use_package_publication_gate(gate.clone());
    let events = lib.events();
    let start = Barrier::new(6);
    thread::scope(|scope| {
        scope.spawn(|| {
            start.wait();
            incremental_index(&lib, &keys, dir);
        });
        scope.spawn(|| {
            start.wait();
            purge(&lib, &deleted);
        });
        scope.spawn(|| {
            start.wait();
            for i in 0..64 {
                let text = format!("revision-{i}");
                lib.edit(std::slice::from_ref(target), &[ImageEdit::SetNote { text }])
                    .unwrap();
            }
        });
        scope.spawn(|| {
            start.wait();
            let mut last = None;
            for _ in 0..128 {
                let mut snapshot = lens.snapshot(target).unwrap();
                if let Some(note) = snapshot.note.take() {
                    let rev = note
                        .strip_prefix("revision-")
                        .unwrap()
                        .parse::<u32>()
                        .unwrap();
                    assert!(rev < 64 && last.is_none_or(|prev| prev <= rev));
                    last = Some(rev);
                } else {
                    assert!(last.is_none());
                }
                assert_eq!(snapshot, initial);
            }
        });
        scope.spawn(|| {
            start.wait();
            let mut previous = expected.clone();
            for _ in 0..64 {
                let live = browse(&lib, BrowseScope::All);
                assert!(previous.is_subset(&live));
                assert!(deleted.iter().all(|id| !live.contains(id)));
                previous = live;
            }
        });
        // Hold publication until preparation has actually touched disk.
        // Cancellation must settle without waiting for the gate to reopen.
        let guard = gate.lock();
        start.wait();
        let task = lib.import(ImportSource { paths });
        let staging = root.join(".staging");
        // Permanent deletion also writes hidden ownership records here.
        let has_import = || {
            std::fs::read_dir(&staging).unwrap().any(|entry| {
                let name = entry.unwrap().file_name();
                !name.to_string_lossy().starts_with('.')
            })
        };
        while !has_import() {
            thread::sleep(Duration::from_millis(1));
        }
        task.cancel();
        loop {
            if let LibraryEvent::TaskFinished { task_id, .. } =
                events.recv_timeout(Duration::from_secs(30)).unwrap()
                && task_id == task.id()
            {
                break;
            }
        }
        let report = task.wait();
        drop(guard);
        assert!(report.cancelled);
        assert!(
            report
                .items
                .iter()
                .all(|item| item.outcome.image_id().is_none())
        );
        assert!(!has_import());
    });
    assert_eq!(browse(&lib, BrowseScope::All), expected);
    drop(lens);
    drop(lib);

    let lib = Library::open(&root).unwrap();
    assert!(lib.recovery().orphans.is_empty());
    assert_eq!(outstanding(&root), (0, 0));
    assert!(removed.iter().all(|path| !path.exists()));

    assert!(browse(&lib, BrowseScope::Trash).is_empty());
    assert_eq!(browse(&lib, BrowseScope::All), expected);
    let lens = lib.take_reference_lens().unwrap();
    assert_eq!(
        lens.snapshot(target).unwrap().note.as_deref(),
        Some("revision-63")
    );
    for id in expected {
        let bytes = std::fs::read(lib.original_path(&id).unwrap()).unwrap();
        assert_eq!(
            lens.snapshot(&id).unwrap().sha256,
            format!("{:x}", Sha256::digest(bytes))
        );
    }
}
