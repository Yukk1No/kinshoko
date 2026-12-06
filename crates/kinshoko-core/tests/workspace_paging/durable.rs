use super::*;

#[test]
fn a_filter_covering_every_live_source_reuses_the_wall_only_until_a_source_stops_matching() {
    use kinshoko_core::search::{Condition, ConditionTree, Term};
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let shared = files(dir.path(), &[&a, &b], 10);
    let trashed = files(dir.path(), &[&a, &b], 20);
    a.finish_tagging(
        &FactSource::model("test"),
        &trashed[0],
        TaggingOutcome::BadImage("test".into()),
    )
    .unwrap();
    a.edit(&trashed[..1], &[ImageEdit::Delete]).unwrap();
    let hidden = files(dir.path(), &[&a, &b], 30);
    b.set_safe_mode(false);
    b.edit(
        &hidden[1..],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut wall = Workspace::open(&app).unwrap();
    let base = WorkspaceQuery {
        limit: 10,
        stack_sets: true,
        ..query()
    };
    let ordinary = wall.browse(&device, &mut catalog, &base, true).unwrap();
    let built = wall.browse_builds();
    let q = WorkspaceQuery {
        conditions: ConditionTree {
            conditions: vec![Condition {
                any: vec![Term::TaggingUnfinished],
                negate: true,
            }],
        },
        ..base
    };
    let filtered = wall.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(ordinary.cards.len(), 2);
    assert_eq!(filtered.cards, ordinary.cards);
    let surviving = filtered
        .cards
        .iter()
        .find(|c| c.image_id == trashed[1])
        .unwrap();
    assert_eq!(surviving.library_id, b.info().id);
    let deleted = surviving.sources.iter().find(|s| s.deleted).unwrap();
    assert_eq!(deleted.library_id, a.info().id);
    assert!(!deleted.matches);
    let complete_builds = wall.browse_builds();
    a.finish_tagging(
        &FactSource::model("test"),
        &shared[0],
        TaggingOutcome::BadImage("test".into()),
    )
    .unwrap();
    let partial = wall.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(partial.cards.len(), 2);
    let card = partial
        .cards
        .iter()
        .find(|c| c.image_id == shared[1])
        .unwrap();
    assert_eq!(card.sources.len(), 2);
    assert_eq!(card.library_id, b.info().id);
    assert!(
        card.sources
            .iter()
            .all(|s| s.matches == (s.library_id == b.info().id))
    );
    assert_eq!(
        complete_builds, built,
        "the verified full-membership filter rebuilt the ordinary order"
    );
    assert_eq!(wall.browse_builds(), complete_builds + 1);
}

#[test]
fn a_reopened_wall_reuses_the_global_order_and_rechecks_every_source() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let shared = files(dir.path(), &[&a, &b], 10);
    files(dir.path(), &[&a], 20);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let q = WorkspaceQuery {
        stack_sets: true,
        limit: 15,
        ..query()
    };
    let browse = |catalog: &mut TagCatalog| {
        let mut workspace = Workspace::open(&app).unwrap();
        let page = workspace.browse(&device, catalog, &q, true).unwrap();
        (page.cards, workspace.browse_builds())
    };
    let (cards, builds) = browse(&mut catalog);
    assert_eq!(cards.len(), 2);
    assert_eq!(builds, 1);
    assert_eq!(browse(&mut catalog), (cards, 0));
    // Two restored copies can have identical numeric revisions and different ratings.
    let mut db = rusqlite::Connection::open(b.info().root.join("library.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    let revision: i64 = tx
        .query_row("SELECT value FROM list_revision", [], |r| r.get(0))
        .unwrap();
    tx.execute(
        "UPDATE image SET rating_manual='explicit' WHERE id=?1",
        [&shared[1]],
    )
    .unwrap();
    tx.execute("UPDATE list_revision SET value=?1", [revision])
        .unwrap();
    tx.commit().unwrap();
    let (visible, builds) = browse(&mut catalog);
    assert_eq!(builds, 1);
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0].sources.len(), 1);
    // Damaged derived data must never expose the shared identity or change source order.
    rusqlite::Connection::open(app.join("workspace.sqlite"))
        .unwrap()
        .execute("UPDATE wall_index SET payload=x'5B5D'", [])
        .unwrap();
    assert_eq!(browse(&mut catalog), (visible.clone(), 1));
    // Valid JSON with the correct shape and a stale checksum in the order slot alone.
    let db = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    assert_eq!(
        db.execute(
            "UPDATE wall_index SET payload=CAST('[[],{}]' AS BLOB) WHERE slot=4",
            []
        )
        .unwrap(),
        1
    );
    assert_eq!(browse(&mut catalog), (visible, 1));
}

#[test]
fn verified_live_facts_repair_damaged_bytes_before_the_next_disconnect() {
    reconnect_repairs_inventory(false);
}

#[test]
fn the_same_workspace_repairs_facts_after_a_failed_offline_read() {
    reconnect_repairs_inventory(true);
}

fn reconnect_repairs_inventory(keep_workspace: bool) {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let root = dir.path().join("lib");
    let away = dir.path().join("away");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&root, "A").unwrap();
    files(dir.path(), &[&library], 12);
    let id = library.info().id.clone();
    drop(library);
    drop(device);
    let device = DeviceLibraries::open(&app).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = || {
        if !keep_workspace {
            workspace = Workspace::open(&app).unwrap();
        }
        let result = workspace.browse(&device, &mut catalog, &query(), true);
        // Release OS file handles so the removable source can be moved on Windows.
        workspace.release_readers();
        result
    };
    assert_eq!(browse().unwrap().total, 1);
    let db = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    let (original, proof): (String, String) = db
        .query_row(
            "SELECT images,digest FROM provider_facts JOIN wall_inventory_proof USING(library_id)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    db.execute("UPDATE provider_facts SET images='[]'", [])
        .unwrap();
    db.execute(
        "INSERT INTO wall_inventory_proof VALUES (?1,?2)",
        (&id, proof),
    )
    .unwrap();
    std::fs::rename(&root, &away).unwrap();
    assert!(browse().is_err());
    std::fs::rename(&away, &root).unwrap();
    assert_eq!(browse().unwrap().total, 1);
    std::fs::rename(&root, &away).unwrap();
    assert_eq!(browse().unwrap().total, 0);
    let repaired: String = db
        .query_row("SELECT images FROM provider_facts", [], |r| r.get(0))
        .unwrap();
    assert_eq!(repaired, original);
}

#[test]
fn one_devices_older_registration_cannot_prune_a_newer_devices_facts() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut first = DeviceLibraries::open(&app).unwrap();
    let l = first.create(&dir.path().join("l"), "L").unwrap();
    let image = files(dir.path(), &[&l], 12).remove(0);
    let mut preference_writer = DeviceLibraries::open(&app).unwrap();
    let gate = std::sync::Arc::default();
    let mut warm = Workspace::open_with_gate(&app, std::sync::Arc::clone(&gate)).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    assert_eq!(
        warm.browse(&first, &mut catalog, &query(), true)
            .unwrap()
            .total,
        1
    );
    let mut second = DeviceLibraries::open(&app).unwrap();
    let x = second.create(&dir.path().join("x"), "X").unwrap();
    let duplicate = files(dir.path(), &[&x], 12);
    x.set_safe_mode(false);
    x.edit(
        &duplicate,
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut latest = Workspace::open(&app).unwrap();
    assert_eq!(
        latest
            .browse(&second, &mut catalog, &query(), true)
            .unwrap()
            .total,
        0
    );
    let mut cold = Workspace::open(&app).unwrap();
    let destination = kinshoko_core::library::SaveDestination {
        library_id: l.info().id.clone(),
        folder_id: None,
    };
    preference_writer
        .remember_import_destination(&destination)
        .unwrap();
    let after_preference = cold
        .browse(&preference_writer, &mut catalog, &query(), true)
        .unwrap();
    let durable = DeviceLibraries::open(&app).unwrap();
    assert_eq!(durable.save_memory().import_destination, Some(destination));
    assert!(
        durable
            .libraries()
            .iter()
            .any(|entry| entry.id == x.info().id)
    );
    let older_read = cold.browse(&first, &mut catalog, &query(), true);
    let db = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    let facts: i64 = db.query_row(
        "SELECT COUNT(*) FROM provider_facts JOIN wall_inventory_proof USING(library_id) WHERE library_id=?1",
        [&x.info().id], |r| r.get(0),
    ).unwrap();
    assert_eq!(facts, 1);
    assert_eq!(after_preference.total, 0);
    assert!(older_read.is_err());
    assert!(
        gate.authorize(&l.info().id, &image, true, first.safe_mode_scope())
            .is_none()
    );
    assert!(warm.browse(&first, &mut catalog, &query(), true).is_err());
    drop(x);
    drop(second);
    drop(latest);
    drop(cold);
    std::fs::rename(dir.path().join("x"), dir.path().join("offline-x")).unwrap();
    let current = DeviceLibraries::open(&app).unwrap();
    let page = Workspace::open(&app)
        .unwrap()
        .browse(&current, &mut catalog, &query(), true)
        .unwrap();
    assert_eq!(page.total, 0);
    assert_eq!(
        page.status
            .libraries
            .iter()
            .filter(|source| source.unavailable.is_some())
            .count(),
        1
    );
}

fn derived_failure(sql: &str) {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let visible = files(dir.path(), &[&library], 12).remove(0);
    let hidden = files(dir.path(), &[&library], 14);
    library.set_safe_mode(false);
    library
        .edit(
            &hidden,
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let db = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    db.execute_batch(sql).unwrap();
    let page = workspace
        .browse(&device, &mut catalog, &query(), true)
        .unwrap();
    assert_eq!(page.cards.len(), 1);
    assert_eq!(page.total, 1);
    assert_eq!(page.cards[0].image_id, visible);
    assert_eq!(page.cards[0].sources[0].library_id, library.info().id);
}

#[test]
fn a_failed_visibility_cache_write_still_returns_verified_cards() {
    derived_failure(
        "CREATE TRIGGER fail BEFORE INSERT ON wall_index WHEN NEW.slot=0 BEGIN SELECT RAISE(ABORT,'derived write'); END;",
    );
}

#[test]
fn a_failed_order_cache_write_still_returns_sorted_cards() {
    derived_failure(
        "CREATE TRIGGER fail BEFORE INSERT ON wall_index WHEN NEW.slot<>0 BEGIN SELECT RAISE(ABORT,'derived write'); END;",
    );
}

#[test]
fn a_failed_cache_prune_still_returns_verified_cards() {
    derived_failure(
        "INSERT INTO wall_index VALUES(0,'old',x'00',x'00'); CREATE TRIGGER fail BEFORE DELETE ON wall_index BEGIN SELECT RAISE(ABORT,'derived prune'); END;",
    );
}

#[test]
fn a_failed_required_proof_rolls_back_every_provider_and_reports_the_error() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    device.create(&dir.path().join("a"), "A").unwrap();
    device.create(&dir.path().join("b"), "B").unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let db = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TRIGGER fail BEFORE INSERT ON wall_inventory_proof
         WHEN (SELECT COUNT(*) FROM provider_facts)=2
         BEGIN SELECT RAISE(ABORT,'required proof'); END;",
    )
    .unwrap();
    let error = workspace
        .browse(&device, &mut catalog, &query(), true)
        .unwrap_err();
    assert!(matches!(
        error,
        kinshoko_core::tag_catalog::CatalogError::Storage(_)
    ));
    let counts: (i64, i64) = db.query_row(
        "SELECT (SELECT COUNT(*) FROM provider_facts), (SELECT COUNT(*) FROM wall_inventory_proof)",
        [], |r| Ok((r.get(0)?, r.get(1)?)),
    ).unwrap();
    assert_eq!(counts, (0, 0));
}

#[test]
fn a_legacy_fact_writer_invalidates_proofs_on_insert_update_and_delete() {
    let dir = tempfile::tempdir().unwrap();
    let _workspace = Workspace::open(dir.path()).unwrap();
    let db = rusqlite::Connection::open(dir.path().join("workspace.sqlite")).unwrap();
    for change in [
        "INSERT INTO provider_facts VALUES('legacy','[]')",
        "UPDATE provider_facts SET images='[]' WHERE library_id='legacy'",
        "INSERT OR REPLACE INTO provider_facts VALUES('legacy','[]')",
        "DELETE FROM provider_facts WHERE library_id='legacy'",
    ] {
        let tx = db.unchecked_transaction().unwrap();
        tx.execute(
            "INSERT INTO wall_inventory_proof VALUES('legacy','old')",
            [],
        )
        .unwrap();
        tx.execute(change, []).unwrap();
        tx.commit().unwrap();
        let remaining: i64 = db
            .query_row("SELECT COUNT(*) FROM wall_inventory_proof", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(remaining, 0, "{change}");
    }
}
