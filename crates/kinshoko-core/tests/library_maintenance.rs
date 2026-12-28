//! Registered library maintenance through real device, database and file boundaries.

use std::path::Path;

use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::{DeviceLibraries, Library, RegisteredLibrary};

fn add(device: &mut DeviceLibraries, path: &Path, name: &str) -> RegisteredLibrary {
    let library = Library::create(&path.join(name), name).unwrap();
    device.add_registration(&library.info().root).unwrap()
}

fn make_old(entry: &RegisteredLibrary) {
    rusqlite::Connection::open(entry.root.join("library.sqlite"))
        .unwrap()
        .execute_batch(
            "DROP TABLE eagle_smart_folder; DROP TABLE smart_folder; PRAGMA user_version=24;",
        )
        .unwrap();
}

#[test]
fn restored_libraries_without_last_opened_offer_upgrade_only_for_old_formats() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "old");
    make_old(&old);
    let current = add(&mut device, dir.path(), "current");
    let disconnected = add(&mut device, dir.path(), "disconnected");
    std::fs::rename(&disconnected.root, dir.path().join("elsewhere")).unwrap();
    drop(device);
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert!(device.restore_last_opened().unwrap().is_none());
    let status = device.registrations();
    let problem = |i: usize| &status[i].unavailable.as_ref().unwrap().kind;
    assert!(
        matches!(problem(0), ErrorKind::LibraryUnavailable { reason, .. }
        if matches!(reason.as_ref(), ErrorKind::OutdatedLibrary))
    );
    assert!(status[1].unavailable.is_none());
    assert!(
        matches!(problem(2), ErrorKind::LibraryUnavailable { reason, .. }
        if matches!(reason.as_ref(), ErrorKind::NotALibrary { .. }))
    );
    assert!(device.read(&current.id).is_ok());
    assert!(device.write(&old.id).is_err());
    assert!(device.read(&old.id).is_err());
}

#[test]
fn restart_and_background_writes_do_not_silently_upgrade_the_last_library() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let last = add(&mut device, dir.path(), "last");
    device.switch(&last.id).unwrap();
    drop(device);
    make_old(&last);
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert!(device.restore_last_opened().unwrap().is_none());
    assert!(device.write(&last.id).is_err());
    assert!(device.register(&last.root).is_err());
    assert!(device.read(&last.id).is_err());
}

#[test]
fn upgrade_is_explicit_preserves_identity_and_keeps_a_standalone_pre_upgrade_copy() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "one");
    let other = add(&mut device, dir.path(), "two");
    let last = add(&mut device, dir.path(), "last");
    device.switch(&last.id).unwrap();
    make_old(&old);
    make_old(&other);
    let backup = device.upgrade_registered(&old).unwrap().unwrap();
    assert_eq!(device.read(&old.id).unwrap().info().id, old.id);
    assert_eq!(device.current().unwrap().info().id, last.id);
    assert!(device.upgrade_registered(&old).unwrap().is_none());
    let before = dir.path().join("before");
    std::fs::create_dir(&before).unwrap();
    std::fs::copy(backup, before.join("library.sqlite")).unwrap();
    assert_eq!(Library::inspect(&before).unwrap().id, old.id);
    assert!(matches!(
        Library::open_read_only(&before, &old.id),
        Err(kinshoko_core::library::Error::OutdatedLibrary)
    ));
    drop(device);
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert_eq!(
        device.restore_last_opened().unwrap().unwrap().info().id,
        last.id
    );
    assert!(device.read(&old.id).is_ok());
    assert!(device.read(&other.id).is_err());
}

#[test]
fn upgrade_rechecks_identity_and_never_offers_to_downgrade_a_newer_library() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let future = add(&mut device, dir.path(), "newer");
    device.switch(&future.id).unwrap();
    drop(device);
    rusqlite::Connection::open(future.root.join("library.sqlite"))
        .unwrap()
        .pragma_update(None, "user_version", 9999)
        .unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert_eq!(
        DeviceLibraries::library_folder(device.libraries(), &future.id).unwrap(),
        future.root
    );
    assert!(device.restore_last_opened().unwrap().is_none());
    assert!(
        matches!(device.registrations()[0].unavailable.as_ref().map(|f| &f.kind),
        Some(ErrorKind::LibraryUnavailable { reason, .. }) if matches!(reason.as_ref(), ErrorKind::NewerLibrary))
    );
    assert!(device.read(&future.id).is_err());
    assert!(device.upgrade_registered(&future).is_err());
    assert!(device.upgrade_and_register(&future).is_err());
    assert_eq!(
        rusqlite::Connection::open(future.root.join("library.sqlite"))
            .unwrap()
            .query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        9999
    );
    let old = add(&mut device, dir.path(), "old");
    let other = add(&mut device, dir.path(), "other");
    make_old(&other);
    std::fs::rename(&old.root, dir.path().join("gone")).unwrap();
    std::fs::rename(&other.root, &old.root).unwrap();
    assert!(device.upgrade_registered(&old).is_err());
    assert!(matches!(
        Library::open_read_only(&old.root, &other.id),
        Err(kinshoko_core::library::Error::OutdatedLibrary)
    ));
}

#[test]
fn a_failed_migration_leaves_a_readable_backup_and_old_schema() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "old");
    make_old(&old);
    rusqlite::Connection::open(old.root.join("library.sqlite"))
        .unwrap()
        .execute_batch("CREATE VIEW smart_folder AS SELECT 1;")
        .unwrap();
    assert!(device.upgrade_registered(&old).is_err());
    assert!(matches!(
        Library::open_read_only(&old.root, &old.id),
        Err(kinshoko_core::library::Error::OutdatedLibrary)
    ));
    assert!(std::fs::read_dir(&old.root).unwrap().flatten().any(|e| {
        e.file_name()
            .to_string_lossy()
            .starts_with("library.before-upgrade-")
    }));
}

#[path = "support/backup_device.rs"]
mod fixture;

#[test]
fn move_switches_only_after_verification_and_preserves_identity_trash_and_save_targets() {
    use kinshoko_core::library::{ImageEdit, SaveDestination};
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "Photos (restored)");
    let writer = device.switch(&source.id).unwrap();
    let images = fixture::import(&writer, &dir.path().join("input"), &[1, 2]);
    writer.edit(&images[1..], &[ImageEdit::Delete]).unwrap();
    writer.create_folder("favorites", None).unwrap();
    drop(writer);
    let destination = SaveDestination {
        library_id: source.id.clone(),
        folder_id: None,
    };
    device.remember_import_destination(&destination).unwrap();
    let parent = dir.path().join("pictures");
    std::fs::create_dir(&parent).unwrap();
    let mut progress = Vec::new();
    let staged = device
        .plan_move(&source, &parent, "Photos")
        .unwrap()
        .stage(None, |done, total| {
            progress.push((done, total));
            true
        })
        .unwrap();
    assert_eq!(device.libraries(), std::slice::from_ref(&source));
    assert!(!parent.join("Photos").exists());
    assert!(matches!(progress.last(),Some((done,total)) if *total > 0 && done == total));
    let moved = device.commit_move(staged).unwrap();
    assert_eq!(moved.root, parent.join("Photos"));
    assert_eq!(moved.id, source.id);
    assert!(Library::inspect(&source.root).is_ok());
    drop(device);
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    assert_eq!(device.libraries(), std::slice::from_ref(&moved));
    assert_eq!(
        device.save_memory().import_destination.as_ref(),
        Some(&destination)
    );
    let writer = device.restore_last_opened().unwrap().unwrap();
    assert_eq!(writer.info().root, moved.root);
    assert_eq!(writer.sidebar().unwrap().folders[0].name, "favorites");
    assert_eq!(
        Library::dependencies_at(&moved.root, &source.id)
            .unwrap()
            .originals
            .len(),
        2
    );
    for before in Library::dependencies_at(&source.root, &source.id)
        .unwrap()
        .originals
    {
        assert_eq!(
            std::fs::read(before.source).unwrap(),
            std::fs::read(moved.root.join(before.file.key)).unwrap()
        );
    }
}

#[test]
fn move_never_silently_drops_edits_after_the_snapshot_or_follows_a_reregistered_path() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "registered");
    let staged = device
        .plan_move(&source, dir.path(), "moved")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    device
        .write(&source.id)
        .unwrap()
        .create_folder("done while copying", None)
        .unwrap();
    assert!(matches!(
        device.commit_move(staged).map_err(ErrorKind::from),
        Err(ErrorKind::LibraryMoveChanged)
    ));
    assert!(!dir.path().join("moved").exists());
    assert_eq!(
        device.read(&source.id).unwrap().sidebar().unwrap().folders[0].name,
        "done while copying"
    );
    let staged = device
        .plan_move(&source, dir.path(), "moved")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    DeviceLibraries::open(dir.path())
        .unwrap()
        .unregister(&source.id)
        .unwrap();
    assert!(device.commit_move(staged).is_err());
    assert!(
        DeviceLibraries::open(dir.path())
            .unwrap()
            .libraries()
            .is_empty()
    );
    assert!(!dir.path().join("moved").exists());
    assert_eq!(Library::inspect(&source.root).unwrap().id, source.id);
}

#[test]
fn move_cancels_and_cleans_up_on_low_space_or_damaged_originals() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "registered");
    let writer = device.write(&source.id).unwrap();
    fixture::import(&writer, &dir.path().join("input"), &[12, 14]);
    let parent = dir.path().join("destination");
    std::fs::create_dir(&parent).unwrap();
    assert!(matches!(
        device
            .plan_move(&source, &parent, "new")
            .map_err(ErrorKind::from),
        Err(ErrorKind::LibraryMoveBusy)
    ));
    drop(writer);
    let mut stage = |free, max| {
        let mut received = 0;
        device
            .plan_move(&source, &parent, "new")
            .unwrap()
            .stage(free, |_, _| {
                received += 1;
                received <= max
            })
            .map_err(ErrorKind::from)
    };
    assert!(matches!(
        stage(None, 1),
        Err(ErrorKind::LibraryMoveCancelled)
    ));
    assert!(matches!(stage(Some(0),10), Err(ErrorKind::FileNoSpace{missing}) if missing > 0));
    let original = &Library::dependencies_at(&source.root, &source.id)
        .unwrap()
        .originals[0]
        .source;
    let bytes = std::fs::read(original).unwrap();
    std::fs::write(original, vec![0; bytes.len()]).unwrap();
    assert!(matches!(
        stage(None, 10),
        Err(ErrorKind::LibraryMoveVerification)
    ));
    std::fs::write(original, bytes).unwrap();
    assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 0);
    assert_eq!(device.libraries(), std::slice::from_ref(&source));
}

#[test]
fn move_refuses_nested_or_taken_targets_even_if_created_after_copy() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "registered");
    let other = add(&mut device, dir.path(), "other");
    for name in [
        "",
        " ..",
        "..",
        "old/child",
        r"..\out",
        "AUX.png",
        "trailing.",
        "a:b",
    ] {
        assert!(
            device.plan_move(&source, dir.path(), name).is_err(),
            "{name}"
        );
    }
    for parent in [&source.root, &other.root, &other.root.join("originals")] {
        assert!(
            device
                .plan_move(&source, parent, "new")
                .unwrap()
                .stage(None, |_, _| true)
                .is_err()
        );
    }
    let staged = device
        .plan_move(&source, dir.path(), "new")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    let target = dir.path().join("new");
    std::fs::create_dir(&target).unwrap();
    assert!(device.commit_move(staged).is_err());
    assert_eq!(std::fs::read_dir(&target).unwrap().count(), 0);
    assert_eq!(device.read(&source.id).unwrap().info().root, source.root);
}

#[test]
fn move_refuses_a_linked_source_even_if_the_external_image_has_the_right_hash() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "registered");
    fixture::import(
        &device.write(&source.id).unwrap(),
        &dir.path().join("in"),
        &[7],
    );
    let originals = source.root.join("originals");
    let external = dir.path().join("outside");
    std::fs::rename(&originals, &external).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&external, &originals).unwrap();
    #[cfg(windows)]
    {
        // Junctions work without enabling Developer Mode or elevating the test process.
        assert!(std::process::Command::new("powershell.exe")
            .args(["-NoProfile","-NonInteractive","-Command",
                "New-Item -ItemType Junction -Path $env:LINK -Target $env:EXTERNAL -ErrorAction Stop | Out-Null"])
            .env("LINK",&originals).env("EXTERNAL",&external)
            .status().unwrap().success());
    }
    assert!(matches!(
        device
            .plan_move(&source, dir.path(), "new")
            .unwrap()
            .stage(None, |_, _| true)
            .map_err(ErrorKind::from),
        Err(ErrorKind::LibraryMoveVerification)
    ));
    assert!(!dir.path().join("new").exists());
}

#[test]
fn manually_opening_an_old_library_requires_confirmation_and_checks_the_confirmed_id() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "from disk");
    device.unregister(&old.id).unwrap();
    make_old(&old);
    assert!(device.register(&old.root).is_err());
    assert!(device.libraries().is_empty());
    let mut stale = old.clone();
    stale.id = "a different library".into();
    assert!(device.upgrade_and_register(&stale).is_err());
    assert!(device.libraries().is_empty());
    let (opened, backup) = device.upgrade_and_register(&old).unwrap();
    assert_eq!(opened.info().id, old.id);
    assert!(backup.unwrap().is_file());
    assert_eq!(device.libraries(), std::slice::from_ref(&old));
}

#[test]
fn move_reports_taken_names_separately_from_nesting_or_registry_write_failure() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let source = add(&mut device, dir.path(), "source");
    let target = dir.path().join("new");
    std::fs::create_dir(&target).unwrap();
    let error = device
        .plan_move(&source, dir.path(), "new")
        .unwrap()
        .stage(None, |_, _| true)
        .err()
        .unwrap();
    assert_eq!(
        serde_json::to_value(ErrorKind::from(error)).unwrap()["code"],
        "libraryMoveOccupied"
    );
    let staged = device
        .plan_move(&source, dir.path(), "copy")
        .unwrap()
        .stage(None, |_, _| true)
        .unwrap();
    std::fs::create_dir(dir.path().join("device.json.tmp")).unwrap();
    let error = device.commit_move(staged).unwrap_err();
    assert_eq!(
        serde_json::to_value(ErrorKind::from(error)).unwrap()["code"],
        "libraryMoveNotSwitched"
    );
    assert_eq!(device.libraries(), std::slice::from_ref(&source));
    assert_eq!(
        DeviceLibraries::open(dir.path()).unwrap().libraries(),
        std::slice::from_ref(&source)
    );
    assert_eq!(
        Library::inspect(&dir.path().join("copy")).unwrap().id,
        source.id
    );
    assert!(Library::inspect(&source.root).is_ok());
}

#[test]
fn upgrade_includes_uncheckpointed_edits_and_does_not_rewind_after_an_open_retry() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "wal");
    make_old(&old);
    let source = rusqlite::Connection::open(old.root.join("library.sqlite")).unwrap();
    source.execute_batch("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE library SET name='edited in WAL';").unwrap();
    assert!(
        old.root
            .join("library.sqlite-wal")
            .metadata()
            .unwrap()
            .len()
            > 0
    );
    let backup = device.upgrade_registered(&old).unwrap().unwrap();
    let conn =
        rusqlite::Connection::open_with_flags(backup, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .unwrap();
    assert_eq!(
        conn.query_row("SELECT name FROM library", [], |row| row
            .get::<_, String>(0))
            .unwrap(),
        "edited in WAL"
    );
    assert_eq!(
        conn.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
            .unwrap(),
        24
    );
    assert!(device.upgrade_registered(&old).unwrap().is_none());
    assert_eq!(device.read(&old.id).unwrap().info().name, "edited in WAL");
}

#[test]
fn inconsistent_pre_upgrade_copy_stops_before_any_schema_change() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let old = add(&mut device, dir.path(), "old");
    make_old(&old);
    let db = old.root.join("library.sqlite");
    rusqlite::Connection::open(&db)
        .unwrap()
        .execute_batch(
            "CREATE TABLE test_damage (value INT NOT NULL CHECK(value > 0));
             PRAGMA ignore_check_constraints=ON; INSERT INTO test_damage VALUES (-1);",
        )
        .unwrap();
    assert!(matches!(
        device.upgrade_registered(&old).map_err(ErrorKind::from),
        Err(ErrorKind::LibraryUpgradeVerification)
    ));
    let version: i64 = rusqlite::Connection::open(db)
        .unwrap()
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap();
    assert_eq!(version, 24);
    assert!(
        std::fs::read_dir(&old.root)
            .unwrap()
            .flatten()
            .all(|entry| !entry
                .file_name()
                .to_string_lossy()
                .contains("before-upgrade"))
    );
}

#[test]
fn cancelling_a_busy_package_snapshot_releases_the_database_and_cleans_up() {
    use kinshoko_core::backup::{
        BackupError, BackupSources, PackageExport, ScopeSelection, Stamp, compute_scope,
        export_backup_package,
    };
    use kinshoko_core::package::{PackageError, VolumeLimits};
    use kinshoko_core::reference_groups::ReferenceGroups;

    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let entry = add(&mut device, dir.path(), "source");
    let db = entry.root.join("library.sqlite");
    let lock = rusqlite::Connection::open(&db).unwrap();
    lock.pragma_update(None, "journal_mode", "DELETE").unwrap();
    let libraries = std::slice::from_ref(&entry);
    let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
    let scope = compute_scope(libraries, &[], &ScopeSelection::All);
    let export = PackageExport {
        scope: &scope,
        sources: &BackupSources {
            libraries,
            groups: &groups,
        },
        catalog: None,
        settings: None,
        at: Stamp::new(1_791_158_400_000, 0),
        volume: VolumeLimits::default(),
    };
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("backup.ksk");
    std::fs::write(&file, b"previous").unwrap();
    // Acquire the lock after identity checks, just before the first backup step.
    let locked_at = std::cell::OnceCell::new();
    let cancel = || {
        if !lock.is_autocommit() {
            return true;
        }
        if out.path().read_dir().unwrap().any(|item| {
            item.unwrap()
                .path()
                .join("libraries")
                .join(&entry.id)
                .join("library.sqlite")
                .exists()
        }) {
            lock.execute_batch("BEGIN EXCLUSIVE").unwrap();
            locked_at.set(std::time::Instant::now()).unwrap();
        }
        false
    };
    let result = export_backup_package(&export, &file, &cancel, &mut |_| {});
    assert!(matches!(
        result,
        Err(BackupError::Package(PackageError::Cancelled))
    ));
    assert!(locked_at.get().unwrap().elapsed() < std::time::Duration::from_secs(3));
    assert_eq!(out.path().read_dir().unwrap().count(), 1);
    assert_eq!(std::fs::read(&file).unwrap(), b"previous");
    lock.execute_batch("ROLLBACK").unwrap();
    drop(lock);
    assert!(!Library::open(&entry.root).unwrap().originals_leased());
    export_backup_package(&export, &file, &|| false, &mut |_| {}).unwrap();
}
