//! 清理原文件区时读不了某份完整快照的清单：那份快照引用的原文件不能当成没人引用而删掉，
//! 否则清单恢复可读后这份快照就恢复不了。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/library.rs"]
mod support_library;
use support_library::link_dir;
#[path = "support/restore.rs"]
mod restore_support;
use restore_support::fresh_catalog;

use backup_device::*;

use std::path::Path;

use kinshoko_core::backup::{BackupError, BackupSource, RestoreRequest};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::ImageEdit;

/// 第 0 天备份全部原图，再永久删掉主库的一张，第 1 天备份时第 0 天的清单读不了。
/// 清单恢复后，第 0 天的快照仍要能完整恢复。
fn a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
    break_manifest: impl Fn(&Path),
    mend_manifest: impl Fn(&Path),
) {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 3));
    assert!(first.complete, "{:?}", first.problems);
    let manifest = backups
        .path()
        .join("移动盘")
        .join("kinshoko-backup")
        .join("snapshots")
        .join(&first.snapshot_id)
        .join("manifest.json");
    let saved = std::fs::read(&manifest).unwrap();

    delete_first_image(&device);

    break_manifest(&manifest);
    let second = device.backup(&target, at(1, 3));
    assert!(second.complete, "{:?}", second.problems);
    mend_manifest(&manifest);
    std::fs::write(&manifest, &saved).unwrap();

    let restored = BackupSource::Folder(target.clone())
        .restore(RestoreRequest::new(
            &first.snapshot_id,
            &device.dir.path().join("恢复"),
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .expect("清单读不了时清理不删这份快照的原文件");
    assert_eq!(restored.check.originals.checked, 5);
}

fn delete_first_image(device: &Device) {
    let only_in_first = std::slice::from_ref(&device.main_images[0]);
    device
        .main
        .edit(only_in_first, &[ImageEdit::Delete])
        .unwrap();
    let preview = device
        .main
        .preview_permanent_delete(only_in_first, &device.groups)
        .unwrap();
    device
        .main
        .permanent_delete(only_in_first, &preview.token, &device.groups)
        .unwrap();
}

#[test]
fn an_unparsable_manifest_keeps_the_originals_only_its_snapshot_references() {
    a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
        |manifest| std::fs::write(manifest, b"{\"format\":").unwrap(),
        |_| {},
    );
}

#[test]
fn an_unreadable_manifest_keeps_the_originals_only_its_snapshot_references() {
    // 清单的位置上是一个目录：在每个平台上都读不了。
    a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
        |manifest| {
            std::fs::remove_file(manifest).unwrap();
            std::fs::create_dir(manifest).unwrap();
        },
        |manifest| std::fs::remove_dir(manifest).unwrap(),
    );
}

/// 清单读得了，但有一张原图的哈希记坏了：确认不了它引用的是哪份原文件，也不能删。
#[test]
fn a_damaged_original_record_keeps_the_originals_its_snapshot_references() {
    a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
        |manifest| {
            let mut value: serde_json::Value =
                serde_json::from_slice(&std::fs::read(manifest).unwrap()).unwrap();
            for library in value["libraries"].as_array_mut().unwrap() {
                for original in library["originals"].as_array_mut().unwrap() {
                    original["sha256"] = "坏".into();
                }
            }
            std::fs::write(manifest, value.to_string()).unwrap();
        },
        |_| {},
    );
}

#[test]
fn a_misplaced_manifest_preserves_the_originals_of_the_affected_date() {
    let device = Device::new();
    let target = target(device.dir.path());
    let first = device.backup(&target, at(0, 3));
    assert!(first.complete);
    delete_first_image(&device);
    let second = device.backup(&target, at(1, 3));
    assert!(second.complete);

    // 第二天的清单本身完好，但不能用它判断第一天独有的原图是否还要保留。
    let snapshots = target.dir().join("kinshoko-backup/snapshots");
    let manifest = |id: &str| snapshots.join(id).join("manifest.json");
    let original = manifest(&first.snapshot_id);
    let saved = std::fs::read(&original).unwrap();
    std::fs::copy(manifest(&second.snapshot_id), &original).unwrap();
    let list = target.snapshot_list().unwrap();
    assert_eq!(list.snapshots.len(), 1);
    assert_eq!(list.snapshots[0].id, second.snapshot_id);
    assert_eq!(list.unreadable.len(), 1);
    assert_eq!(list.unreadable[0].id, first.snapshot_id);
    assert_eq!(
        list.unreadable[0].reason.kind,
        ErrorKind::SnapshotManifestMismatch
    );

    let third = device.backup(&target, at(2, 3));
    assert!(third.complete, "{:?}", third.problems);
    std::fs::write(original, saved).unwrap();
    let restored = BackupSource::open(&snapshots.join(&first.snapshot_id))
        .unwrap()
        .restore(RestoreRequest::new(
            &first.snapshot_id,
            &device.dir.path().join("恢复"),
            &device.groups,
            at(3, 1),
            &fresh_catalog(),
        ))
        .expect("放回第一天的清单后应能恢复它独有的原图");
    assert_eq!(restored.check.originals.checked, 5);
}

/// 快照目录旁边的文件（如系统写的 desktop.ini）不是快照，不挡住清理没人引用的原文件。
#[test]
fn a_file_beside_the_snapshots_does_not_stop_the_cleanup() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    device.backup(&target, at(0, 3));
    let layout = backups.path().join("移动盘/kinshoko-backup");
    std::fs::write(layout.join("snapshots/desktop.ini"), b"[.ShellClassInfo]").unwrap();
    let unreferenced = layout.join("originals/00").join("0".repeat(64));
    std::fs::create_dir_all(unreferenced.parent().unwrap()).unwrap();
    std::fs::write(&unreferenced, b"x").unwrap();

    let second = device.backup(&target, at(1, 3));
    assert!(second.complete, "{:?}", second.problems);
    assert!(!unreferenced.exists(), "没人引用的原文件照常清掉");
}

#[test]
fn pruning_leaves_foreign_files_and_linked_shards_alone() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 3));
    assert!(first.complete);
    let layout = target.dir().join("kinshoko-backup");
    let pool = layout.join("originals");
    let before: Vec<_> = std::fs::read_dir(&pool)
        .unwrap()
        .flat_map(|dir| std::fs::read_dir(dir.unwrap().path()).unwrap())
        .map(|file| file.unwrap().path())
        .collect();
    assert_eq!(before.len(), 5);
    delete_first_image(&device);
    let outside = backups.path().join("elsewhere");
    std::fs::create_dir(&outside).unwrap();
    link_dir(&outside, &pool.join("bb"));
    let linked = layout
        .join("snapshots")
        .join("20261005-110000-abcdef.incomplete");
    link_dir(&outside, &linked);
    let foreign = [
        pool.join("library/library.sqlite"),
        pool.join("00/library.sqlite.bak"),
        pool.join("00/00short"),
        pool.join("00").join("1".repeat(64)),
        pool.join("00").join(format!("00{}", "A".repeat(62))),
        outside.join("b".repeat(64)),
        layout.join("snapshots/other.incomplete/library.sqlite"),
        layout.join("snapshots/20261305-110000-abcdef.incomplete/library.sqlite"),
        layout.join("snapshots/20261005-110000-ABCDEF.incomplete/library.sqlite"),
    ];
    for path in &foreign {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"keep").unwrap();
    }

    let second = device.backup(&target, at(0, 4));
    assert!(second.complete, "{:?}", second.problems);
    let lost: Vec<_> = foreign.iter().filter(|p| !p.is_file()).collect();
    assert!(lost.is_empty(), "{lost:?}");
    assert!(linked.is_dir());
    assert_eq!(second.removed_snapshots, [first.snapshot_id]);
    assert_eq!(before.iter().filter(|p| p.exists()).count(), 4);
}

#[test]
fn an_unexpected_library_inside_a_snapshot_or_staging_directory_survives_pruning() {
    let device = Device::new();
    let target = target(device.dir.path());
    let first = device.backup(&target, at(0, 3));
    let snapshots = target.dir().join("kinshoko-backup").join("snapshots");
    let foreign = [
        snapshots
            .join(&first.snapshot_id)
            .join("restored/library.sqlite"),
        snapshots.join("20261005-110000-123456.incomplete/other/library.sqlite"),
    ];
    for path in &foreign {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"keep").unwrap();
    }
    delete_first_image(&device);
    let second = device.backup(&target, at(0, 4));
    assert!(second.complete);
    assert!(foreign.iter().all(|path| path.is_file()));
    assert!(second.removed_snapshots.is_empty());
    let restored = BackupSource::Folder(target)
        .restore(RestoreRequest::new(
            &first.snapshot_id,
            &device.dir.path().join("restore"),
            &device.groups,
            at(1, 3),
            &fresh_catalog(),
        ))
        .unwrap();
    assert_eq!(restored.check.originals.checked, 5);
}

#[test]
fn restore_refuses_managed_directories_even_through_a_directory_link() {
    let device = Device::new();
    let target = target(device.dir.path());
    let saved = device.backup(&target, at(0, 3));
    let layout = target.dir().join("kinshoko-backup");
    let alias = device.dir.path().join("alias");
    link_dir(&layout.join("originals"), &alias);
    let source = BackupSource::Folder(target);
    let restore = |into: &Path| {
        source.restore(RestoreRequest::new(
            &saved.snapshot_id,
            into,
            &device.groups,
            at(1, 3),
            &fresh_catalog(),
        ))
    };
    for into in [
        layout.join("originals"),
        layout.join("snapshots").join(&saved.snapshot_id),
        layout.clone(),
        alias.join("new"),
    ] {
        assert!(
            matches!(restore(&into), Err(BackupError::RestoreIntoBackup)),
            "{into:?}"
        );
    }
    assert!(!alias.join("new").exists());
    assert!(
        restore(&device.dir.path().join("originals"))
            .unwrap()
            .check
            .passed()
    );
}

#[test]
fn a_linked_snapshot_keeps_the_originals_only_it_references() {
    // 快照目录是指向别处的目录链接：恢复照样认它，清理也得读它的清单。
    a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
        |manifest| {
            let snapshot = manifest.parent().unwrap();
            let elsewhere = snapshot.parent().unwrap().parent().unwrap().join("别处");
            std::fs::rename(snapshot, &elsewhere).unwrap();
            link_dir(&elsewhere, snapshot);
        },
        |_| {},
    );
}

#[test]
fn a_snapshot_linked_to_a_missing_folder_keeps_the_originals_only_it_references() {
    // 链接还在、链接过去的文件夹暂时不在：看不清这份快照，也就确认不了它引用哪些原文件。
    a_snapshot_survives_a_backup_that_could_not_read_its_manifest(
        |manifest| {
            let snapshot = manifest.parent().unwrap();
            let elsewhere = snapshot.parent().unwrap().parent().unwrap().join("别处");
            std::fs::rename(snapshot, &elsewhere).unwrap();
            link_dir(&elsewhere, snapshot);
            std::fs::rename(&elsewhere, elsewhere.with_file_name("别处-拔掉")).unwrap();
        },
        |manifest| {
            let elsewhere = manifest
                .parent()
                .unwrap()
                .parent()
                .unwrap()
                .parent()
                .unwrap()
                .join("别处");
            std::fs::rename(elsewhere.with_file_name("别处-拔掉"), &elsewhere).unwrap();
        },
    );
}
