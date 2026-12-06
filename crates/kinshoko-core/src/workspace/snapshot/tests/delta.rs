//! Deltas match full reads; the sealed set is an OR over every source (#147 S7-a).
use super::*;
use crate::library::{FactSource, RatingFact, TagEdit, TagNamespace, TagRef};

fn import_shade(dir: &std::path::Path, library: &crate::Library, shade: u8) -> String {
    let path = dir.join(format!("shade-{shade}.png"));
    RgbaImage::from_pixel(3, 2, Rgba([shade, 40, 50, 255]))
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

/// A writer outside the application, as an older version or another tool would be. Foreign keys
/// are off so a test can remove an image without the tables a provider never reads.
fn raw(library: &crate::Library) -> rusqlite::Connection {
    let conn =
        rusqlite::Connection::open(library.info().root.join(crate::library::DB_FILE)).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=OFF").unwrap();
    conn
}

/// Every fact a provider image carries; tags and folders are compared as sets.
fn inventory<'a>(
    images: impl IntoIterator<Item = &'a ProviderImage>,
) -> Vec<(String, Vec<String>, Vec<String>)> {
    images
        .into_iter()
        .map(|image| {
            let mut tags: Vec<_> = image.tags.iter().cloned().collect();
            tags.sort();
            let mut folders = image.folders.clone();
            folders.sort();
            (serde_json::to_string(image).unwrap(), tags, folders)
        })
        .collect()
}

fn provider<'a>(snapshot: &'a Snapshot, library: &crate::Library) -> &'a std::sync::Arc<Provider> {
    snapshot
        .providers
        .iter()
        .find(|p| p.registration.library.id == library.info().id)
        .unwrap()
}

/// Refresh after a change to `library` and compare everything derived from its inventory with
/// a full read: rows, veto counts, stored groups, stored facts and the sealed set.
/// Returns the snapshot and whether the inventory was patched from the change log.
fn refreshed(
    workspace: &mut Workspace,
    device: &DeviceLibraries,
    catalog: &mut TagCatalog,
    library: &crate::Library,
) -> (std::sync::Arc<Snapshot>, bool) {
    // Some writers below do not advance the list revision themselves.
    raw(library)
        .execute("UPDATE list_revision SET value=value+1", [])
        .unwrap();
    let before = workspace.snapshot_patches();
    let snapshot = workspace.snapshot(device, catalog).unwrap();
    let patched = workspace.snapshot_patches() == before + 1;
    let current = provider(&snapshot, library);
    let full = library.provider_snapshot().unwrap();
    assert_eq!(inventory(&current.images), inventory(&full.images));
    assert_eq!(current.veto, Veto::of(&full.images));
    // A library without a complete change log has nothing for a delta to continue.
    assert_eq!(current.live.is_some(), full.cursor.is_some());
    if let Some(live) = &current.live {
        assert_eq!(
            live.chunks,
            wall_index::Chunks::all(&Images::new(full.images.clone()))
                .unwrap()
                .chunks
        );
    }
    let (saved, proof) = wall_index::offline(&workspace.conn, &library.info().id).unwrap();
    assert_eq!(
        serde_json::to_string(&saved).unwrap(),
        serde_json::to_string(&full.images).unwrap()
    );
    assert_eq!(proof, current.inventory_digest);
    let sealed: BTreeSet<String> = snapshot
        .providers
        .iter()
        .flat_map(|p| &p.images)
        .filter(|i| {
            i.effective_rating()
                .is_some_and(|r| snapshot.scope.covers(r))
        })
        .map(|i| i.sha256.clone())
        .collect();
    assert_eq!(snapshot.adult.all(), sealed);
    let mut expected = BTreeMap::<&str, Vec<(usize, usize)>>::new();
    for (p, provider) in snapshot.providers.iter().enumerate() {
        for (i, image) in provider.images.iter().enumerate() {
            expected.entry(&image.sha256).or_default().push((p, i));
        }
    }
    for (sha, sources) in expected {
        assert_eq!(snapshot.by_sha256().get(sha), Some(&sources));
    }
    (snapshot, patched)
}

fn sha(snapshot: &Snapshot, library: &crate::Library, image: &str) -> String {
    provider(snapshot, library)
        .images
        .iter()
        .find(|i| i.id == image)
        .unwrap()
        .sha256
        .clone()
}

#[test]
fn a_patched_inventory_matches_a_full_read_after_every_kind_of_change() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let a = import_shade(dir.path(), &library, 1);
    let b = import_shade(dir.path(), &library, 2);
    let c = import_shade(dir.path(), &library, 3);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    workspace.snapshot(&device, &mut catalog).unwrap();
    assert_eq!(workspace.snapshot_patches(), 0);
    let step = |name: &str, workspace: &mut Workspace, catalog: &mut TagCatalog| {
        let (snapshot, patched) = refreshed(workspace, &device, catalog, &library);
        assert!(patched, "{name}: read in full instead of patched");
        snapshot
    };

    let d = import_shade(dir.path(), &library, 4);
    step("import", &mut workspace, &mut catalog);

    library.set_safe_mode(false);
    library
        .edit(
            std::slice::from_ref(&a),
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let rated = step("manual rating", &mut workspace, &mut catalog);
    let sealed = sha(&rated, &library, &a);
    assert!(rated.adult.contains(&sealed));

    let folder = library.create_folder("F", None).unwrap();
    library
        .edit(
            &[b.clone(), c.clone()],
            &[ImageEdit::AddToFolder { folder_id: folder }],
        )
        .unwrap();
    step("folder", &mut workspace, &mut catalog);

    library
        .edit(std::slice::from_ref(&c), &[ImageEdit::Delete])
        .unwrap();
    step("trash", &mut workspace, &mut catalog);

    library
        .edit_tags(
            std::slice::from_ref(&b),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "sky".into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
    let tagged = step("tag decision", &mut workspace, &mut catalog);
    assert_eq!(
        provider(&tagged, &library)
            .images
            .iter()
            .find(|i| i.id == b)
            .unwrap()
            .tags
            .iter()
            .count(),
        1
    );

    library
        .replace_source_rating(
            &FactSource::model("m"),
            &d,
            Some(RatingFact {
                rating: ContentRating::Questionable,
                score: None,
            }),
        )
        .unwrap();
    let suggested = step("source rating", &mut workspace, &mut catalog);
    assert!(suggested.adult.contains(&sha(&suggested, &library, &d)));

    let db = raw(&library);
    db.execute(
        "INSERT INTO image_source(image_id,source,location,recorded_at,url)
         VALUES (?1,'web','https://www.pixiv.net/artworks/42',0,'https://www.pixiv.net/artworks/42')",
        [&d],
    )
    .unwrap();
    let linked = step("source link", &mut workspace, &mut catalog);
    assert!(
        provider(&linked, &library)
            .images
            .iter()
            .any(|i| i.id == d && i.set.is_some())
    );

    db.execute(
        "UPDATE image SET original_name='renamed_p1.png' WHERE id=?1",
        [&d],
    )
    .unwrap();
    step("rename", &mut workspace, &mut catalog);

    db.execute_batch(&format!(
        "DELETE FROM folder_member WHERE image_id='{a}';
         DELETE FROM image_source WHERE image_id='{a}';
         DELETE FROM tag_fact WHERE image_id='{a}';
         DELETE FROM tag_decision WHERE image_id='{a}';
         DELETE FROM rating_fact WHERE image_id='{a}';
         DELETE FROM image WHERE id='{a}';"
    ))
    .unwrap();
    let removed = step("hard delete", &mut workspace, &mut catalog);
    assert!(!removed.adult.contains(&sealed));
    assert_eq!(provider(&removed, &library).images.len(), 3);
}

#[test]
fn a_rating_edit_shares_the_unchanged_sequence_bucket_with_the_previous_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("library"), "A").unwrap();
    let old = import_shade(dir.path(), &library, 1);
    let db = raw(&library);
    let changed = import_shade(dir.path(), &library, 2);
    db.execute("UPDATE image SET seq=2048 WHERE id=?1", [&changed])
        .unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let before = workspace.snapshot(&device, &mut catalog).unwrap();
    let images = &provider(&before, &library).images;
    let key = wall_index::bucket(images.by_id(&old).unwrap().seq);
    assert_ne!(key, wall_index::bucket(images.by_id(&changed).unwrap().seq));
    library
        .edit(
            &[changed],
            &[ImageEdit::SetRating {
                rating: ContentRating::General,
            }],
        )
        .unwrap();
    let (after, patched) = refreshed(&mut workspace, &device, &mut catalog, &library);
    assert!(patched);
    assert!(std::ptr::eq(
        images.group(key),
        provider(&after, &library).images.group(key)
    ));
}

#[test]
fn a_change_in_one_library_reseals_the_same_bytes_in_an_unchanged_library() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let in_a = import_tile(dir.path(), &a);
    let in_b = import_tile(dir.path(), &b);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let first = workspace.snapshot(&device, &mut catalog).unwrap();
    let shared = sha(&first, &a, &in_a);
    assert_eq!(shared, sha(&first, &b, &in_b));
    assert!(first.adult.all().is_empty());
    let open = |workspace: &Workspace| {
        matches!(
            workspace
                .gate
                .authorize(&a.info().id, &in_a, true, device.safe_mode_scope()),
            Some(Ok(_))
        )
    };
    assert!(open(&workspace));

    b.set_safe_mode(false);
    b.edit(
        std::slice::from_ref(&in_b),
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let (sealed, patched) = refreshed(&mut workspace, &device, &mut catalog, &b);
    assert!(patched);
    assert!(std::sync::Arc::ptr_eq(
        provider(&first, &a),
        provider(&sealed, &a)
    ));
    assert!(sealed.adult.contains(&shared));
    assert!(!open(&workspace));
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &ordinary(), true)
            .unwrap()
            .total,
        0
    );

    b.edit(std::slice::from_ref(&in_b), &[ImageEdit::RevertRating])
        .unwrap();
    let (reopened, patched) = refreshed(&mut workspace, &device, &mut catalog, &b);
    assert!(patched);
    assert!(reopened.adult.all().is_empty());
    assert!(open(&workspace));
}

#[test]
fn after_a_restart_an_offline_library_stays_sealed_by_another_offline_library() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let in_a = import_tile(dir.path(), &a);
    let in_b = import_tile(dir.path(), &b);
    b.set_safe_mode(false);
    b.edit(
        std::slice::from_ref(&in_b),
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let shared = {
        let mut workspace = Workspace::open(&app).unwrap();
        let snapshot = workspace.snapshot(&device, &mut catalog).unwrap();
        let shared = sha(&snapshot, &a, &in_a);
        assert!(snapshot.adult.contains(&shared));
        let root: String = workspace
            .conn
            .query_row(
                "SELECT images FROM provider_facts WHERE library_id=?1",
                [&b.info().id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(root.starts_with('{'), "{root}");
        shared
    };
    drop(a);
    drop(b);
    drop(device);
    std::fs::rename(dir.path().join("a"), dir.path().join("away-a")).unwrap();
    std::fs::rename(dir.path().join("b"), dir.path().join("away-b")).unwrap();

    let device = DeviceLibraries::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let snapshot = workspace.snapshot(&device, &mut catalog).unwrap();
    assert_eq!(snapshot.providers.len(), 2);
    assert!(
        snapshot
            .providers
            .iter()
            .all(|p| p.registration.unavailable.is_some())
    );
    assert!(snapshot.adult.contains(&shared));
}

#[test]
fn newer_offline_facts_expire_a_pending_page_and_unrelated_writes_keep_its_generation() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let root = dir.path().join("b");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&root, "B").unwrap();
    import_tile(dir.path(), &a);
    import_tile(dir.path(), &b);
    let id = b.info().id.clone();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    workspace.status(&device, &mut catalog, true).unwrap();
    workspace.release_readers();
    drop(b);
    drop(a);
    drop(device);
    std::fs::rename(root, dir.path().join("offline")).unwrap();
    let device = DeviceLibraries::open(&app).unwrap();
    let before = workspace.snapshot(&device, &mut catalog).unwrap();
    let pending = workspace
        .browse_rows(&device, &mut catalog, &ordinary(), true)
        .unwrap();
    let writer = rusqlite::Connection::open(app.join("workspace.sqlite")).unwrap();
    writer
        .execute("UPDATE snapshot_generation SET seq=seq+1", [])
        .unwrap();
    let confirmed = workspace.snapshot(&device, &mut catalog).unwrap();
    assert_eq!(before.generation, confirmed.generation);

    let (mut facts, _) = wall_index::offline(&writer, &id).unwrap();
    facts[0].rating = Some(ContentRating::Explicit);
    // A writer that stores a whole inventory publishes the newly sealed copy.
    writer
        .execute(
            "UPDATE provider_facts SET images=?1 WHERE library_id=?2",
            params![serde_json::to_string(&facts).unwrap(), id],
        )
        .unwrap();
    assert!(matches!(
        workspace.confirm(&device, &mut catalog, pending),
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &ordinary(), true)
            .unwrap()
            .total,
        0
    );
}

#[test]
fn a_damaged_fact_group_fails_closed_offline_and_the_next_live_read_repairs_it() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    import_tile(dir.path(), &library);
    let id = library.info().id.clone();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    workspace.snapshot(&device, &mut catalog).unwrap();
    let damaged = workspace
        .conn
        .execute("UPDATE provider_fact_chunk SET payload=x'5B5D'", [])
        .unwrap();
    assert_eq!(damaged, 1);
    assert!(wall_index::offline(&workspace.conn, &id).is_err());

    let mut reopened = Workspace::open(dir.path()).unwrap();
    reopened.snapshot(&device, &mut catalog).unwrap();
    let (saved, _) = wall_index::offline(&reopened.conn, &id).unwrap();
    assert_eq!(saved.len(), 1);
}

#[test]
fn a_log_that_cannot_vouch_for_the_cursor_falls_back_to_a_full_read() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let first = import_shade(dir.path(), &library, 1);
    import_shade(dir.path(), &library, 2);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    workspace.snapshot(&device, &mut catalog).unwrap();
    library.set_safe_mode(false);
    let mut shade = 10;
    let mut change = |workspace: &mut Workspace, catalog: &mut TagCatalog| {
        shade += 1;
        import_shade(dir.path(), &library, shade);
        refreshed(workspace, &device, catalog, &library).1
    };
    assert!(change(&mut workspace, &mut catalog));

    // A restored copy that took another branch reaches the same seq with other rows.
    raw(&library)
        .execute("UPDATE provider_change SET nonce=~nonce", [])
        .unwrap();
    assert!(!change(&mut workspace, &mut catalog));
    assert!(change(&mut workspace, &mut catalog));

    // Rows trimmed past the cursor.
    raw(&library)
        .execute(
            "DELETE FROM provider_change WHERE seq < (SELECT max(seq) FROM provider_change)",
            [],
        )
        .unwrap();
    import_shade(dir.path(), &library, 90);
    raw(&library)
        .execute(
            "DELETE FROM provider_change WHERE seq < (SELECT max(seq) FROM provider_change)",
            [],
        )
        .unwrap();
    assert!(!refreshed(&mut workspace, &device, &mut catalog, &library).1);

    // A barrier, written when a lost trigger is reinstalled.
    raw(&library)
        .execute("INSERT INTO provider_change(image_id) VALUES (NULL)", [])
        .unwrap();
    assert!(!change(&mut workspace, &mut catalog));

    // An older writer's file without one of the triggers.
    raw(&library)
        .execute_batch("DROP TRIGGER provider_change_image_update")
        .unwrap();
    library
        .edit(
            std::slice::from_ref(&first),
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    assert!(!refreshed(&mut workspace, &device, &mut catalog, &library).1);
}

#[test]
fn a_reopened_reader_starts_again_from_a_full_read() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    import_shade(dir.path(), &library, 1);
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    workspace.snapshot(&device, &mut catalog).unwrap();
    import_shade(dir.path(), &library, 2);
    workspace.release_readers();
    assert!(!refreshed(&mut workspace, &device, &mut catalog, &library).1);
    import_shade(dir.path(), &library, 3);
    assert!(refreshed(&mut workspace, &device, &mut catalog, &library).1);
}
