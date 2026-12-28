//! 本地备份与恢复（#69）：快照、按哈希增量复制原文件、原文件租约、保留策略、恢复为独立副本与恢复后
//! 往返检查（#8 的“备份恢复”检查）。全部经 `kinshoko_core::backup` 与 Library、ReferenceGroups 的
//! 对外接口，用临时目录里的真库与真文件。

#[path = "support/group_fixture.rs"]
mod group_fixture;
use group_fixture::GroupFixture;

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::*;
use restore_support::fresh_catalog;

use std::collections::BTreeSet;

use kinshoko_core::Library;
use kinshoko_core::backup::{
    BackupError, BackupSource, BackupSources, BackupTarget, RestoreRequest, ScopeSelection,
    compute_scope,
};
use kinshoko_core::library::ImageEdit;
#[path = "backup_restore_names.rs"]
mod names;
#[path = "backup_restore_unavailable.rs"]
mod unavailable;

#[test]
fn a_group_that_outgrows_the_computed_scope_cannot_publish_a_complete_backup() {
    let device = Device::new();
    let group = device
        .groups
        .save_group(
            "范围会变化",
            &mut [device.pin(&device.main, &device.main_images[0], None, 10)],
        )
        .unwrap();
    let registry = device.registry();
    let selection = ScopeSelection::Libraries {
        ids: vec![device.main.info().id.clone()],
        include_linked: true,
    };
    let scope = compute_scope(&registry, &device.groups.list().unwrap(), &selection);
    assert_eq!(scope.libraries.len(), 1);
    device
        .groups
        .add_to_group(
            &group.id,
            &mut [device.pin(&device.old, &device.old_images[0], None, 40)],
        )
        .unwrap();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let sources = BackupSources {
        libraries: &registry,
        groups: &device.groups,
    };
    let stale = target.run(&scope, &sources, at(0, 3), &mut |_| {}).unwrap();
    assert!(!stale.complete, "新增依赖未覆盖时不能发布完整快照");
    assert!(!stale.problems.is_empty());
    assert!(target.snapshots().unwrap().is_empty());
    let fresh = compute_scope(&registry, &device.groups.list().unwrap(), &selection);
    let retried = target.run(&fresh, &sources, at(0, 4), &mut |_| {}).unwrap();
    assert!(retried.complete, "重新计算范围后可正常备份");
    let restored = BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &retried.snapshot_id,
            &device.dir.path().join("恢复"),
            &device.groups,
            at(1, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(restored.check.passed(), "{:?}", restored.check);
}

#[test]
fn editing_a_group_while_copying_keeps_the_backup_references_consistent() {
    let device = Device::new();
    let group = device
        .groups
        .save_group(
            "正在使用",
            &mut [device.pin(&device.main, &device.main_images[0], None, 10)],
        )
        .unwrap();
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let target = target(device.dir.path());
    let mut changed = false;
    let report = target
        .run(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            at(0, 3),
            &mut |_| {
                if changed {
                    return;
                }
                changed = true;
                let added = import(&device.main, &device.dir.path().join("later"), &[29]);
                device
                    .groups
                    .add_to_group(
                        &group.id,
                        &mut [device.pin(&device.main, &added[0], None, 200)],
                    )
                    .unwrap();
            },
        )
        .unwrap();
    assert!(report.complete, "{:?}", report.problems);
    let restored = BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &report.snapshot_id,
            &device.dir.path().join("restored"),
            &device.groups,
            at(1, 3),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(restored.check.passed(), "{:?}", restored.check);
    let saved = device.groups.get(&restored.groups[0].id).unwrap();
    assert_eq!(saved.members.len(), 1);
    assert_eq!(
        saved.members[0].image_id(),
        Some(device.main_images[0].as_str())
    );
}

#[test]
fn a_restored_backup_is_an_independent_copy_and_passes_the_round_trip_check() {
    let device = Device::new();
    device.curate();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let report = device.backup(&target, at(0, 3));
    assert!(report.complete, "备份完成：{:?}", report.problems);

    let snapshots = target.snapshots().unwrap();
    assert_eq!(snapshots.len(), 1);
    assert_eq!(snapshots[0].id, report.snapshot_id);

    let existing_groups: BTreeSet<_> = device
        .groups
        .list()
        .unwrap()
        .into_iter()
        .map(|g| g.id)
        .collect();
    let restored_into = device.dir.path().join("恢复");
    let restored = BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &report.snapshot_id,
            &restored_into,
            &device.groups,
            at(1, 1),
            &fresh_catalog(),
        ))
        .unwrap();

    // 恢复后自动运行的往返检查：原图哈希、整理信息、参考组都一致。
    assert!(restored.check.passed(), "往返检查：{:?}", restored.check);
    assert_eq!(restored.check.originals.checked, 5);
    assert_eq!(restored.check.groups.checked, 2);

    // 新的资料库身份，记录从哪个备份恢复；参考图身份不变。
    assert_eq!(restored.libraries.len(), 2);
    let main = restored
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    assert_ne!(main.library.id, device.main.info().id);
    assert!(main.library.root.starts_with(&restored_into));
    let copy = Library::open(&main.library.root).unwrap();
    copy.set_safe_mode(false);
    let provenance = copy.restore_provenance().unwrap();
    assert_eq!(provenance.len(), 1);
    assert_eq!(provenance[0].old_library_id, device.main.info().id);
    assert_eq!(provenance[0].backup_id, report.snapshot_id);
    for id in &device.main_images {
        assert_eq!(copy.image(id).unwrap(), device.main.image(id).unwrap());
    }
    assert!(
        copy.image(&device.main_images[2])
            .unwrap()
            .deleted_at
            .is_some(),
        "回收站里的图也在备份中"
    );
    // #78 T12: content restore does not replay legacy program settings under a new library ID.
    assert!(copy.personal_approx(ZH).unwrap().is_empty());
    assert!(!device.main.personal_approx(ZH).unwrap().is_empty());

    // 参考组是独立副本：新身份、记录恢复来源、成员改连恢复出的库，局部与摆放不变；现有参考组不动。
    let all = device.groups.list().unwrap();
    assert_eq!(all.len(), 4);
    for summary in all.iter().filter(|g| !existing_groups.contains(&g.id)) {
        let group = device.groups.get(&summary.id).unwrap();
        let from = group.restored_from.as_ref().expect("记录恢复来源");
        assert_eq!(from.backup_id, report.snapshot_id);
        let before = device.groups.get(&from.group_id).unwrap();
        assert_eq!(group.name, before.name);
        assert_eq!(group.members.len(), before.members.len());
        for (after, before) in group.members.iter().zip(&before.members) {
            let mapped = restored
                .libraries
                .iter()
                .find(|l| before.library_id() == Some(l.old_id.as_str()))
                .unwrap();
            assert_eq!(after.library_id(), Some(mapped.library.id.as_str()));
            assert_eq!(after.image_id(), before.image_id());
            assert_eq!(after.crop, before.crop);
            assert_eq!(after.placement, before.placement);
        }
    }
}

#[test]
fn a_later_backup_copies_only_the_new_originals_and_holds_the_originals_lease_while_copying() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 3));
    assert_eq!((first.copied, first.reused), (5, 0));

    import(&device.main, &device.dir.path().join("in2"), &[4]);
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let mut leased_during = Vec::new();
    let second = target
        .run(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            at(1, 3),
            &mut |_| {
                leased_during.push((
                    device.main.originals_leased(),
                    device.old.originals_leased(),
                ))
            },
        )
        .unwrap();
    assert!(second.complete);
    assert_eq!((second.copied, second.reused), (1, 5), "只复制新增的原图");
    assert!(
        leased_during.iter().all(|&(a, b)| a && b),
        "复制原文件期间持有租约，原文件不会被清理"
    );
    assert!(!device.main.originals_leased(), "备份结束放下租约");
    assert_eq!(target.snapshots().unwrap().len(), 2);
}

#[test]
fn a_later_backup_replaces_a_damaged_original_of_the_same_size_instead_of_reusing_it() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 3));
    assert_eq!((first.copied, first.reused), (5, 0));
    // 备份目标里的一份原文件坏了一个字节，长度不变。
    let store = backups.path().join("移动盘/kinshoko-backup/originals");
    let damaged = std::fs::read_dir(&store)
        .unwrap()
        .flat_map(|shard| std::fs::read_dir(shard.unwrap().path()).unwrap())
        .map(|file| file.unwrap().path())
        .next()
        .unwrap();
    let mut bytes = std::fs::read(&damaged).unwrap();
    bytes[0] ^= 0xff;
    std::fs::write(&damaged, &bytes).unwrap();

    let second = device.backup(&target, at(1, 3));
    assert!(second.complete, "{:?}", second.problems);
    assert_eq!(
        (second.copied, second.reused),
        (1, 4),
        "坏了的原文件重新复制"
    );
    BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &second.snapshot_id,
            &device.dir.path().join("恢复"),
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
}

/// 备份期间永久删除（#67）：参考图记录照常删掉，原文件留到租约放下之后再清除，快照完整。
#[test]
fn a_permanent_delete_during_a_backup_does_not_remove_the_original_until_the_backup_ends() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let victim = device.main_images[0].clone();
    let original = device.main.original_path(&victim).unwrap();
    device
        .main
        .edit(std::slice::from_ref(&victim), &[ImageEdit::Delete])
        .unwrap();
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let mut deleted = false;
    let report = target
        .run(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            at(0, 3),
            &mut |progress| {
                if progress.done == 0 && !deleted {
                    deleted = true;
                    let ids = std::slice::from_ref(&victim);
                    let preview = device
                        .main
                        .preview_permanent_delete(ids, &device.groups)
                        .unwrap();
                    device
                        .main
                        .permanent_delete(ids, &preview.token, &device.groups)
                        .unwrap();
                    assert!(original.exists(), "租约期间原文件不清除");
                }
            },
        )
        .unwrap();
    assert!(deleted);
    assert!(report.complete, "{:?}", report.problems);
    assert_eq!(report.copied, 5, "快照里的原图都复制到了");
    drop(device.main);
    Library::open(&device.dir.path().join("主库")).unwrap();
    assert!(!original.exists(), "租约放下后清除");
}

#[test]
fn published_snapshot_survives_a_clock_rollback() {
    check_two_backups(at(0, 3));
}

#[test]
fn published_snapshot_survives_a_timestamp_tie() {
    check_two_backups(at(0, 4));
}

fn check_two_backups(second_at: kinshoko_core::backup::Stamp) {
    let device = Device::new();
    let target = target(device.dir.path());
    let first = device.backup(&target, at(0, 4));
    import(&device.main, &device.dir.path().join("later"), &[4]);
    let second = device.backup(&target, second_at);
    assert!(first.complete && second.complete);
    assert_eq!(second.copied, 1);
    let source = BackupSource::Folder(target);
    for (id, count) in [(&second.snapshot_id, 6), (&first.snapshot_id, 5)] {
        let restored = source
            .restore(RestoreRequest::new(
                id,
                &device.dir.path().join(id),
                &device.groups,
                at(1, 3),
                &fresh_catalog(),
            ))
            .unwrap_or_else(|e| panic!("{id}: {e}, removed {:?}", second.removed_snapshots));
        assert_eq!(restored.check.originals.checked, count);
    }
    assert!(second.removed_snapshots.is_empty());
}

#[test]
fn snapshots_are_kept_seven_daily_and_four_weekly() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    // 连续 40 天每天 11:00（东八区）备份，最后一天另外手动备份两次。
    for day in 0..40 {
        device.backup(&target, at(day, 3));
    }
    device.backup(&target, at(39, 5));
    let last = device.backup(&target, at(39, 7));

    let snapshots = target.snapshots().unwrap();
    let kept: Vec<String> = snapshots
        .iter()
        .map(|s| s.created_at.local_date())
        .collect();
    // 第 39 天是 2026-11-13（星期五）。每日：11-07…11-13 各一份（11-13 留最新那份）；
    // 每周：之前 4 周各留最新一份——11-01（周日）、10-25、10-18、10-11。
    assert_eq!(
        kept,
        [
            "2026-11-13",
            "2026-11-12",
            "2026-11-11",
            "2026-11-10",
            "2026-11-09",
            "2026-11-08",
            "2026-11-07",
            "2026-11-01",
            "2026-10-25",
            "2026-10-18",
            "2026-10-11",
        ]
    );
    assert_eq!(snapshots[0].id, last.snapshot_id, "同一天留最新的一份");
    assert!(!last.removed_snapshots.is_empty());
}

#[test]
fn an_original_changed_outside_kinshoko_leaves_the_backup_incomplete_and_unrestorable() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let path = device.main.original_path(&device.main_images[0]).unwrap();
    let mut bytes = std::fs::read(&path).unwrap();
    let n = bytes.len();
    bytes[n - 20] ^= 0xff;
    std::fs::write(&path, bytes).unwrap();

    let report = device.backup(&target, at(0, 3));
    assert!(!report.complete);
    assert_eq!(report.problems.len(), 1, "{:?}", report.problems);
    assert!(target.snapshots().unwrap().is_empty(), "不完整的快照不列出");
    let err = BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &report.snapshot_id,
            &device.dir.path().join("恢复"),
            &device.groups,
            at(1, 1),
            &fresh_catalog(),
        ))
        .unwrap_err();
    assert!(matches!(err, BackupError::Incomplete(_)), "{err}");
}

#[test]
fn a_damaged_backup_is_refused_without_leaving_half_a_library() {
    let device = Device::new();
    device.curate();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let report = device.backup(&target, at(0, 3));
    // 备份目标里的原文件坏了。
    let store = backups.path().join("移动盘/kinshoko-backup/originals");
    for shard in std::fs::read_dir(&store).unwrap() {
        for file in std::fs::read_dir(shard.unwrap().path()).unwrap() {
            std::fs::write(file.unwrap().path(), b"broken").unwrap();
        }
    }

    let groups_before = device.groups.list().unwrap().len();
    let into = device.dir.path().join("恢复");
    assert!(
        BackupSource::Folder(target.clone())
            .restore(RestoreRequest::new(
                &report.snapshot_id,
                &into,
                &device.groups,
                at(1, 1),
                &fresh_catalog()
            ))
            .is_err()
    );
    assert_eq!(device.groups.list().unwrap().len(), groups_before);
    let leftovers = std::fs::read_dir(&into).map(|d| d.count()).unwrap_or(0);
    assert_eq!(leftovers, 0, "恢复失败不留下半个资料库");
}

#[test]
fn a_missing_target_is_reported_and_a_library_on_an_unplugged_drive_is_skipped() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let missing = BackupTarget::new(&backups.path().join("没插的移动盘"));
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let sources = BackupSources {
        libraries: &registry,
        groups: &device.groups,
    };
    let err = missing
        .run(&scope, &sources, at(0, 3), &mut |_| {})
        .unwrap_err();
    assert!(matches!(err, BackupError::TargetUnavailable(_)));
    assert!(
        !backups.path().join("没插的移动盘").exists(),
        "不在别处建立目标"
    );

    let mut moved = registry.clone();
    moved[1].root = device.dir.path().join("拔掉的盘/旧库");
    let report = target(backups.path())
        .run(
            &scope,
            &BackupSources {
                libraries: &moved,
                groups: &device.groups,
            },
            at(0, 3),
            &mut |_| {},
        )
        .unwrap();
    assert!(report.complete);
    assert_eq!(report.skipped.len(), 1);
    assert_eq!(report.skipped[0].library.name, "旧库");
}

#[test]
fn the_capacity_estimate_counts_only_what_the_target_does_not_have_yet() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let sources = BackupSources {
        libraries: &registry,
        groups: &device.groups,
    };
    let before = target.estimate(&scope, &sources).unwrap();
    assert_eq!((before.originals, before.new_originals), (5, 5));
    assert!(before.total_bytes > 0 && before.new_bytes == before.total_bytes);
    device.backup(&target, at(0, 3));
    let after = target.estimate(&scope, &sources).unwrap();
    assert_eq!(after.new_originals, 0);
    assert!(after.new_bytes < before.new_bytes);
}
