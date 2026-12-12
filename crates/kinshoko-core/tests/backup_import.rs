//! 把备份文件夹交给普通导入（用户报告：备份交给别人导入后文件夹全没了）：导入前认出备份，从它恢复
//! 最新的完整快照成新资料库；嵌在更深处的备份也不会被拆成散图。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::*;

use std::collections::BTreeSet;

use kinshoko_core::Library;
use kinshoko_core::backup::{BackupError, BackupSource, BackupTarget, RestoreRequest, target_of};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{ImportItem, ImportOutcome, ImportSource};
use restore_support::fresh_catalog;

/// 别人把备份文件夹当普通图片导入时，按哈希存放的原图不会被当散图导入（文件夹、备注、回收站都会丢），
/// 而是指向“恢复”；同一次导入里的其它图片照常导入。
#[test]
fn importing_a_backup_folder_points_to_restore_instead_of_flattening_its_originals() {
    let device = Device::new();
    device.curate();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    assert!(device.backup(&target, at(0, 1)).complete);

    let other = Library::create(&device.dir.path().join("别人的库"), "别人").unwrap();
    other.set_safe_mode(false);
    let picture = png(&device.dir.path().join("别的图.png"), 99);
    let layout = backups.path().join("移动盘").join("kinshoko-backup");
    for chosen in [
        backups.path().join("移动盘"),
        layout.clone(),
        layout.join("originals"),
        layout.join("snapshots"),
    ] {
        let report = other
            .import(ImportSource {
                paths: vec![chosen.clone(), picture.clone()],
            })
            .wait();
        let refused: Vec<&ImportItem> = report.items.iter().filter(|i| i.path != picture).collect();
        assert_eq!(refused.len(), 1, "{chosen:?}: {:?}", report.items);
        assert_eq!(refused[0].path, layout, "{chosen:?}");
        assert!(
            matches!(
                &refused[0].outcome,
                ImportOutcome::ReadFailed { reason } if reason.kind == ErrorKind::ImportBackupFolder
            ),
            "{chosen:?}: {:?}",
            refused[0].outcome
        );
        let sidebar = other.sidebar().unwrap();
        assert_eq!(
            (sidebar.all, sidebar.trash),
            (1, 0),
            "{chosen:?}: 只导入了别的图"
        );
    }
}

/// 把备份文件夹拖进导入时，导入前就认出它（备份目标本身、`kinshoko-backup/` 或里面的文件夹都算），
/// 再从这个位置把最新的完整快照恢复成新图库，文件夹、备注与回收站原样回来。
#[test]
fn a_backup_folder_chosen_for_import_restores_its_latest_snapshot_with_folders() {
    let device = Device::new();
    device.curate();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    assert!(device.backup(&target, at(0, 1)).complete);
    device.main.create_folder("第二次", None).unwrap();
    assert!(device.backup(&target, at(1, 1)).complete);

    let drive = backups.path().join("移动盘");
    let layout = drive.join("kinshoko-backup");
    let picture = png(&device.dir.path().join("别的图.png"), 99);
    for chosen in [
        drive.clone(),
        layout.clone(),
        layout.join("originals"),
        layout.join("snapshots"),
    ] {
        let source = ImportSource {
            paths: vec![chosen.clone(), picture.clone()],
        };
        assert_eq!(
            source.backups(),
            vec![chosen.clone()],
            "只认出备份，不算别的图"
        );
        assert_eq!(target_of(&chosen), Some(drive.clone()), "{chosen:?}");
    }
    assert_eq!(target_of(&picture), None);
    assert_eq!(target_of(device.dir.path()), None);
    let mixed = drive.join("移动盘里的图.png");
    std::fs::copy(&picture, &mixed).unwrap();
    assert!(
        ImportSource {
            paths: vec![drive.clone()]
        }
        .backups()
        .is_empty(),
        "备份目标里还有别的图时整个文件夹照常导入，导入时跳过其中的备份"
    );
    std::fs::remove_file(&mixed).unwrap();

    let found = BackupTarget::new(&target_of(&layout.join("originals")).unwrap());
    let latest = found.latest_snapshot().unwrap();
    let into = device.dir.path().join("恢复");
    let restored = BackupSource::Folder(found)
        .restore(RestoreRequest::new(
            &latest.id,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    let main = restored
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    let copy = Library::open(&main.library.root).unwrap();
    copy.set_safe_mode(false);
    let names: BTreeSet<String> = copy
        .sidebar()
        .unwrap()
        .folders
        .into_iter()
        .map(|f| f.name)
        .collect();
    assert_eq!(
        names,
        BTreeSet::from(["眼睛".to_string(), "第二次".to_string()]),
        "恢复的是最新快照"
    );
    assert_eq!(
        copy.image(&device.main_images[0]).unwrap(),
        device.main.image(&device.main_images[0]).unwrap(),
        "备注与文件夹归属都在"
    );
}

#[test]
fn selecting_a_date_without_its_original_pool_fails_before_showing_restore_choices() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let date = device.backup(&target, at(0, 1));
    assert!(date.complete);
    let layout = backups.path().join("移动盘/kinshoko-backup");
    std::fs::remove_dir_all(layout.join("originals")).unwrap();
    let chosen = layout.join("snapshots").join(&date.snapshot_id);

    let error = BackupSource::open(&chosen)
        .and_then(|source| source.snapshots())
        .unwrap_err();
    assert!(matches!(
        ErrorKind::from(error),
        ErrorKind::BackupFolderRequired
    ));
}

#[test]
fn a_date_folder_copied_on_its_own_is_recognized_as_an_incomplete_backup() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let date = device.backup(&target(backups.path()), at(0, 1));
    assert!(date.complete);
    let original = backups
        .path()
        .join("移动盘/kinshoko-backup/snapshots")
        .join(&date.snapshot_id);
    let chosen = backups.path().join(&date.snapshot_id);
    std::fs::rename(original, &chosen).unwrap();

    let ordinary = backups.path().join("other");
    std::fs::create_dir(&ordinary).unwrap();
    std::fs::write(ordinary.join("manifest.json"), br#"{"format":"other"}"#).unwrap();
    let source = ImportSource {
        paths: vec![chosen.clone(), ordinary],
    };
    assert_eq!(source.backups().as_slice(), std::slice::from_ref(&chosen));
    let error = BackupSource::open(&chosen)
        .and_then(|source| source.snapshots())
        .unwrap_err();
    assert!(matches!(
        ErrorKind::from(error),
        ErrorKind::BackupFolderRequired
    ));
}

#[test]
fn choosing_an_older_date_only_offers_and_restores_that_date() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 1));
    device.main.create_folder("第二天才有", None).unwrap();
    let second = device.backup(&target, at(1, 1));
    assert!(first.complete && second.complete);
    let layout = target.dir().join("kinshoko-backup");
    let all_dates = BackupSource::open(&layout).unwrap().snapshots().unwrap();
    assert_eq!(
        all_dates
            .iter()
            .map(|summary| &summary.id)
            .collect::<Vec<_>>(),
        [&second.snapshot_id, &first.snapshot_id],
    );
    let chosen = layout.join("snapshots").join(&first.snapshot_id);
    let manifest = chosen.join("manifest.json");
    let before = std::fs::read(&manifest).unwrap();
    let source = BackupSource::open(&chosen).unwrap();
    let previews = source.snapshots().unwrap();
    assert_eq!(
        previews
            .iter()
            .map(|summary| &summary.id)
            .collect::<Vec<_>>(),
        [&first.snapshot_id],
    );

    let into = device.dir.path().join("恢复");
    let catalog = fresh_catalog();
    assert!(matches!(
        source.restore(RestoreRequest::new(
            &second.snapshot_id,
            &into,
            &device.groups,
            at(2, 1),
            &catalog,
        )),
        Err(BackupError::UnknownSnapshot)
    ));
    assert!(!into.exists());

    let restored = source
        .restore(RestoreRequest::new(
            &first.snapshot_id,
            &into,
            &device.groups,
            at(2, 1),
            &catalog,
        ))
        .unwrap();
    assert_eq!(restored.snapshot_id, first.snapshot_id);
    assert!(restored.check.passed());
    let main = restored
        .libraries
        .iter()
        .find(|library| library.old_id == device.main.info().id)
        .unwrap();
    let copy = Library::open(&main.library.root).unwrap();
    assert!(copy.sidebar().unwrap().folders.is_empty());
    assert_eq!(std::fs::read(&manifest).unwrap(), before);
}

#[test]
#[cfg(windows)]
fn a_date_path_with_a_different_directory_case_still_only_offers_that_date() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 1));
    let second = device.backup(&target, at(1, 1));
    assert!(first.complete && second.complete);
    for layout in ["kinshoko-backup/Snapshots", "Kinshoko-Backup/snapshots"] {
        let chosen = target.dir().join(layout).join(&first.snapshot_id);
        let previews = BackupSource::open(&chosen).unwrap().snapshots().unwrap();
        assert_eq!(
            previews
                .iter()
                .map(|summary| &summary.id)
                .collect::<Vec<_>>(),
            [&first.snapshot_id],
        );
    }
}

#[test]
fn a_date_whose_manifest_belongs_to_another_date_is_refused() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 1));
    let second = device.backup(&target, at(1, 1));
    assert!(first.complete && second.complete);
    let snapshots = target.dir().join("kinshoko-backup/snapshots");
    let chosen = snapshots.join(&first.snapshot_id);
    std::fs::copy(
        snapshots.join(&second.snapshot_id).join("manifest.json"),
        chosen.join("manifest.json"),
    )
    .unwrap();

    let error = BackupSource::open(&chosen)
        .unwrap()
        .snapshots()
        .unwrap_err();
    assert!(matches!(
        ErrorKind::from(error),
        ErrorKind::SnapshotIncomplete { cause }
            if matches!(*cause, ErrorKind::SnapshotManifestMismatch)
    ));
}

#[test]
fn a_date_with_a_missing_or_damaged_original_names_it_without_publishing_a_library() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let date = device.backup(&target, at(0, 1));
    assert!(date.complete);
    let info = device.main.info();
    let dependencies = Library::dependencies_at(&info.root, &info.id).unwrap();
    let file = &dependencies.originals[0].file;
    let layout = target.dir().join("kinshoko-backup");
    let stored = layout
        .join("originals")
        .join(&file.sha256[..2])
        .join(&file.sha256);
    let chosen = layout.join("snapshots").join(&date.snapshot_id);
    let source = BackupSource::open(&chosen).unwrap();
    let into = device.dir.path().join("恢复");
    let catalog = fresh_catalog();
    let restore = || {
        ErrorKind::from(
            source
                .restore(RestoreRequest::new(
                    &date.snapshot_id,
                    &into,
                    &device.groups,
                    at(1, 1),
                    &catalog,
                ))
                .unwrap_err(),
        )
    };

    std::fs::remove_file(&stored).unwrap();
    assert!(matches!(
        restore(),
        ErrorKind::SnapshotIncomplete { cause }
            if matches!(cause.as_ref(), ErrorKind::CheckLibraryProblem { name, cause }
                if name == &info.name && matches!(cause.as_ref(), ErrorKind::CheckOriginalMissing { file: key } if key == &file.key))
    ));
    assert!(!into.exists());

    std::fs::write(&stored, b"damaged").unwrap();
    assert!(matches!(
        restore(),
        ErrorKind::RestoredOriginalMismatch { file: key } if key == file.key
    ));
    assert!(std::fs::read_dir(&into).unwrap().next().is_none());
}

#[test]
fn a_backup_target_without_a_complete_snapshot_has_no_latest() {
    let backups = tempfile::tempdir().unwrap();
    assert!(matches!(
        target(backups.path()).latest_snapshot(),
        Err(BackupError::TargetUnavailable(_) | BackupError::UnknownSnapshot)
    ));
}

/// 盘符根目录当备份目标时，Windows 自带的隐藏文件夹（`System Volume Information` 等）不妨碍认出备份。
#[cfg(windows)]
#[test]
fn a_backup_drive_with_windows_hidden_folders_is_still_a_whole_backup() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    assert!(device.backup(&target, at(0, 1)).complete);
    let drive = backups.path().join("移动盘");
    let system = drive.join("System Volume Information");
    std::fs::create_dir(&system).unwrap();
    assert!(
        !kinshoko_core::backup::is_whole_backup(&drive),
        "看得见的文件夹照常导入"
    );
    let hidden = std::process::Command::new("attrib")
        .arg("+h")
        .arg(&system)
        .status()
        .unwrap();
    assert!(hidden.success());
    assert!(kinshoko_core::backup::is_whole_backup(&drive));
}
