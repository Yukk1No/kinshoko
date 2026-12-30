use super::*;

mod delta;
mod filters;
mod tags;
use crate::library::{ContentRating, ImageEdit, ImportSource};
use image::{Rgba, RgbaImage};

fn ordinary() -> WorkspaceQuery {
    WorkspaceQuery {
        scope: Default::default(),
        conditions: Default::default(),
        limit: 10,
        cursor: None,
        known_placeholders: vec![],
        stack_sets: false,
        ..Default::default()
    }
}

fn import_tile(dir: &std::path::Path, library: &crate::Library) -> String {
    let path = dir.join("tile.png");
    RgbaImage::from_pixel(2, 2, Rgba([10, 20, 30, 255]))
        .save(&path)
        .unwrap();
    library
        .import(ImportSource { paths: vec![path] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

#[test]
fn independent_live_inventories_overlap_and_both_can_veto_the_shared_image() {
    use std::sync::{Condvar, Mutex};
    use std::time::Duration;

    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    import_tile(dir.path(), &a);
    let image = import_tile(dir.path(), &b);
    b.set_safe_mode(false);
    b.edit(
        &[image],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let entered = Mutex::new(0);
    let progress = Condvar::new();
    let missing_peer = std::sync::atomic::AtomicBool::new(false);
    workspace
        .build_snapshot(
            &device,
            &mut catalog,
            || {
                let mut count = entered.lock().unwrap();
                *count += 1;
                progress.notify_all();
                let (count, _) = progress
                    .wait_timeout_while(count, Duration::from_secs(5), |n| *n < 2)
                    .unwrap();
                if *count < 2 {
                    missing_peer.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            },
            || {},
        )
        .unwrap();
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &ordinary(), true)
            .unwrap()
            .total,
        0
    );
    assert_eq!(*entered.lock().unwrap(), 2);
    assert!(
        !missing_peer.load(std::sync::atomic::Ordering::Relaxed),
        "one live inventory waited alone"
    );
}

#[test]
fn a_failed_peer_read_never_publishes_the_other_library_alone() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    import_tile(dir.path(), &a);
    import_tile(dir.path(), &b);
    let peer = [a.info(), b.info()]
        .into_iter()
        .max_by_key(|info| info.id.clone())
        .unwrap();
    let peer_db = peer.root.join(crate::library::DB_FILE);
    let caller = std::thread::current().id();
    let faulted = std::sync::atomic::AtomicBool::new(false);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let result = workspace.build_snapshot(
        &device,
        &mut catalog,
        || {
            if std::thread::current().id() != caller {
                // The provider was online during discovery. Its inventory SELECT now fails on the worker.
                rusqlite::Connection::open(&peer_db)
                    .unwrap()
                    .execute("ALTER TABLE image_source RENAME TO unavailable_source", [])
                    .unwrap();
                faulted.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        },
        || {},
    );
    assert!(faulted.load(std::sync::atomic::Ordering::Relaxed));
    assert!(
        matches!(result, Err(CatalogError::Library(Error::Db(ref e))) if e.to_string().contains("image_source"))
    );
    assert!(workspace.cache.is_none());
    for table in ["provider_facts", "wall_inventory_proof"] {
        let count: i64 = workspace
            .conn
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0, "{table}");
    }
}

#[test]
fn a_refused_peer_thread_runs_both_halves_once_on_the_caller() {
    let caller = std::thread::current().id();
    let visits = std::cell::RefCell::new(Vec::new());
    let read = |position| {
        visits
            .borrow_mut()
            .push((position, std::thread::current().id()));
        Ok(vec![(position, Inventory::Offline)])
    };
    let refused = std::io::ErrorKind::WouldBlock.into();
    let rows = finish_live_reads(Err(refused), || read(0), || read(1)).unwrap();
    assert_eq!(visits.into_inner(), [(0, caller), (1, caller)]);
    assert_eq!(
        rows.into_iter()
            .map(|(position, _)| position)
            .collect::<Vec<_>>(),
        [0, 1]
    );
}

#[test]
fn a_rejected_snapshot_preserves_the_newer_committed_inventory() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let image = import_tile(dir.path(), &library);
    let mut older = Workspace::open(&app).unwrap();
    let mut newer = Workspace::open(&app).unwrap();
    let mut first_catalog = TagCatalog::open(&app).unwrap();
    let mut second_catalog = TagCatalog::open(&app).unwrap();
    let stale = older.build_snapshot(
        &device,
        &mut first_catalog,
        || {},
        || {
            library.set_safe_mode(false);
            library
                .edit(
                    std::slice::from_ref(&image),
                    &[ImageEdit::SetRating {
                        rating: ContentRating::Explicit,
                    }],
                )
                .unwrap();
            newer.status(&device, &mut second_catalog, true).unwrap();
        },
    );
    assert!(matches!(
        stale,
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    let (saved, _) = wall_index::offline(&older.conn, &library.info().id).unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].effective_rating(), Some(ContentRating::Explicit));
}

#[test]
fn registration_is_rechecked_when_a_staged_inventory_acquires_the_workspace_writer() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut first = DeviceLibraries::open(&app).unwrap();
    let l = first.create(&dir.path().join("l"), "L").unwrap();
    import_tile(dir.path(), &l);
    let mut second = DeviceLibraries::open(&app).unwrap();
    let mut older = Workspace::open(&app).unwrap();
    let mut newer = Workspace::open(&app).unwrap();
    let mut first_catalog = TagCatalog::open(&app).unwrap();
    let mut second_catalog = TagCatalog::open(&app).unwrap();
    let result = older.build_snapshot(
        &first,
        &mut first_catalog,
        || {},
        || {
            let x = second.create(&dir.path().join("x"), "X").unwrap();
            import_tile(dir.path(), &x);
            newer.status(&second, &mut second_catalog, true).unwrap();
        },
    );
    let committed: i64 = older
        .conn
        .query_row(
            "SELECT COUNT(*) FROM provider_facts JOIN wall_inventory_proof USING(library_id)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(committed, 2);
    assert!(matches!(
        result,
        Err(CatalogError::Library(Error::CursorExpired))
    ));
}

#[test]
fn an_empty_filter_on_a_restored_wall_leaves_the_source_map_unbuilt() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let image = import_tile(dir.path(), &library);
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let mut q = ordinary();
    Workspace::open(dir.path())
        .unwrap()
        .browse(&device, &mut catalog, &q, true)
        .unwrap();
    let mut reopened = Workspace::open(dir.path()).unwrap();
    let first = reopened.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(first.cards[0].image_id, image);
    assert_eq!(reopened.browse_builds(), 0);
    assert!(reopened.cache.as_ref().unwrap().by_sha256.get().is_none());
    q.conditions.conditions.push(Condition {
        negate: false,
        any: vec![Term::Text {
            text: "no-matching-label".into(),
            tags: vec![],
            similar: vec![],
            ratings: vec![],
        }],
    });
    let result = reopened.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(result.total, 0);
    assert!(reopened.cache.as_ref().unwrap().by_sha256.get().is_none());
}

#[test]
fn image_access_and_image_read_recheck_peer_seals_after_a_hot_hit() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let id = import_tile(dir.path(), &a);
    let copy = import_tile(dir.path(), &b);
    let mut w = Workspace::open(dir.path()).unwrap();
    let mut c = TagCatalog::open(dir.path()).unwrap();
    let mode = crate::safe_mode::SafeModeState::default();
    let first = w.snapshot(&device, &mut c).unwrap();
    let hash = first.identity(&a.info().id, &id).unwrap();
    let target = |library: &crate::Library, image: &str| WorkspaceSourceTarget {
        library_id: library.info().id.clone(),
        image_id: image.to_owned(),
        content_id: hash.clone(),
    };
    let targets = [target(&b, &copy), target(&a, &id), target(&a, "missing")];
    let read = |w: &mut Workspace, c: &mut TagCatalog, safe| {
        w.visible_originals(&device, c, &targets, safe)
            .unwrap()
            .into_iter()
            .map(|v| v.is_some_and(|v| v.as_requested))
            .collect::<Vec<_>>()
    };
    assert_eq!(read(&mut w, &mut c, true), [true, true, false]);
    assert!(std::sync::Arc::ptr_eq(&first, w.cache.as_ref().unwrap()));
    b.set_safe_mode(false);
    b.edit(
        &[copy],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    assert_eq!(read(&mut w, &mut c, true), [false; 3]);
    assert_ne!(
        first.status.revision,
        w.cache.as_ref().unwrap().status.revision
    );
    assert_eq!(read(&mut w, &mut c, false), [true, true, false]);
    assert!(matches!(
        w.image_detail(&device, &mut c, &mode, &a.info().id, &id),
        Err(CatalogError::Library(Error::UnknownImage))
    ));
    assert!(matches!(
        w.selection_overview(&device, &mut c, &mode, &a.info().id, &[id], "en"),
        Err(CatalogError::Library(Error::UnknownImage))
    ));
}
