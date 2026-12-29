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
fn a_reopened_source_can_seal_a_warm_wall_at_the_same_revisions() {
    reopen_rated_copy(false);
}

#[test]
fn a_reopened_source_can_seal_the_wall_when_another_library_changes() {
    reopen_rated_copy(true);
}

// The list counter is internal. Only observe it, never reset either revision.
fn revisions(library: &Library) -> (i64, i64) {
    let db = rusqlite::Connection::open_with_flags(
        library.info().root.join("library.sqlite"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let list = db
        .query_row("SELECT value FROM list_revision", [], |r| r.get(0))
        .unwrap();
    (list, library.vocabulary_revision().unwrap())
}

fn reopen_rated_copy(change_a: bool) {
    use kinshoko_core::library::Error;
    use kinshoko_core::tag_catalog::CatalogError;

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let shared = files(dir.path(), &[&a, &b], 10);
    let control = files(dir.path(), &[&a], 20);
    let extra = files(dir.path(), &[&b], 30);
    let aid = a.info().id;
    let source = device.libraries().last().unwrap().clone();
    assert_eq!(source.id, b.info().id);
    drop((a, b));

    // Moving leaves two complete copies (ADR 0023). Each crosses the safe-mode
    // threshold once, on opposite images, so both vocabulary revisions advance.
    // Trash the B-only image in both copies to keep it off the live wall.
    let staged = device
        .plan_move(&source, dir.path(), "moved")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    let moved = device.commit_move(staged).unwrap();
    let rate = |library: &Library, ids: &[String], rating| {
        library.set_safe_mode(false);
        let edit = ImageEdit::SetRating { rating };
        library.edit(ids, &[edit]).unwrap();
    };
    let copy = device.switch(&moved.id).unwrap();
    rate(&copy, &shared[1..], ContentRating::Explicit);
    rate(&copy, &extra, ContentRating::General);
    copy.edit(&extra, &[ImageEdit::Delete]).unwrap();
    drop(copy);
    let original = device.register(&source.root).unwrap();
    rate(&original, &shared[1..], ContentRating::General);
    rate(&original, &extra, ContentRating::Explicit);
    original.edit(&extra, &[ImageEdit::Delete]).unwrap();
    drop(original);
    let check_b = |device: &DeviceLibraries, rating| {
        assert!(device.libraries().contains(&source));
        let b = device.read(&source.id).unwrap();
        b.set_safe_mode(false);
        assert_eq!(b.image(&shared[1]).unwrap().rating.manual, Some(rating));
        revisions(&b)
    };
    let before = check_b(&device, ContentRating::General);
    let other = revisions(&device.read(&aid).unwrap());
    let mut catalog = TagCatalog::open(&app).unwrap();
    let gate = std::sync::Arc::default();
    let mut wall = Workspace::open_with_gate(&app, std::sync::Arc::clone(&gate)).unwrap();
    let q = WorkspaceQuery {
        limit: 10,
        ..query()
    };
    let scope = device.safe_mode_scope();
    let access = |id: &str| gate.authorize(&aid, id, true, scope);
    let warm = wall.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(warm.total, 2);
    assert!(warm.cards.iter().any(|card| card.sources.len() == 2));
    assert!(matches!(access(&shared[0]), Some(Ok(_))));
    let builds = wall.browse_builds();
    let pending = wall.browse_rows(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(wall.browse_builds(), builds);

    // Switching releases the held readers. The move alone changes the registered path.
    // Simulate an external drive swap or manual folder replacement before the next browse.
    let a = device.switch(&aid).unwrap();
    wall.release_readers();
    assert!(access(&shared[0]).is_none());
    std::fs::rename(&source.root, dir.path().join("away")).unwrap();
    std::fs::rename(&moved.root, &source.root).unwrap();
    assert_eq!(check_b(&device, ContentRating::Explicit), before);
    if change_a {
        rate(&a, &control, ContentRating::General);
    }
    assert_eq!(revisions(&a) != other, change_a);

    // Capture the first safe browse and its grant before any other snapshot request.
    let page = wall.browse(&device, &mut catalog, &q, true).unwrap();
    let grants = || {
        let vetoed = matches!(access(&shared[0]), Some(Err(Error::UnknownImage)));
        let allowed = matches!(access(&control[0]), Some(Ok(_)));
        (vetoed, allowed)
    };
    let first_gate = grants();
    let adult = |workspace: &mut Workspace, catalog: &mut TagCatalog| {
        workspace
            .card(&device, catalog, &aid, &shared[0], false)
            .unwrap()
            .adult
    };
    let reopened = (adult(&mut wall, &mut catalog), page.total, page.cards);
    let retry = wall.browse(&device, &mut catalog, &q, true).unwrap();
    let repeated = (adult(&mut wall, &mut catalog), retry.total, retry.cards);
    let retry_gate = grants();
    let expired = matches!(
        wall.confirm(&device, &mut catalog, pending),
        Err(CatalogError::Library(Error::CursorExpired))
    );

    // A fresh workspace can rewrite the durable inventory. Consult it last.
    let mut cold = Workspace::open(&app).unwrap();
    let page = cold.browse(&device, &mut catalog, &q, true).unwrap();
    let fresh = (adult(&mut cold, &mut catalog), page.total, page.cards);
    assert!(fresh.0);
    assert_eq!(fresh.1, 1);
    assert_eq!(fresh.2[0].image_id, control[0]);
    assert_eq!(
        (reopened.0, reopened.1, first_gate, retry_gate, expired),
        (fresh.0, fresh.1, (true, true), (true, true), true),
        "change_a={change_a}: adult, total, (shared veto, control grant) twice, page expired"
    );
    assert_eq!(reopened, fresh);
    assert_eq!(repeated, fresh);

    // Putting the original copy back must also lift the veto at the same revisions.
    drop(cold);
    wall.release_readers();
    std::fs::rename(&source.root, &moved.root).unwrap();
    std::fs::rename(dir.path().join("away"), &source.root).unwrap();
    assert_eq!(check_b(&device, ContentRating::General), before);
    let restored = wall.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(restored.cards, warm.cards);
    assert!(matches!(access(&shared[0]), Some(Ok(_))));
}

#[test]
fn a_late_folder_page_cannot_replace_newer_results_after_reopening_the_same_library() {
    use kinshoko_core::WorkspaceSession;
    use kinshoko_core::library::{SafeMode, TagTranslations};
    use kinshoko_core::search::CatalogSearch;
    use kinshoko_core::session::WorkspaceLensError;
    use kinshoko_core::workspace::PendingPage;
    use kinshoko_core::workspace::selection::SelectionSeed;

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&root.join("lib"), "L").unwrap();
    let ids = [11, 22, 33, 44, 55, 66].map(|v| files(root, &[&library], v).remove(0));
    let index = |id: &str| ids.iter().position(|i| i == id).unwrap();
    let x = library.create_folder("X", None).unwrap();
    let y = library.create_folder("Y", None).unwrap();
    let source = device.libraries()[0].clone();
    drop(library);

    // Both copies have the same ordered originals. Only folder membership differs.
    let staged = device
        .plan_move(&source, root, "copy")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    let moved = device.commit_move(staged).unwrap();
    assert_eq!(moved.id, source.id);
    let seed = |library: &Library, start: usize| {
        for (folder_id, i) in [(x.clone(), start), (y.clone(), 2 - start)] {
            let edit = ImageEdit::AddToFolder { folder_id };
            library.edit(&ids[i..i + 2], &[edit]).unwrap();
        }
        revisions(library)
    };
    let rev = seed(&device.switch(&moved.id).unwrap(), 2);
    assert_eq!(seed(&device.register(&source.root).unwrap(), 0), rev);
    assert!(device.libraries().contains(&source));
    drop(device);

    let open = || {
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let safe = SafeMode::new(true, Default::default());
        WorkspaceSession::new(app.clone(), safe, search)
    };
    let folder = |id| WorkspaceQuery {
        scope: WorkspaceScope::Library {
            library_id: source.id.clone(),
            scope: BrowseScope::FolderTree { id },
        },
        ..query()
    };
    let (x, y) = (folder(x), folder(y));
    let session = open();
    let read = |q: &WorkspaceQuery| {
        session
            .browse(true, q, PendingPage::fill_placeholders)
            .unwrap()
    };
    let first = read(&x);
    assert_eq!(index(&first.cards[0].image_id), 1);
    let mut old_x = x.clone();
    old_x.cursor = Some(first.next_cursor.unwrap());

    // Pause the old Y outside the locks. Simulate a drive swap, then publish
    // both new folders before the older request gets to confirm its page.
    let mut attempts = 0;
    let mut newer = None;
    let late = session
        .browse(true, &y, |pending, gate| {
            pending.fill_placeholders(gate);
            attempts += 1;
            if attempts == 1 {
                session.release_readers();
                std::fs::rename(&source.root, root.join("away")).unwrap();
                std::fs::rename(&moved.root, &source.root).unwrap();
                assert_eq!(index(&read(&x).cards[0].image_id), 3);
                assert_eq!(index(&read(&y).cards[0].image_id), 1);
                newer = Some(session.browse_packed(true, &y).unwrap());
            }
        })
        .unwrap();

    assert_eq!(late.total, 2);
    let mut next = y.clone();
    next.cursor = Some(late.next_cursor.unwrap());
    let grant = session.grant();
    let selection = session
        .freeze_selection_from(grant, &next, SelectionSeed::All)
        .unwrap();
    let frozen = session
        .resolve_for_action(grant, selection.handle, None, 10, |chunk| {
            chunk
                .targets
                .iter()
                .map(|target| index(&target.image_id))
                .collect::<Vec<_>>()
        })
        .unwrap();
    let pages = [
        index(&late.cards[0].image_id),
        index(&read(&next).cards[0].image_id),
    ];
    let json: serde_json::Value =
        serde_json::from_str(&session.browse_json(true, &y).unwrap().1).unwrap();
    let hot = index(json["cards"][0]["imageId"].as_str().unwrap());
    let packed_ok = session.browse_packed(true, &y).unwrap() == newer.unwrap();
    let expired = |q: &WorkspaceQuery| {
        matches!(
            session.browse(true, q, PendingPage::fill_placeholders),
            Err(WorkspaceLensError::CursorExpired)
        )
    };
    let old_x_expired = expired(&old_x);

    // A fresh session may update durable facts. Consult it after all warm reads.
    let all_y = WorkspaceQuery { limit: 2, ..y };
    let fresh = open()
        .browse(true, &all_y, PendingPage::fill_placeholders)
        .unwrap();
    let expected: Vec<_> = fresh.cards.iter().map(|c| index(&c.image_id)).collect();
    assert_eq!(expected, [1, 0]);

    // Another workspace publishing must not invalidate this reader's continuation.
    assert_eq!(index(&read(&next).cards[0].image_id), pages[1]);
    // Returning to the original copy must not resurrect its old cursor.
    session.release_readers();
    std::fs::rename(&source.root, &moved.root).unwrap();
    std::fs::rename(root.join("away"), &source.root).unwrap();
    assert_eq!(read(&x).cards[0].image_id, ids[1]);
    let stale = (old_x_expired, expired(&old_x), expired(&next));
    assert_eq!(
        (attempts, pages, frozen, hot, packed_ok, stale),
        (2, [1, 0], expected, 1, true, (true, true, true)),
        "rev={rev:?}: attempts, Y pages, frozen targets, JSON first, packed unchanged, expired (X on B, X on A again, Y on A)"
    );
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
