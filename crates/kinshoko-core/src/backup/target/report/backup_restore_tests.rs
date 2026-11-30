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
    let err = BackupTarget::new(dir)
        .restore(id, &dir.join("restored"), &groups, Stamp::new(2000, 480))
        .unwrap_err();
    let text = err.to_string();
    (serde_json::to_value(ErrorKind::from(err)).unwrap(), text)
}

fn incomplete(cause: serde_json::Value) -> serde_json::Value {
    json!({ "code": "snapshotIncomplete", "cause": cause })
}

const CANNOT_RESTORE: &str = "这个快照不完整或已损坏，不能恢复：";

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

    snapshot(
        dir.path(),
        "key",
        json!([{
            "id": "lib", "name": "资料库", "databaseKey": "../escape.sqlite",
            "databaseSha256": "0", "originals": [], "curation": []
        }]),
        json!([]),
    );
    assert_eq!(
        restore_failure(dir.path(), "key"),
        (
            incomplete(json!({ "code": "snapshotDatabaseKey" })),
            format!("{CANNOT_RESTORE}数据库快照文件键无效")
        )
    );
}

#[test]
fn backup_restore_checks_libraries_before_groups() {
    let dir = tempfile::tempdir().unwrap();
    let both = snapshot(
        dir.path(),
        "both",
        json!([{
            "id": "lib", "name": "资料库", "databaseSha256": "0",
            "originals": [], "curation": []
        }]),
        json!([{ "id": "group", "name": "参考组", "sha256": "0" }]),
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
fn backup_restore_reports_group_snapshot_problems() {
    let dir = tempfile::tempdir().unwrap();
    let unreadable = snapshot(
        dir.path(),
        "unreadable",
        json!([]),
        json!([{ "id": "group", "name": "参考组", "sha256": "0" }]),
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
        json!([{ "id": "group", "name": "参考组", "sha256": "0" }]),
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
            "captures": [{ "file": "capture.png", "sha256": "0" }]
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

#[test]
fn backup_restore_store_reports_each_copy_problem() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source");
    fs::write(&source, b"original").unwrap();

    let blocked = dir.path().join("blocked");
    fs::write(&blocked, b"not a directory").unwrap();
    let err = store(&source, &blocked.join("original"), "hash").unwrap_err();
    let detail = fs::create_dir_all(&blocked).unwrap_err().to_string();
    assert_eq!(
        (store_wire(&err), err.to_string()),
        (
            json!({ "code": "backupTargetWriteFailed" }),
            format!("写入备份目标失败：{detail}")
        )
    );

    let missing = dir.path().join("missing");
    let detail = fs::File::open(&missing).unwrap_err().to_string();
    let err = store(&missing, &dir.path().join("a").join("original"), "hash").unwrap_err();
    assert_eq!(
        (store_wire(&err), err.to_string()),
        (
            json!({ "code": "backupOriginalUnreadable", "detail": detail }),
            format!("读不到原图：{detail}")
        )
    );

    let target = dir.path().join("b").join("original");
    let err = store(&source, &target, "hash").unwrap_err();
    assert_eq!(
        (store_wire(&err), err.to_string()),
        (
            json!({ "code": "backupOriginalChanged" }),
            "原图内容与资料库记录不符（可能被外部改动），这次备份不完整".to_owned()
        )
    );
    assert_eq!(
        fs::read_dir(dir.path().join("b")).unwrap().count(),
        0,
        "不留临时文件"
    );
}

fn store_wire(err: &CommandError) -> serde_json::Value {
    serde_json::to_value(err).unwrap()
}
