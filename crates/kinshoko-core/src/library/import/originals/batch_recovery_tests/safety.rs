use super::*;
use crate::library::{DB_FILE, ImageEdit};
use crate::reference_groups::ReferenceGroups;

fn interrupted() -> (tempfile::TempDir, PathBuf, [PathBuf; 3], PathBuf) {
    interrupted_at(1)
}

fn interrupted_at(hit: usize) -> (tempfile::TempDir, PathBuf, [PathBuf; 3], PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let paths = write_inputs(&root);
    let library = Library::create(&root, "batch").unwrap();
    import_one(&library, &paths[0]);
    drop(library);
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, hit);
    let original = first_pending_original(&root);
    assert_eq!(
        std::fs::read(&original).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
    (temp, root, paths, original)
}

fn first_pending_original(root: &Path) -> PathBuf {
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    let rel: String = db
        .query_row(
            "SELECT rel_path FROM import_pending ORDER BY rowid LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    root.join(rel)
}

fn import_one(library: &Library, path: &Path) -> String {
    library
        .import(ImportSource {
            paths: vec![path.to_owned()],
        })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

fn delete(library: &Library, id: String) {
    let groups = ReferenceGroups::open(&library.info().root.with_file_name("groups")).unwrap();
    let ids = [id];
    library.edit(&ids, &[ImageEdit::Delete]).unwrap();
    let preview = library.preview_permanent_delete(&ids, &groups).unwrap();
    library
        .permanent_delete(&ids, &preview.token, &groups)
        .unwrap();
}

fn block_second_stage(root: &Path) {
    let staged = std::fs::read_dir(root.join(STAGING_DIR))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    std::fs::remove_file(&staged).unwrap();
    std::fs::create_dir(&staged).unwrap();
    assert!(matches!(Library::open(root), Err(Error::Io(_))));
    std::fs::remove_dir(staged).unwrap();
}

fn reject_delete(root: &Path, table: &str, condition: &str) {
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    db.execute_batch(&format!(
        "CREATE TRIGGER reject_cleanup BEFORE DELETE ON {table}
        WHEN {condition} BEGIN SELECT RAISE(ABORT,'rejected cleanup'); END;"
    ))
    .unwrap();
    assert!(
        matches!(Library::open(root), Err(Error::Db(e)) if e.to_string() == "rejected cleanup")
    );
    db.execute_batch("DROP TRIGGER reject_cleanup").unwrap();
}

fn check_replacement(fail: impl Fn(&Path)) {
    for same in [false, true] {
        let (_temp, root, paths, target) = interrupted();
        fail(&root);
        assert!(!target.exists());
        let bytes = std::fs::read(&paths[if same { 1 } else { 2 }]).unwrap();
        std::fs::remove_file(&paths[1]).unwrap();
        std::fs::write(&target, &bytes).unwrap();
        let reopened = Library::open(&root).unwrap();
        assert_eq!(reopened.recovery().interrupted, paths[1..]);
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
        assert_eq!(
            reopened.recovery().orphans,
            [target.strip_prefix(&root).unwrap()]
        );
        assert_eq!(
            std::fs::read_dir(root.join(STAGING_DIR)).unwrap().count(),
            0
        );
    }
}

#[test]
fn staging_failure_never_replays_a_completed_withdrawal() {
    check_replacement(block_second_stage);
}

#[test]
fn rejected_delete_never_replays_a_completed_withdrawal() {
    check_replacement(|root| {
        reject_delete(
            root,
            "import_pending",
            "(SELECT count(*) FROM import_pending)=1",
        )
    });
}

#[test]
fn crashing_during_withdrawal_never_replays_it() {
    check_replacement(|root| crash_batch(root, "recovery_after_withdrawal", 1));
}

#[test]
fn rejected_permanent_cleanup_preserves_paths_and_both_replacements() {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let paths = write_inputs(&root);
    let writer = Library::create(&root, "batch").unwrap();
    let id = import_one(&writer, &paths[0]);
    let old = writer.original_path(&id).unwrap();
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
    let target = first_pending_original(&root);
    let lease =
        Library::snapshot_at(&root, &writer.info().id, &root.with_file_name("snapshot")).unwrap();
    delete(&writer, id);
    assert!(old.exists() && target.exists());
    drop((writer, lease));
    reject_delete(&root, "original_removal", "1");
    assert!(!target.exists() && !old.exists());
    std::fs::copy(&paths[0], &old).unwrap();
    std::fs::copy(&paths[1], &target).unwrap();
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert_eq!(
        std::fs::read(old).unwrap(),
        std::fs::read(&paths[0]).unwrap()
    );
    assert_eq!(
        std::fs::read(target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
}

#[test]
fn a_lease_defers_cleanup_until_release() {
    let (_temp, root, paths, target) = interrupted();
    let lease = Library::snapshot_at(
        &root,
        &Library::inspect(&root).unwrap().id,
        &root.with_file_name("snapshot"),
    )
    .unwrap();
    let opened = Library::open(&root).unwrap();
    assert_eq!(opened.recovery().interrupted, paths[1..]);
    assert_eq!(
        std::fs::read(&target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
    opened
        .acknowledge_recovery(opened.recovery().receipt_id.as_deref().unwrap())
        .unwrap();
    drop((lease, opened));
    let again = Library::open(&root).unwrap();
    assert!(!target.exists());
    assert!(again.recovery().interrupted.is_empty());
}

#[test]
fn a_lease_keeps_the_publisher_proof_when_a_batch_reuses_its_original() {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let paths = write_inputs(&root);
    std::fs::copy(&paths[1], &paths[2]).unwrap();
    let writer = Library::create(&root, "batch").unwrap();
    import_one(&writer, &paths[0]);
    let lease =
        Library::snapshot_at(&root, &writer.info().id, &temp.path().join("snapshot")).unwrap();
    drop(writer);

    // Both intents precede publication. Only the first stage becomes the original.
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 2);
    let target = first_pending_original(&root);
    let opened = Library::open(&root).unwrap();
    assert_eq!(opened.recovery().interrupted, paths[1..]);
    assert_eq!(
        std::fs::read(&target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
    drop((opened, lease));

    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert!(
        !target.exists(),
        "the reused stage displaced the publisher's proof"
    );
    assert!(reopened.recovery().orphans.is_empty());
}

#[test]
fn an_old_report_cannot_recreate_deleted_content_but_manual_import_can() {
    let (_temp, root, paths, target) = interrupted();
    let library = Library::open(&root).unwrap();
    let retry = library.recovery().interrupted.clone();
    let id = import_one(&library, &paths[1]);
    delete(&library, id);
    assert!(!target.exists());
    let options =
        serde_json::from_str(r#"{"recoveryRetry":true,"eagleDeletedContent":"skipDeleted"}"#)
            .unwrap();
    let result = library
        .import_with_options(ImportSource { paths: retry }, options)
        .wait();
    assert_eq!(result.items[0].outcome, ImportOutcome::SkippedDeleted);
    assert!(matches!(
        result.items[1].outcome,
        ImportOutcome::Imported { .. }
    ));
    drop(library);
    let again = Library::open(&root).unwrap();
    assert!(!target.exists());
    assert_eq!(again.sidebar().unwrap().all, 2);
    import_one(&again, &paths[1]);
    assert_eq!(again.sidebar().unwrap().all, 3);
    assert_eq!(
        std::fs::read(target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
}

#[test]
fn a_stale_acknowledgement_cannot_consume_the_next_openings_paths() {
    let (_temp, root, paths, target) = interrupted();
    let opened = Library::open(&root).unwrap();
    let stale = opened.recovery().receipt_id.clone().unwrap();
    drop(opened);
    assert!(!target.exists());
    std::fs::copy(&paths[1], &target).unwrap();
    let other = Library::open(&root).unwrap();
    other.acknowledge_recovery(&stale).unwrap();
    drop(other);
    let again = Library::open(&root).unwrap();
    assert_eq!(again.recovery().interrupted, paths[1..]);
    assert_eq!(
        std::fs::read(target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
}

#[test]
fn another_writers_reuse_survives_a_failed_reconciliation() {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let paths = write_inputs(&root);
    let writer = Library::create(&root, "batch").unwrap();
    import_one(&writer, &paths[0]);
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
    let kept = import_one(&writer, &paths[1]);
    block_second_stage(&root);
    drop(writer);
    let again = Library::open(&root).unwrap();
    assert_eq!(
        std::fs::read(again.original_path(&kept).unwrap()).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
    assert!(again.recovery().interrupted.contains(&paths[2]));
    assert!(again.recovery().orphans.is_empty());
}

fn withdrawn_with_open_writer() -> (tempfile::TempDir, Library, [PathBuf; 3], PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let paths = write_inputs(&root);
    let writer = Library::create(&root, "batch").unwrap();
    import_one(&writer, &paths[0]);
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
    let target = first_pending_original(&root);
    block_second_stage(&root);
    assert!(!target.exists());
    (temp, writer, paths, target)
}

#[test]
fn successful_republication_can_be_deleted_before_the_next_open() {
    let (_temp, writer, paths, target) = withdrawn_with_open_writer();
    let id = import_one(&writer, &paths[1]);
    assert!(target.exists());
    delete(&writer, id);
    assert!(!target.exists());
    let reopened = Library::open(&writer.info().root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[2..]);
}

#[test]
fn rejected_settlement_keeps_the_witness_and_blocks_publication() {
    let (_temp, writer, paths, target) = withdrawn_with_open_writer();
    let root = writer.info().root;
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    db.execute_batch(
        "CREATE TRIGGER reject_settlement BEFORE UPDATE OF rel_path ON import_pending
         BEGIN SELECT RAISE(ABORT,'settlement rejected'); END;",
    )
    .unwrap();
    let report = writer
        .import(ImportSource {
            paths: vec![paths[1].clone()],
        })
        .wait();
    assert!(matches!(
        &report.items[0].outcome,
        ImportOutcome::ReadFailed { reason } if reason.to_string().contains("settlement rejected")
    ));
    assert!(!target.exists());
    db.execute_batch("DROP TRIGGER reject_settlement").unwrap();
    let bytes = std::fs::read(&paths[1]).unwrap();
    std::fs::rename(&paths[1], &target).unwrap();
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert_eq!(std::fs::read(target).unwrap(), bytes);
}

#[test]
fn failed_republication_cannot_rearm_an_older_withdrawal() {
    let (_temp, writer, paths, target) = withdrawn_with_open_writer();
    let root = writer.info().root;
    let bytes = std::fs::read(&paths[1]).unwrap();
    std::fs::copy(&paths[1], &target).unwrap();
    reject_middle_image(&writer);
    let report = writer
        .import(ImportSource {
            paths: vec![paths[1].clone()],
        })
        .wait();
    assert!(matches!(
        &report.items[0].outcome,
        ImportOutcome::ReadFailed { reason } if reason.to_string().contains("middle item rejected")
    ));
    std::fs::remove_file(&paths[1]).unwrap();
    drop(writer);
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert_eq!(std::fs::read(target).unwrap(), bytes);
}

#[test]
fn a_never_published_intent_cannot_claim_a_later_copy() {
    let (_temp, root, paths, _) = interrupted();
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    let rel: String = db
        .query_row(
            "SELECT rel_path FROM import_pending ORDER BY rowid DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let target = root.join(rel);
    std::fs::create_dir_all(target.parent().unwrap()).unwrap();
    std::fs::rename(&paths[2], &target).unwrap();
    let library = Library::open(&root).unwrap();
    assert_eq!(library.recovery().interrupted, paths[1..]);
    assert!(target.exists());
}

#[test]
fn a_delete_after_preparation_still_blocks_recovery_at_commit() {
    let (_temp, root, paths, target) = interrupted();
    let library = Library::open(&root).unwrap();
    let id = import_one(&library, &paths[1]);
    let context = ImportContext {
        destination: SaveDestination {
            library_id: library.info().id,
            folder_id: None,
        },
        task_created_images: Arc::default(),
        decoding: Mutex::new(()),
        cancel: None,
        placement: None,
        subfolders: Arc::default(),
    };
    let options = serde_json::from_str(r#"{"recoveryRetry":true}"#).unwrap();
    let item = prepare_file(&library.inner, &paths[1], options, &context);
    delete(&library, id);
    let result = complete_batch(&library.inner, vec![item]);
    assert_eq!(result[0].0, ImportOutcome::SkippedDeleted);
    assert!(!target.exists());
}

#[test]
fn rejected_acknowledgement_redelivers_all_paths_but_cannot_rearm_cleanup() {
    let (_temp, root, paths, target) = interrupted();
    let library = Library::open(&root).unwrap();
    let receipt = library.recovery().receipt_id.as_deref().unwrap();
    std::fs::rename(&paths[1], &target).unwrap();
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    db.execute_batch(
        "CREATE TRIGGER reject_ack BEFORE DELETE ON import_pending
        WHEN (SELECT count(*) FROM import_pending)=1
        BEGIN SELECT RAISE(ABORT,'ack rejected'); END;",
    )
    .unwrap();
    assert!(library.acknowledge_recovery(receipt).is_err());
    db.execute_batch("DROP TRIGGER reject_ack").unwrap();
    drop(library);
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert!(target.exists());
    let receipt = reopened.recovery().receipt_id.as_deref().unwrap();
    reopened.acknowledge_recovery(receipt).unwrap();
    reopened.acknowledge_recovery(receipt).unwrap();
    drop(reopened);
    assert!(
        Library::open(&root)
            .unwrap()
            .recovery()
            .interrupted
            .is_empty()
    );
    assert!(target.exists());
}

#[test]
fn a_blocked_second_original_does_not_rearm_the_first() {
    let (_temp, root, paths, first) = interrupted_at(2);
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    let rel: String = db
        .query_row(
            "SELECT rel_path FROM import_pending ORDER BY rowid DESC LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let second = root.join(rel);
    let held = root.with_file_name("held");
    std::fs::rename(&second, &held).unwrap();
    std::fs::create_dir(&second).unwrap();
    assert!(matches!(Library::open(&root), Err(Error::Io(_))));
    assert!(!first.exists());
    std::fs::rename(&paths[1], &first).unwrap();
    std::fs::remove_dir(&second).unwrap();
    std::fs::rename(held, &second).unwrap();
    let again = Library::open(&root).unwrap();
    assert_eq!(again.recovery().interrupted, paths[1..]);
    assert!(first.exists());
    assert!(!second.exists());
}

#[test]
fn ownership_crash_before_verifying_detached_file_never_replays_the_public_name() {
    check_replacement(|root| crash_batch(root, "recovery_after_detach", 1));
}

#[test]
fn repeated_withdrawals_do_not_reuse_a_tunneled_name_across_generations() {
    let (_temp, root, paths, target) = interrupted();
    let detach = || {
        crash_batch(&root, "recovery_after_detach", 1);
        assert!(!target.exists());
        let files = std::fs::read_dir(target.parent().unwrap()).unwrap();
        files
            .map(|item| item.unwrap().path())
            .find(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with(".withdrawing-")
            })
            .unwrap()
    };
    let first = detach();
    let reopened = Library::open(&root).unwrap();
    assert!(reopened.recovery().orphans.is_empty());
    assert!(!first.exists());
    drop(reopened);

    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
    assert_eq!(
        std::fs::read(&target).unwrap(),
        std::fs::read(&paths[1]).unwrap()
    );
    let second = detach();
    assert_ne!(
        first, second,
        "NTFS can restore a previous name's creation time"
    );
    let reopened = Library::open(&root).unwrap();
    assert!(reopened.recovery().orphans.is_empty());
    assert!(!second.exists());
}

#[test]
fn ownership_republication_after_detach_settles_both_generations() {
    let temp = tempfile::tempdir().unwrap();
    let root = std::path::absolute(temp.path().join("library")).unwrap();
    let writer = Library::create(&root, "batch").unwrap();
    let paths = write_inputs(&root);
    import_one(&writer, &paths[0]);
    crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
    let target = first_pending_original(&root);
    crash_batch(&root, "recovery_after_detach", 1);
    let id = import_one(&writer, &paths[1]);
    assert!(target.is_file());
    delete(&writer, id);
    assert!(!target.exists());
    let opened = Library::open(&root).unwrap();
    assert!(opened.recovery().orphans.is_empty());
    assert_eq!(opened.recovery().interrupted, paths[2..]);
}

#[test]
fn ownership_legacy_intent_without_a_file_id_keeps_the_original_for_review() {
    let (_temp, root, paths, target) = interrupted();
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    db.execute(
        "UPDATE import_pending SET id='legacy' WHERE rowid=(SELECT min(rowid) FROM import_pending)",
        [],
    )
    .unwrap();
    std::fs::remove_file(&paths[1]).unwrap();
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert!(target.is_file());
    assert_eq!(
        reopened.recovery().orphans,
        [target.strip_prefix(&root).unwrap()]
    );
}

#[test]
fn ownership_failed_first_withdrawal_preserves_identical_replacement() {
    let (_temp, root, paths, target) = interrupted();
    let bytes = std::fs::read(&target).unwrap();
    std::fs::remove_file(&target).unwrap();
    std::fs::create_dir(&target).unwrap();
    assert!(matches!(Library::open(&root), Err(Error::Io(_))));
    std::fs::remove_dir(&target).unwrap();
    std::fs::rename(&paths[1], &target).unwrap();
    let reopened = Library::open(&root).unwrap();
    assert_eq!(reopened.recovery().interrupted, paths[1..]);
    assert_eq!(std::fs::read(&target).unwrap(), bytes);
    assert_eq!(
        reopened.recovery().orphans,
        [target.strip_prefix(&root).unwrap()]
    );
}

#[test]
fn ownership_replacement_after_hash_is_never_unlinked() {
    let (_temp, root, paths, target) = interrupted();
    let source = paths[1].clone();
    let public = target.clone();
    let bytes = std::fs::read(&source).unwrap();
    fault::once("before_withdrawal", move || {
        std::fs::remove_file(&public).unwrap();
        std::fs::rename(source, public).unwrap();
    });
    let reopened = Library::open(&root).unwrap();
    assert!(!paths[1].exists());
    assert_eq!(std::fs::read(&target).unwrap(), bytes);
    assert_eq!(
        reopened.recovery().orphans,
        [target.strip_prefix(&root).unwrap()]
    );
}

fn commit_removal(root: &Path, id: &str) {
    let mut other = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    crate::library::recovery::ownership::remember_image(&other, root, id).unwrap();
    let tx = other.transaction().unwrap();
    crate::library::permanent_delete::remove_image(&tx, id, true).unwrap();
    tx.commit().unwrap();
}

#[test]
fn ownership_snapshot_taken_after_the_early_check_keeps_its_original() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("library");
    let writer = Library::create(&root, "lease").unwrap();
    let paths = write_inputs(&root);
    let id = import_one(&writer, &paths[0]);
    let target = writer.original_path(&id).unwrap();
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    let snapshot = std::rc::Rc::new(std::cell::OnceCell::new());
    let held = snapshot.clone();
    let other = root.clone();
    fault::once("after_lease_check", move || {
        let copy =
            Library::snapshot_at(&other, &writer.info().id, &other.with_file_name("copy")).unwrap();
        assert_eq!(copy.originals.len(), 1);
        assert!(held.set(copy).is_ok());
        commit_removal(&other, &id);
    });
    crate::library::permanent_delete::clear_removals(&db, &root).unwrap();
    let file = &snapshot.get().unwrap().originals[0].source;
    assert_eq!(
        std::fs::read(file).unwrap(),
        std::fs::read(&paths[0]).unwrap()
    );
    drop(snapshot);
    crate::library::permanent_delete::clear_removals(&db, &root).unwrap();
    assert!(!target.exists());
}

#[test]
fn ownership_stale_live_scan_cannot_cancel_a_later_removal() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("library");
    let writer = Library::create(&root, "generation").unwrap();
    let paths = write_inputs(&root);
    let id = import_one(&writer, &paths[0]);
    let target = writer.original_path(&id).unwrap();
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    // A live image reused a deferred original in an older version.
    db.execute(
        "INSERT INTO original_removal SELECT rel_path,sha256 FROM image",
        [],
    )
    .unwrap();
    let other = root.clone();
    fault::once("after_owner_scan", move || commit_removal(&other, &id));
    crate::library::permanent_delete::clear_removals(&db, &root).unwrap();
    assert_eq!(writer.sidebar().unwrap().all, 0);
    crate::library::permanent_delete::clear_removals(&db, &root).unwrap();
    assert!(!target.exists());
}

#[test]
fn ownership_reimport_cancels_unwitnessed_debt_at_commit() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("library");
    let writer = Library::create(&root, "generation").unwrap();
    let paths = write_inputs(&root);
    let id = import_one(&writer, &paths[0]);
    let lease =
        Library::snapshot_at(&root, &writer.info().id, &temp.path().join("snapshot")).unwrap();
    delete(&writer, id);
    let db = rusqlite::Connection::open(root.join(DB_FILE)).unwrap();
    let debts = || {
        db.query_row("SELECT count(*) FROM original_removal", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap()
    };
    assert_eq!(debts(), 1);
    let new = import_one(&writer, &paths[0]);
    assert_eq!(debts(), 0);
    drop(lease);
    let original = writer.original_path(&new).unwrap();
    delete(&writer, new);
    assert!(!original.exists());
}

#[test]
fn ownership_deferred_cleanup_cannot_delete_a_replacement() {
    for committed in [true, false] {
        let temp = tempfile::tempdir().unwrap();
        let root = std::path::absolute(temp.path().join("library")).unwrap();
        let writer = Library::create(&root, "deferred").unwrap();
        let paths = write_inputs(&root);
        let id = import_one(&writer, &paths[0]);
        let lease =
            Library::snapshot_at(&root, &writer.info().id, &temp.path().join("snapshot")).unwrap();
        let (target, source) = if committed {
            let target = writer.original_path(&id).unwrap();
            delete(&writer, id);
            (target, &paths[0])
        } else {
            crash_batch(&root, fault::IMPORT_AFTER_PUBLISH, 1);
            let target = first_pending_original(&root);
            let opened = Library::open(&root).unwrap();
            assert_eq!(opened.recovery().interrupted, paths[1..]);
            (target, &paths[1])
        };
        drop(lease);
        let bytes = std::fs::read(source).unwrap();
        std::fs::remove_file(&target).unwrap();
        std::fs::rename(source, &target).unwrap();
        let reopened = Library::open(&root).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), bytes);
        assert_eq!(
            reopened.recovery().orphans,
            [target.strip_prefix(&root).unwrap()]
        );
    }
}

#[test]
fn ownership_another_process_cannot_clean_through_a_snapshot_lease() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("library");
    let writer = Library::create(&root, "deferred").unwrap();
    let paths = write_inputs(&root);
    let id = import_one(&writer, &paths[0]);
    let lease =
        Library::snapshot_at(&root, &writer.info().id, &temp.path().join("snapshot")).unwrap();
    let target = writer.original_path(&id).unwrap();
    delete(&writer, id);
    crash_batch(&root, fault::IMPORT_AFTER_STAGING, 1);
    assert_eq!(
        std::fs::read(&target).unwrap(),
        std::fs::read(&paths[0]).unwrap()
    );
    drop(lease);
    let opened = Library::open(&root).unwrap();
    assert!(opened.recovery().orphans.is_empty());
    assert!(!target.exists());
}
