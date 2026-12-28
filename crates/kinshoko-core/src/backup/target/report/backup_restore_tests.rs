use super::*;
use serde_json::json;

#[test]
fn backup_restore_lists_legacy_manifest_with_text_reasons() {
    let dir = tempfile::tempdir().unwrap();
    let snapshot = dir.path().join(ROOT).join(SNAPSHOTS).join("legacy");
    fs::create_dir_all(&snapshot).unwrap();
    let manifest = r#"{
        "format": "kinshoko.backup",
        "formatVersion": 1,
        "id": "legacy",
        "createdAt": { "unixMs": 1000, "offsetMinutes": 480 },
        "scope": {
            "libraries": [], "groups": [], "steps": [],
            "uncovered": [{
                "kind": "unreadableGroup",
                "group": { "id": "group", "name": "参考组" },
                "problem": "参考组文件损坏"
            }]
        },
        "libraries": [], "groups": [],
        "skipped": [{ "library": { "id": "offline", "name": "资料库" }, "reason": "移动盘没插" }]
    }"#;
    fs::write(snapshot.join(MANIFEST), manifest).unwrap();

    let summaries = BackupTarget::new(dir.path()).snapshots().unwrap();
    assert_eq!(summaries.len(), 1);
    assert_eq!(summaries[0].id, "legacy");
    assert_eq!(
        serde_json::to_value(&summaries[0]).unwrap()["skipped"],
        json!([{ "library": { "id": "offline", "name": "资料库" }, "reason": "移动盘没插" }])
    );
}

#[test]
fn backup_restore_reports_an_unregistered_library_with_its_nested_reason() {
    let dir = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
    let scope = BackupScope {
        libraries: vec![ScopeItem {
            id: "removed".into(),
            name: "资料库".into(),
        }],
        ..BackupScope::default()
    };
    let report = BackupTarget::new(dir.path())
        .run(
            &scope,
            &BackupSources {
                libraries: &[],
                groups: &groups,
            },
            Stamp::new(1000, 480),
            &mut |_| {},
        )
        .unwrap();

    assert!(!report.complete);
    assert_eq!(
        report.problems[0].to_string(),
        "无法读取资料库“资料库”：本设备没有登记这个资料库"
    );
    let payload = serde_json::to_value(report).unwrap();
    assert_eq!(
        payload["problems"],
        json!([{ "code": "backupLibraryUnreadable", "name": "资料库", "cause": { "code": "backupLibraryNotRegistered" } }])
    );
    assert_eq!(
        payload["skipped"],
        json!([{ "library": { "id": "removed", "name": "资料库" }, "reason": { "code": "backupLibraryNotRegistered" } }])
    );
}

fn snapshot(
    dir: &Path,
    id: &str,
    libraries: serde_json::Value,
    groups: serde_json::Value,
) -> PathBuf {
    let snapshot = dir.join(ROOT).join(SNAPSHOTS).join(id);
    fs::create_dir_all(&snapshot).unwrap();
    let manifest = json!({
        "format": "kinshoko.backup",
        "formatVersion": 1,
        "id": id,
        "createdAt": { "unixMs": 1000, "offsetMinutes": 480 },
        "scope": { "libraries": [], "groups": [], "steps": [], "uncovered": [] },
        "libraries": libraries,
        "groups": groups,
        "skipped": []
    });
    fs::write(snapshot.join(MANIFEST), manifest.to_string()).unwrap();
    snapshot
}

fn restore_failure(dir: &Path, id: &str) -> (serde_json::Value, String) {
    let groups = ReferenceGroups::open(&dir.join("restored-groups")).unwrap();
    let catalog = crate::tag_catalog::TagCatalog::open(&dir.join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let err = BackupSource::Folder(BackupTarget::new(dir))
        .restore(RestoreRequest::new(
            id,
            &dir.join("restored"),
            &groups,
            Stamp::new(2000, 480),
            &catalog,
        ))
        .unwrap_err();
    let text = err.to_string();
    (serde_json::to_value(ErrorKind::from(err)).unwrap(), text)
}

pub(super) fn incomplete(cause: serde_json::Value) -> serde_json::Value {
    json!({ "code": "snapshotIncomplete", "cause": cause })
}

pub(super) const CANNOT_RESTORE: &str = "这个快照不完整或已损坏，不能恢复：";

#[test]
fn backup_restore_reports_an_unfinished_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join(ROOT).join(SNAPSHOTS).join("s1.incomplete")).unwrap();
    for id in ["s1.incomplete", "s1"] {
        assert_eq!(
            restore_failure(dir.path(), id),
            (
                incomplete(json!({ "code": "backupUnfinished" })),
                format!("{CANNOT_RESTORE}备份没有完成")
            )
        );
    }
}

#[test]
fn backup_restore_reports_each_manifest_problem() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join(ROOT).join(SNAPSHOTS).join("missing");
    fs::create_dir_all(&missing).unwrap();
    let detail = fs::read(missing.join(MANIFEST)).unwrap_err().to_string();
    assert_eq!(
        restore_failure(dir.path(), "missing"),
        (
            incomplete(json!({ "code": "manifestUnreadable", "detail": detail })),
            format!("{CANNOT_RESTORE}读不到清单：{detail}")
        )
    );

    let damaged = dir.path().join(ROOT).join(SNAPSHOTS).join("damaged");
    fs::create_dir_all(&damaged).unwrap();
    fs::write(damaged.join(MANIFEST), "{").unwrap();
    let detail = serde_json::from_str::<serde_json::Value>("{")
        .unwrap_err()
        .to_string();
    assert_eq!(
        restore_failure(dir.path(), "damaged"),
        (
            incomplete(json!({ "code": "manifestDamaged", "detail": detail })),
            format!("{CANNOT_RESTORE}清单已损坏：{detail}")
        )
    );

    let other = snapshot(dir.path(), "other", json!([]), json!([]));
    let text = fs::read_to_string(other.join(MANIFEST))
        .unwrap()
        .replace("kinshoko.backup", "other.backup");
    fs::write(other.join(MANIFEST), text).unwrap();
    assert_eq!(
        restore_failure(dir.path(), "other"),
        (
            incomplete(json!({ "code": "notABackup" })),
            format!("{CANNOT_RESTORE}不是 Kinshoko 备份")
        )
    );

    let newer = snapshot(dir.path(), "newer", json!([]), json!([]));
    let text = fs::read_to_string(newer.join(MANIFEST))
        .unwrap()
        .replace("\"formatVersion\":1", "\"formatVersion\":9");
    fs::write(newer.join(MANIFEST), text).unwrap();
    assert_eq!(
        restore_failure(dir.path(), "newer"),
        (
            incomplete(json!({ "code": "backupFromNewerVersion", "version": 9 })),
            format!("{CANNOT_RESTORE}由更新版本的 Kinshoko 写成（格式版本 9）")
        )
    );

    let dummy_sha = "0".repeat(64);
    snapshot(
        dir.path(),
        "key",
        json!([{
            "id": "lib", "name": "资料库", "databaseKey": "../escape.sqlite",
            "databaseSha256": dummy_sha, "originals": [], "curation": []
        }]),
        json!([]),
    );
    assert_eq!(
        restore_failure(dir.path(), "key"),
        (
            incomplete(json!({ "code": "snapshotLibraryMismatch", "name": "资料库" })),
            format!("{CANNOT_RESTORE}资料库“资料库”的数据库快照不符")
        )
    );
}

#[test]
fn backup_restore_checks_libraries_before_groups() {
    let dir = tempfile::tempdir().unwrap();
    let dummy_sha = "0".repeat(64);
    let both = snapshot(
        dir.path(),
        "both",
        json!([{
            "id": "lib", "name": "资料库", "databaseSha256": dummy_sha,
            "originals": [], "curation": []
        }]),
        json!([{ "id": "group", "name": "参考组", "sha256": dummy_sha }]),
    );
    let db = both.join("libraries").join("lib");
    fs::create_dir_all(&db).unwrap();
    fs::write(db.join("library.sqlite"), b"not the recorded database").unwrap();
    assert_eq!(
        restore_failure(dir.path(), "both"),
        (
            incomplete(json!({ "code": "snapshotLibraryMismatch", "name": "资料库" })),
            format!("{CANNOT_RESTORE}资料库“资料库”的数据库快照不符")
        )
    );
}

#[test]
fn backup_restore_reads_a_legacy_manifest_without_a_database_key() {
    let dir = tempfile::tempdir().unwrap();
    // 早期清单没有 databaseKey：数据库快照在固定的 library.sqlite，核对通过后才轮到参考组。
    // 快照是真的 SQLite 文件，只是早于标签定义依赖表：恢复照常拿标签目录核对，读到的定义为空。
    let staged = dir.path().join("library.sqlite");
    rusqlite::Connection::open(&staged)
        .unwrap()
        .execute_batch("CREATE TABLE image (id TEXT PRIMARY KEY);")
        .unwrap();
    let legacy = snapshot(
        dir.path(),
        "legacy",
        json!([{
            "id": "lib", "name": "资料库", "databaseSha256": library::hash_file(&staged).unwrap(),
            "originals": [], "curation": []
        }]),
        json!([{ "id": "group", "name": "参考组", "sha256": "0".repeat(64) }]),
    );
    let db = legacy.join("libraries").join("lib");
    fs::create_dir_all(&db).unwrap();
    fs::rename(&staged, db.join("library.sqlite")).unwrap();
    let detail = fs::read(legacy.join("groups").join("group.json"))
        .unwrap_err()
        .to_string();
    assert_eq!(
        restore_failure(dir.path(), "legacy"),
        (
            incomplete(json!({
                "code": "snapshotGroupUnreadable", "name": "参考组", "detail": detail
            })),
            format!("{CANNOT_RESTORE}参考组“参考组”：{detail}")
        )
    );
}

#[test]
fn backup_restore_reports_group_snapshot_problems() {
    let dir = tempfile::tempdir().unwrap();
    let dummy_sha = "0".repeat(64);
    let unreadable = snapshot(
        dir.path(),
        "unreadable",
        json!([]),
        json!([{ "id": "group", "name": "参考组", "sha256": dummy_sha }]),
    );
    let detail = fs::read(unreadable.join("groups").join("group.json"))
        .unwrap_err()
        .to_string();
    assert_eq!(
        restore_failure(dir.path(), "unreadable"),
        (
            incomplete(json!({
                "code": "snapshotGroupUnreadable", "name": "参考组", "detail": detail
            })),
            format!("{CANNOT_RESTORE}参考组“参考组”：{detail}")
        )
    );

    let changed = snapshot(
        dir.path(),
        "changed",
        json!([]),
        json!([{ "id": "group", "name": "参考组", "sha256": dummy_sha }]),
    );
    fs::create_dir_all(changed.join("groups")).unwrap();
    fs::write(changed.join("groups").join("group.json"), b"{}").unwrap();
    assert_eq!(
        restore_failure(dir.path(), "changed"),
        (
            incomplete(json!({ "code": "snapshotGroupMismatch", "name": "参考组" })),
            format!("{CANNOT_RESTORE}参考组“参考组”的快照不符")
        )
    );
}

#[test]
fn reference_group_capture_backup_reports_a_capture_that_does_not_match() {
    let dir = tempfile::tempdir().unwrap();
    let captures = snapshot(
        dir.path(),
        "captures",
        json!([]),
        json!([{
            "id": "group", "name": "参考组", "sha256": sha256(b"{}"),
            "captures": [{ "file": "capture.png", "sha256": "0".repeat(64) }]
        }]),
    );
    fs::create_dir_all(captures.join("groups")).unwrap();
    fs::write(captures.join("groups").join("group.json"), b"{}").unwrap();
    assert_eq!(
        restore_failure(dir.path(), "captures"),
        (
            incomplete(json!({ "code": "snapshotCapturesMismatch", "name": "参考组" })),
            format!("{CANNOT_RESTORE}参考组“参考组”的截图快照不符")
        )
    );
}

fn recover_failure(groups_dir: &Path, name: &str, journal: &str) -> (serde_json::Value, String) {
    let groups = ReferenceGroups::open(groups_dir).unwrap();
    let journals = groups.restore_journal_dir();
    fs::create_dir_all(&journals).unwrap();
    fs::write(journals.join(format!("{name}.json")), journal).unwrap();
    let err = crate::backup::recover_restores(&groups).unwrap_err();
    let text = err.to_string();
    (serde_json::to_value(ErrorKind::from(err)).unwrap(), text)
}

fn journal(id: &str, stage: &Path, libraries: serde_json::Value) -> String {
    json!({
        "version": 1, "id": id, "backupId": "backup", "stage": stage,
        "libraries": libraries, "groups": []
    })
    .to_string()
}

#[test]
fn backup_restore_recovery_reports_each_journal_problem() {
    let dir = tempfile::tempdir().unwrap();
    let root = std::path::absolute(dir.path()).unwrap();
    let id = "0123456789abcdef0123456789abcdef";
    let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));

    let detail = serde_json::from_str::<serde_json::Value>("{")
        .unwrap_err()
        .to_string();
    assert_eq!(
        recover_failure(&root.join("damaged"), id, "{"),
        (
            incomplete(json!({ "code": "restoreJournalDamaged", "detail": detail })),
            format!("{CANNOT_RESTORE}内容恢复记录损坏：{detail}")
        )
    );
    assert_eq!(
        recover_failure(
            &root.join("renamed"),
            "other",
            &journal(id, &stage, json!([]))
        ),
        (
            incomplete(json!({ "code": "restoreJournalMismatch" })),
            format!("{CANNOT_RESTORE}内容恢复记录身份不符")
        )
    );
    assert_eq!(
        recover_failure(
            &root.join("location"),
            "short",
            &journal("short", &stage, json!([]))
        ),
        (
            incomplete(json!({ "code": "restoreJournalLocation" })),
            format!("{CANNOT_RESTORE}内容恢复记录的位置无效")
        )
    );
    let elsewhere = root.join("nested").join("lib");
    assert_eq!(
        recover_failure(
            &root.join("result"),
            id,
            &journal(
                id,
                &stage,
                json!([{ "id": "lib", "old_id": "old", "root": elsewhere }])
            )
        ),
        (
            incomplete(json!({ "code": "restoreResultLocation" })),
            format!("{CANNOT_RESTORE}内容恢复结果的位置无效")
        )
    );
    fs::create_dir_all(&stage).unwrap();
    fs::write(stage.join("owner"), "another batch").unwrap();
    assert_eq!(
        recover_failure(&root.join("owner"), id, &journal(id, &stage, json!([]))),
        (
            incomplete(json!({ "code": "restoreStageNotOwned" })),
            format!("{CANNOT_RESTORE}内容恢复暂存位置不属于本批次")
        )
    );
    assert!(stage.exists(), "不属于本批次的暂存位置不删");
}

/// 旧版本恢复成功后只清掉了一部分暂存（`owner` 已删）：以前每次恢复都在这里报错。
/// 内容已核对过，不能撤回，改为等登记。
#[test]
fn a_stage_left_half_removed_neither_blocks_nor_deletes_restored_content() {
    let dir = tempfile::tempdir().unwrap();
    let root = std::path::absolute(dir.path()).unwrap();
    let id = "0123456789abcdef0123456789abcdef";
    let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));
    fs::create_dir_all(stage.join(".read")).unwrap();
    let restored = root.join("主库（恢复）");
    let library = Library::create(&restored, "主库（恢复）").unwrap();
    let library_id = library.info().id.clone();
    drop(library);
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let journals = groups.restore_journal_dir();
    fs::create_dir_all(&journals).unwrap();
    let owned = json!([
        { "id": library_id, "old_id": "old", "root": restored },
        { "id": "gone", "old_id": "gone", "root": root.join("已删掉的") }
    ]);
    fs::write(
        journals.join(format!("{id}.json")),
        journal(id, &stage, owned),
    )
    .unwrap();

    assert_eq!(crate::backup::recover_restores(&groups).unwrap(), 0);
    assert!(stage.exists(), "启动时不碰恢复到的位置");
    assert_eq!(Library::inspect(&restored).unwrap().id, library_id);
    let pending = crate::backup::pending_restores(&groups).unwrap();
    let libraries: Vec<_> = pending[0].libraries.iter().map(|l| &l.id).collect();
    assert_eq!(libraries, [&library_id]);

    crate::backup::settle_restores(&groups, &|id| id == library_id).unwrap();
    assert!(stage.join(".read").exists());
    assert!(restored.exists());
    assert_eq!(fs::read_dir(&journals).unwrap().count(), 0);
}

fn open_restore_failure(
    backup_dir: &Path,
    work_dir: &Path,
    id: &str,
) -> (serde_json::Value, String) {
    let source = BackupSource::open(backup_dir).unwrap();
    let groups = ReferenceGroups::open(&work_dir.join("restored-groups")).unwrap();
    let catalog = crate::tag_catalog::TagCatalog::open(&work_dir.join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let err = source
        .restore(RestoreRequest::new(
            id,
            &work_dir.join("restored"),
            &groups,
            Stamp::new(2000, 480),
            &catalog,
        ))
        .unwrap_err();
    let text = err.to_string();
    (serde_json::to_value(ErrorKind::from(err)).unwrap(), text)
}

#[test]
fn backup_restore_rejects_manifest_path_traversal_and_invalid_hashes() {
    let workspace = tempfile::tempdir().unwrap();
    let outside = workspace.path().join("outside");
    fs::create_dir_all(&outside).unwrap();
    let canary_group_bytes = b"{\"canary\":\"group\"}";
    let canary_capture_bytes = b"canary-capture";
    let canary_original_bytes = b"canary-original";
    fs::write(outside.join("canary-group.json"), canary_group_bytes).unwrap();
    fs::write(outside.join("canary-capture.txt"), canary_capture_bytes).unwrap();
    let canary_original = outside.join("canary-original.bin");
    fs::write(&canary_original, canary_original_bytes).unwrap();

    let backup = workspace.path().join("nested").join("backup");
    let dummy_sha = "0".repeat(64);
    let named = |code: &str, name: &str, text: &str| {
        (
            incomplete(json!({ "code": code, "name": name })),
            format!("{CANNOT_RESTORE}{text}"),
        )
    };
    let bad_library = named(
        "snapshotLibraryMismatch",
        "资料库",
        "资料库“资料库”的数据库快照不符",
    );
    let bad_group = named(
        "snapshotGroupMismatch",
        "参考组",
        "参考组“参考组”的快照不符",
    );
    let bad_captures = named(
        "snapshotCapturesMismatch",
        "参考组",
        "参考组“参考组”的截图快照不符",
    );
    let bad_original = (
        incomplete(json!({
            "code": "checkLibraryProblem",
            "name": "资料库",
            "cause": { "code": "checkOriginalMissing", "file": "a.png" }
        })),
        format!("{CANNOT_RESTORE}资料库“资料库”缺少原图 a.png"),
    );
    let bad_date = (
        incomplete(json!({ "code": "snapshotManifestMismatch" })),
        format!("{CANNOT_RESTORE}备份记录与所选日期不符"),
    );

    // 1. Traversal in groups[0].id
    snapshot(
        &backup,
        "group-traversal",
        json!([]),
        json!([{
            "id": "../../../../../outside/canary-group",
            "name": "参考组",
            "sha256": sha256(canary_group_bytes),
        }]),
    );
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "group-traversal"),
        bad_group
    );

    // 2. Traversal in groups[0].captures[0].file
    let cap_snap = snapshot(
        &backup,
        "capture-traversal",
        json!([]),
        json!([{
            "id": "group",
            "name": "参考组",
            "sha256": sha256(b"{}"),
            "captures": [{
                "file": "../../../../../../outside/canary-capture.txt",
                "sha256": sha256(canary_capture_bytes),
            }],
        }]),
    );
    fs::create_dir_all(cap_snap.join("groups")).unwrap();
    fs::write(cap_snap.join("groups").join("group.json"), b"{}").unwrap();
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "capture-traversal"),
        bad_captures
    );

    // 3. Absolute and traversal paths in libraries[0].originals[0].sha256
    for bad_sha in [
        canary_original.to_string_lossy().into_owned(),
        "../../outside/canary-original.bin".to_owned(),
    ] {
        snapshot(
            &backup,
            "original-traversal",
            json!([{
                "id": "lib",
                "name": "资料库",
                "databaseSha256": dummy_sha,
                "originals": [{
                    "key": "a.png",
                    "sha256": bad_sha,
                    "size": canary_original_bytes.len(),
                }],
                "curation": [],
            }]),
            json!([]),
        );
        assert_eq!(
            open_restore_failure(&backup, workspace.path(), "original-traversal"),
            bad_original
        );
    }

    // 4. Non-ASCII sha256 must return Err instead of panicking on UTF-8 slicing
    snapshot(
        &backup,
        "non-ascii-sha",
        json!([{
            "id": "lib",
            "name": "资料库",
            "databaseSha256": dummy_sha,
            "originals": [{
                "key": "a.png",
                "sha256": "€€",
                "size": 1,
            }],
            "curation": [],
        }]),
        json!([]),
    );
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "non-ascii-sha"),
        bad_original
    );

    // 5. Invalid manifest.id, uppercase/short hashes, and non-.png capture files
    let bad_id = snapshot(&backup, "bad-id", json!([]), json!([]));
    let bad_id_text = fs::read_to_string(bad_id.join(MANIFEST))
        .unwrap()
        .replace("\"id\":\"bad-id\"", "\"id\":\"../escape\"");
    fs::write(bad_id.join(MANIFEST), bad_id_text).unwrap();
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "bad-id"),
        bad_date
    );

    snapshot(
        &backup,
        "upper-db-sha",
        json!([{
            "id": "lib",
            "name": "资料库",
            "databaseSha256": "A".repeat(64),
            "originals": [],
            "curation": [],
        }]),
        json!([]),
    );
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "upper-db-sha"),
        bad_library
    );

    snapshot(
        &backup,
        "short-group-sha",
        json!([]),
        json!([{
            "id": "group",
            "name": "参考组",
            "sha256": "abcd",
        }]),
    );
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "short-group-sha"),
        bad_group
    );

    snapshot(
        &backup,
        "bad-capture-sha",
        json!([]),
        json!([{
            "id": "group",
            "name": "参考组",
            "sha256": dummy_sha,
            "captures": [{ "file": "cap.png", "sha256": "G".repeat(64) }],
        }]),
    );
    assert_eq!(
        open_restore_failure(&backup, workspace.path(), "bad-capture-sha"),
        bad_captures
    );
}

#[test]
fn backup_target_and_archive_helpers_contain_paths_and_avoid_utf8_panics() {
    use super::super::source::SnapshotSource;

    let workspace = tempfile::tempdir().unwrap();
    let outside = workspace.path().join("canary.txt");
    fs::write(&outside, b"secret").unwrap();

    let backup = workspace.path().join("backup");
    let snap = snapshot(&backup, "s1", json!([]), json!([]));
    fs::create_dir_all(snap.join("groups")).unwrap();
    fs::write(snap.join("groups").join("ok.json"), b"{}").unwrap();

    let target = BackupTarget::new(&backup);
    assert_eq!(
        target.snapshot_file("s1", "groups/ok.json", 64).unwrap(),
        b"{}"
    );
    for bad_rel in [
        "",
        ".",
        "./groups/ok.json",
        "../canary.txt",
        "groups/../../../../canary.txt",
        "/etc/passwd",
        r"groups\..\ok.json",
    ] {
        let err = target.snapshot_file("s1", bad_rel, 64).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad_rel}");
    }

    let root = backup.join(ROOT);
    let valid_sha = "a".repeat(64);
    assert_eq!(
        target.stored(&root, &valid_sha),
        Some(root.join(STORE).join("aa").join(&valid_sha))
    );
    assert_eq!(
        original_entry(&valid_sha).as_deref(),
        Some(format!("{STORE}/aa/{valid_sha}").as_str())
    );

    for bad_sha in [
        "",
        "€€",
        "../outside/canary",
        "/etc/passwd",
        &"A".repeat(64),
        &"0".repeat(63),
    ] {
        assert_eq!(target.stored(&root, bad_sha), None, "{bad_sha}");
        assert_eq!(original_entry(bad_sha), None, "{bad_sha}");
        let file = OriginalFile {
            key: "a.png".into(),
            sha256: bad_sha.into(),
            size: 1,
        };
        assert!(!target.has_original(&file), "{bad_sha}");
        let err = target
            .fetch_original(&file, &workspace.path().join("out"))
            .unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad_sha}");
    }
}

/// 目录名里的日期照当时的钟点认出来；改过名的认不出。
#[test]
fn a_snapshot_folder_name_gives_its_local_time() {
    let at = Stamp::new(1_791_158_400_000, 480);
    let read = files::snapshot_time(&files::snapshot_id(at)).unwrap();
    assert_eq!(read.local_datetime(), at.local_datetime());
    for name in [
        "",
        "旧备份",
        "20261399-000000-abcdef",
        "20261005",
        "€€€-€€-€",
    ] {
        assert_eq!(files::snapshot_time(name), None, "{name}");
    }
}

#[test]
fn missing_rc_stage_preserves_published_results() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let id = "0123456789abcdef0123456789abcdef";
    let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));
    let restored = root.join("copy");
    fs::create_dir(&restored).unwrap();
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let journals = groups.restore_journal_dir();
    fs::create_dir_all(&journals).unwrap();
    fs::write(
        journals.join(format!("{id}.json")),
        journal(
            id,
            &stage,
            json!([
                { "id": "lib", "old_id": "old", "root": restored }
            ]),
        ),
    )
    .unwrap();
    #[cfg(unix)]
    {
        // 自引用链接让 try_exists 返回错误，不能像 exists 那样把它当成目录已经不在。
        fs::remove_dir(&restored).unwrap();
        std::os::unix::fs::symlink(&restored, &restored).unwrap();
        assert!(crate::backup::recover_restores(&groups).is_err());
        assert!(crate::backup::pending_restores(&groups).unwrap().is_empty());
        fs::remove_file(&restored).unwrap();
        fs::create_dir(&restored).unwrap();
    }
    assert_eq!(crate::backup::recover_restores(&groups).unwrap(), 0);
    assert!(restored.exists());
    assert_eq!(
        crate::backup::pending_restores(&groups).unwrap()[0].libraries[0].id,
        "lib"
    );
}

#[test]
fn settlement_never_removes_unverified_stage_contents() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let id = "0123456789abcdef0123456789abcdef";
    let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let journals = groups.restore_journal_dir();
    fs::create_dir_all(&journals).unwrap();
    let path = journals.join(format!("{id}.json"));
    let mut record: serde_json::Value =
        serde_json::from_str(&journal(id, &stage, json!([]))).unwrap();
    record["version"] = json!(2);
    record["staged"] = json!([".read"]);
    fs::create_dir_all(stage.join(".read")).unwrap();
    let foreign = stage.join(".read/foreign");
    fs::write(&foreign, "keep").unwrap();
    for marker in ["wrong", id] {
        fs::write(stage.join("owner"), marker).unwrap();
        fs::write(&path, record.to_string()).unwrap();
        let _ = crate::backup::settle_restores(&groups, &|_| true);
        assert_eq!(fs::read_to_string(&foreign).unwrap(), "keep");
        assert_eq!(fs::read_to_string(stage.join("owner")).unwrap(), marker);
    }
    #[cfg(unix)]
    {
        let target = root.join("target");
        fs::rename(&stage, &target).unwrap();
        std::os::unix::fs::symlink(&target, &stage).unwrap();
        fs::write(path, record.to_string()).unwrap();
        let _ = crate::backup::settle_restores(&groups, &|_| true);
        assert!(target.join("owner").exists());
        assert!(foreign.exists());
    }
}

/// 解包途中中断时还没有清单：自己写下的半成品清掉，混进别的东西就整个留着。
#[test]
fn a_restore_interrupted_while_unpacking_is_cleared_unless_something_else_is_there() {
    for case in [
        "unpacked",
        "foreign",
        "registering",
        "library",
        "group",
        "inventory",
        #[cfg(unix)]
        "link",
    ] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let id = "0123456789abcdef0123456789abcdef";
        let stage = root.join(format!(".kinshoko-restore-{id}.incomplete"));
        let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
        let journals = groups.restore_journal_dir();
        fs::create_dir_all(&journals).unwrap();
        fs::create_dir_all(stage.join(".libraries/copy")).unwrap();
        fs::create_dir(stage.join(".read")).unwrap();
        fs::create_dir(stage.join("groups")).unwrap();
        fs::write(stage.join(".read/db"), "part").unwrap();
        fs::write(stage.join("groups/group"), "part").unwrap();
        let unpacked = stage.join(".libraries/copy/half.png");
        fs::write(&unpacked, "half").unwrap();
        fs::write(stage.join("owner"), id).unwrap();
        let mut record: serde_json::Value =
            serde_json::from_str(&journal(id, &stage, json!([]))).unwrap();
        match case {
            "foreign" => fs::write(stage.join("notes.txt"), "keep").unwrap(),
            "registering" => record["version"] = json!(2),
            "library" => {
                record["libraries"] = json!([{"id":"lib","old_id":"old","root":root.join("copy")}]);
            }
            "group" => record["groups"] = json!([{"id":id,"old_id":"old"}]),
            "inventory" => record["staged"] = json!([".read"]),
            #[cfg(unix)]
            "link" => std::os::unix::fs::symlink(&unpacked, stage.join(".read/link")).unwrap(),
            "unpacked" => {}
            _ => unreachable!(),
        }
        let path = journals.join(format!("{id}.json"));
        fs::write(&path, record.to_string()).unwrap();
        let recovered = crate::backup::recover_restores(&groups);
        if case == "inventory" {
            assert!(recovered.is_err());
            assert!(journals.join("repair.txt").exists());
        } else {
            assert_eq!(
                recovered.unwrap(),
                u32::from(case != "registering"),
                "{case}"
            );
        }
        assert_eq!(
            path.exists(),
            matches!(case, "registering" | "inventory"),
            "{case}"
        );
        assert_eq!(stage.exists(), case != "unpacked", "{case}");
        assert_eq!(unpacked.exists(), case != "unpacked", "{case}");
        if case == "foreign" {
            assert_eq!(fs::read_to_string(stage.join("notes.txt")).unwrap(), "keep");
        }
    }
}
