//! 自动备份按日调度（#69）：每天（本地日期）第一次退出或空闲时到期；目标不在时记下、提醒，
//! 隔一段时间后的下一次再试。经 `kinshoko_core::backup::BackupPlan`，计划存在临时目录里。

use kinshoko_core::backup::{BackupError, BackupPlan, ScopeSelection, Stamp};
use kinshoko_core::error_projection::{ErrorKind, StoredReason};

const HOUR: i64 = 60 * 60 * 1000;
/// 2026-10-05 00:00 UTC，东八区 08:00。
const T0: i64 = 1_791_158_400_000;

fn at(hours: i64) -> Stamp {
    Stamp::new(T0 + hours * HOUR, 8 * 60)
}

#[test]
fn nothing_is_due_until_a_target_is_chosen() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    assert!(!plan.due(at(0)));
    plan.set_target(Some(&dir.path().join("备份盘"))).unwrap();
    assert!(plan.due(at(0)));
}

#[test]
fn a_successful_backup_is_not_repeated_on_the_same_local_day() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    plan.set_target(Some(&dir.path().join("备份盘"))).unwrap();
    plan.record_success(at(2), "s1").unwrap(); // 本地 10:00
    assert!(!plan.due(at(13)), "本地 21:00，同一天");
    assert!(plan.due(at(16)), "本地次日 00:00");

    // 记录跨进程保留。
    let reopened = BackupPlan::open(dir.path()).unwrap();
    assert!(!reopened.due(at(13)));
    let view = reopened.view(at(13));
    assert_eq!(view.last_snapshot.as_deref(), Some("s1"));
    assert_eq!(view.selection, ScopeSelection::All);
}

#[test]
fn a_missing_target_is_remembered_for_a_reminder_and_retried_next_time() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    plan.set_target(Some(&dir.path().join("备份盘"))).unwrap();
    plan.record_failure(
        at(1),
        BackupError::TargetUnavailable(dir.path().join("备份盘")),
    )
    .unwrap();
    let view = plan.view(at(1));
    let failure = view.last_failure.expect("提醒画师");
    assert!(failure.target_unavailable);
    assert!(matches!(
        failure.reason,
        StoredReason::Code(ErrorKind::BackupTargetUnavailable { .. })
    ));
    assert!(!plan.due(at(1)), "刚失败不马上重试");
    assert!(plan.due(at(2)), "下一次退出或空闲时再试");

    plan.record_success(at(3), "s2").unwrap();
    assert!(plan.view(at(3)).last_failure.is_none(), "成功后不再提醒");
}

#[test]
fn choosing_another_target_makes_a_backup_due_again_today() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    plan.set_target(Some(&dir.path().join("盘一"))).unwrap();
    plan.record_success(at(2), "s1").unwrap();
    plan.set_target(Some(&dir.path().join("盘二"))).unwrap();
    assert!(plan.due(at(3)));
    plan.set_target(None).unwrap();
    assert!(!plan.due(at(3)));
}

#[test]
fn a_failure_written_by_an_older_version_still_reads_back_as_text() {
    let dir = tempfile::tempdir().unwrap();
    let legacy = serde_json::json!({
        "format": "kinshoko.backup-plan",
        "formatVersion": 1,
        "target": dir.path().join("备份盘"),
        "lastFailure": {
            "at": { "unixMs": T0, "offsetMinutes": 480 },
            "reason": "备份目标不在：E盘",
            "targetUnavailable": true,
        },
    });
    std::fs::write(
        dir.path().join("backup.json"),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let plan = BackupPlan::open(dir.path()).unwrap();
    let failure = plan.view(at(1)).last_failure.expect("旧的失败记录还在");
    assert_eq!(
        failure.reason,
        StoredReason::Text("备份目标不在：E盘".into())
    );
    assert!(failure.target_unavailable);
}

#[test]
fn missing_is_empty_but_invalid_plans_require_explicit_rebuild() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("backup.json");
    assert!(BackupPlan::open(dir.path()).unwrap().target().is_none());
    assert!(!path.exists());
    for bytes in [
        r#"{"format":"kinshoko.backup-plan","#,
        r#"{"format":"kinshoko.backup-plan","formatVersion":999}"#,
        r#"{"format":"other","formatVersion":1}"#,
        r#"{}"#,
    ] {
        std::fs::write(&path, bytes).unwrap();
        assert!(
            matches!(BackupPlan::open(dir.path()), Err(e) if e.kind() == std::io::ErrorKind::InvalidData)
        );
        assert_eq!(std::fs::read(&path).unwrap(), bytes.as_bytes());
        let rebuilt = BackupPlan::rebuild(dir.path()).unwrap();
        assert!(rebuilt.target().is_none());
        assert!(std::fs::read_dir(dir.path()).unwrap().any(|entry| {
            let saved = entry.unwrap().path();
            saved != path && std::fs::read(saved).unwrap() == bytes.as_bytes()
        }));
        assert!(BackupPlan::open(dir.path()).unwrap().target().is_none());
        assert!(BackupPlan::rebuild(dir.path()).is_err());
    }
}

#[test]
fn a_cached_plan_cannot_overwrite_newly_damaged_data() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    plan.set_target(Some(dir.path())).unwrap();
    let path = dir.path().join("backup.json");
    std::fs::write(&path, b"{").unwrap();
    assert!(plan.record_success(at(0), "lost").is_err());
    assert!(plan.due(at(0)));
    assert_eq!(std::fs::read(path).unwrap(), b"{");
}

#[test]
fn only_committed_configuration_changes_invalidate_receipts_and_history() {
    let dir = tempfile::tempdir().unwrap();
    let mut plan = BackupPlan::open(dir.path()).unwrap();
    plan.set_target(Some(dir.path())).unwrap();
    let generation = plan.generation();
    plan.record_success(at(0), "old").unwrap();
    plan.set_selection(ScopeSelection::All).unwrap();
    assert_eq!(plan.generation(), generation);
    assert!(!plan.due(at(0)));
    let blocked = dir.path().join("backup.json.tmp");
    std::fs::create_dir(&blocked).unwrap();
    assert!(plan.set_target(None).is_err());
    assert_eq!(plan.generation(), generation);
    std::fs::remove_dir(blocked).unwrap();
    plan.set_selection(ScopeSelection::Libraries {
        ids: vec![],
        include_linked: false,
    })
    .unwrap();
    assert_ne!(plan.generation(), generation);
    assert!(plan.due(at(0)));
    assert!(plan.view(at(0)).last_snapshot.is_none());
}
