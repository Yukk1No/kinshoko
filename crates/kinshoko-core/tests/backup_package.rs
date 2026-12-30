//! 备份包（ADR 0019–0021）：所选图库（含回收站）、关联参考组与偏好设置封进一个文件；拿着这个
//! 文件、脱离原机器与自动备份计划恢复成独立副本，可按图库、参考组勾选。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;
#[path = "backup_package_selection.rs"]
mod selection;

use backup_device::*;
use restore_support::fresh_catalog;

use std::cell::Cell;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use kinshoko_core::backup::{
    BackupError, BackupSource, BackupSources, PackageExport, PackageExportReport, RestoreRequest,
    RestoreSelection, ScopeSelection, Uncovered, compute_scope, export_backup_package,
    is_zipped_backup_folder, restored_copies,
};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::package::{PackageError, VolumeLimits};
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::{Library, RegisteredLibrary};

const SETTINGS: &[u8] = b"{\"format\":\"kinshoko-application-settings\",\"version\":1}";

fn export(
    device: &Device,
    out: &Path,
    volume: VolumeLimits,
) -> Result<PackageExportReport, BackupError> {
    export_with(device, out, volume, &|| false)
}

fn export_with(
    device: &Device,
    out: &Path,
    volume: VolumeLimits,
    cancel: &dyn Fn() -> bool,
) -> Result<PackageExportReport, BackupError> {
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
    let report = export_backup_package(
        &PackageExport {
            scope: &scope,
            sources: &sources,
            catalog: None,
            settings: Some(SETTINGS),
            at: at(0, 1),
            volume,
        },
        out,
        cancel,
        &mut |_| {},
    )?;
    assert_eq!(report.path, out);
    assert_eq!(report.libraries.len(), 2);
    assert_eq!(report.groups.len(), 2);
    assert!(report.settings);
    Ok(report)
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

fn folders(root: &Path) -> Vec<String> {
    let copy = Library::open(root).unwrap();
    copy.set_safe_mode(false);
    copy.sidebar()
        .unwrap()
        .folders
        .into_iter()
        .map(|f| f.name)
        .collect()
}

fn registered(report: &kinshoko_core::backup::RestoredBatch) -> Vec<RegisteredLibrary> {
    report
        .libraries
        .iter()
        .map(|l| RegisteredLibrary {
            id: l.library.id.clone(),
            name: l.library.name.clone(),
            root: l.library.root.clone(),
        })
        .collect()
}

/// 改写包里的根清单（模拟别的版本写出的包）。
fn rewrite_root(package: &Path, to: &Path, edit: impl Fn(&mut serde_json::Value)) {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut writer = zip::ZipWriter::new(std::fs::File::create(to).unwrap());
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).unwrap();
        let name = entry.name().to_string();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if name == "manifest.json" {
            let mut value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            edit(&mut value);
            bytes = serde_json::to_vec(&value).unwrap();
        }
        writer
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.finish().unwrap();
}

#[test]
fn a_backup_file_restores_on_another_machine_without_the_original() {
    let out_dir = tempfile::tempdir().unwrap();
    let file = out_dir.path().join("备份.ksk");
    let snapshot_id;
    let created_at;
    {
        let device = Device::new();
        device.curate();
        created_at = device
            .groups
            .list()
            .unwrap()
            .into_iter()
            .find(|g| g.name == "眼睛参考")
            .unwrap()
            .created_at;
        let bytes = export(&device, &file, VolumeLimits::default())
            .unwrap()
            .bytes;
        assert_eq!(bytes, std::fs::metadata(&file).unwrap().len());
        // 只有成品：临时文件与快照工作目录都清掉了。
        assert_eq!(names(out_dir.path()), vec!["备份.ksk"]);
        assert!(!is_zipped_backup_folder(&file));
        let source = BackupSource::open(&file).unwrap();
        let snapshots = source.snapshots().unwrap();
        assert_eq!(snapshots.len(), 1);
        snapshot_id = snapshots[0].id.clone();
    } // 原机器的图库与参考组都不在了。

    let new_machine = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&new_machine.path().join("reference-groups")).unwrap();
    let BackupSource::Package(package) = BackupSource::open(&file).unwrap() else {
        panic!("应认成备份包");
    };
    assert_eq!(package.settings().unwrap().as_deref(), Some(SETTINGS));
    let preview = package.preview();
    assert!(preview.settings);
    assert!(preview.skipped_sections.is_empty());
    let cross = preview
        .snapshot
        .groups
        .iter()
        .find(|g| g.name == "眼睛参考")
        .unwrap();
    let deps = preview
        .group_libraries
        .iter()
        .find(|g| g.group == cross.id)
        .unwrap();
    assert_eq!(deps.libraries.len(), 2);
    assert_eq!(deps.created_at, Some(created_at));

    let into = new_machine.path().join("图库");
    let report = BackupSource::Package(package)
        .restore(RestoreRequest::new(
            &snapshot_id,
            &into,
            &groups,
            at(1, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!(report.libraries.len(), 2);
    assert_eq!(report.groups.len(), 2);
    let restored = report.groups.iter().find(|g| g.old_id == cross.id).unwrap();
    assert_eq!(restored.created_at, created_at);
    let main = report
        .libraries
        .iter()
        .find(|l| l.library.name.starts_with("主库"))
        .unwrap();
    assert_eq!(folders(&main.library.root), vec!["眼睛"]);
    // 回收站里的图也带回来了。
    assert!(report.check.originals.checked >= 5);

    let copies = restored_copies(&registered(&report), &groups, &snapshot_id);
    assert_eq!(copies.libraries.len(), 2);
    assert_eq!(copies.groups.len(), 2);
    let waiting = kinshoko_core::backup::UnregisteredRestore {
        restore_id: "batch".into(),
        libraries: vec![kinshoko_core::backup::UnregisteredLibrary {
            id: main.library.id.clone(),
            name: main.library.name.clone(),
            root: main.library.root.clone(),
            reason: kinshoko_core::error_projection::Failure::system("read-only"),
        }],
    };
    let mut preview = restored_copies(&[], &groups, &snapshot_id);
    preview.include_waiting(vec![waiting.clone()], &snapshot_id);
    assert!(preview.libraries.is_empty());
    assert_eq!(preview.waiting, std::slice::from_ref(&waiting));
    preview.include_waiting(vec![waiting], "other");
    assert!(preview.waiting.is_empty());
    assert!(restored_copies(&registered(&report), &groups, "别的恢复点").is_empty());
}

#[test]
fn an_unreadable_group_left_out_of_the_export_is_reported() {
    let device = Device::new();
    device.curate();
    let groups_dir = device.dir.path().join("reference-groups");
    std::fs::write(groups_dir.join("g-bad.json"), b"{").unwrap();
    let out = tempfile::tempdir().unwrap();
    let report = export(
        &device,
        &out.path().join("备份.ksk"),
        VolumeLimits::default(),
    )
    .unwrap();
    assert!(
        report
            .uncovered
            .iter()
            .any(|u| matches!(u, Uncovered::UnreadableGroup { group, .. } if group.id == "g-bad")),
        "{:?}",
        report.uncovered
    );
}

#[test]
fn cancelling_leaves_no_file_and_keeps_an_existing_one() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    std::fs::write(&file, b"old").unwrap();
    let calls = Cell::new(0);
    let result = export_with(&device, &file, VolumeLimits::default(), &|| {
        calls.set(calls.get() + 1);
        calls.get() > 2
    });
    assert!(matches!(
        result,
        Err(BackupError::Package(PackageError::Cancelled))
    ));
    assert_eq!(names(out.path()), vec!["备份.ksk"]);
    assert_eq!(std::fs::read(&file).unwrap(), b"old");
}

/// 恢复读不回的内容在导出时就拒绝，原有的同名文件逐字节不变。
#[test]
fn an_export_a_restore_could_not_read_keeps_the_existing_file() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    export(&device, &file, VolumeLimits::default()).unwrap();
    let previous = std::fs::read(&file).unwrap();

    let settings = vec![b' '; (64 << 20) + 1];
    let registry = device.registry();
    let error = export_backup_package(
        &PackageExport {
            scope: &compute_scope(&registry, &[], &ScopeSelection::All),
            sources: &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            catalog: None,
            settings: Some(&settings),
            at: at(0, 2),
            volume: VolumeLimits::default(),
        },
        &file,
        &|| false,
        &mut |_| {},
    )
    .unwrap_err();
    assert!(matches!(error, BackupError::TargetWrite(_)), "{error:?}");
    assert_eq!(names(out.path()), vec!["备份.ksk"]);
    assert!(std::fs::read(&file).unwrap() == previous);
}

#[test]
fn cancelling_after_the_new_package_is_complete_preserves_the_previous_backup() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    let previous_folder = device.main.create_folder("Previous", None).unwrap();
    let previous = export(&device, &file, VolumeLimits::default()).unwrap();
    let previous_bytes = std::fs::read(&file).unwrap();
    device.main.delete_folder(&previous_folder).unwrap();

    let result = export_with(&device, &file, VolumeLimits::default(), &|| {
        completed_temporary_package(out.path()).is_some()
    });

    let previous_preserved = std::fs::read(&file).unwrap() == previous_bytes;
    assert!(
        matches!(result, Err(BackupError::Package(PackageError::Cancelled))) && previous_preserved,
        "expected cancellation and an unchanged previous backup, got {result:?}; previous backup preserved: {previous_preserved}"
    );
    assert_eq!(names(out.path()), vec!["备份.ksk"]);

    let replacement = export(&device, &file, VolumeLimits::default()).unwrap();
    assert_ne!(replacement.package_id, previous.package_id);
    let published = kinshoko_core::package::PackageReader::open(&file).unwrap();
    assert_eq!(published.manifest().package_id, replacement.package_id);
    assert_eq!(names(out.path()), vec!["备份.ksk"]);
}

#[test]
fn cancelling_after_the_new_package_is_complete_leaves_no_new_file() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");

    let result = export_with(&device, &file, VolumeLimits::default(), &|| {
        completed_temporary_package(out.path()).is_some()
    });

    let remaining = names(out.path());
    assert!(
        matches!(result, Err(BackupError::Package(PackageError::Cancelled)))
            && remaining.is_empty(),
        "expected cancellation and an empty destination, got {result:?}; remaining: {remaining:?}"
    );
}

fn completed_temporary_package(dir: &Path) -> Option<PathBuf> {
    // Signal cancellation at a readable ZIP directory and root manifest.
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| {
            path.extension().is_some_and(|ext| ext == "partial")
                && kinshoko_core::package::PackageReader::open(path).is_ok()
        })
}

#[cfg(windows)]
#[path = "backup_package_cleanup.rs"]
mod cleanup;

#[cfg(windows)]
#[test]
fn late_cancellation_reports_cleanup_blocked_for_both_backup_temporary_paths() {
    cleanup::with_isolated_sink();
}

#[test]
fn space_and_single_file_limits_are_checked_before_writing() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    let no_space = export(
        &device,
        &file,
        VolumeLimits {
            free_bytes: Some(1024),
            max_file_size: None,
        },
    );
    let Err(BackupError::Package(error @ PackageError::NoSpace { needed, free: 1024 })) = no_space
    else {
        panic!("应先报空间不够：{no_space:?}");
    };
    assert_eq!(
        ErrorKind::from(error),
        ErrorKind::FileNoSpace {
            missing: needed - 1024
        }
    );
    let fat32 = export(
        &device,
        &file,
        VolumeLimits {
            free_bytes: None,
            max_file_size: Some(1024),
        },
    );
    assert!(matches!(
        fat32,
        Err(BackupError::Package(PackageError::TooLargeForVolume { .. }))
    ));
    assert!(names(out.path()).is_empty());
}

#[test]
fn a_changed_original_stops_the_export() {
    let device = Device::new();
    device.curate();
    let info = device.old.info().clone();
    let deps = Library::dependencies_at(&info.root, &info.id).unwrap();
    std::fs::write(&deps.originals[0].source, b"changed outside Kinshoko").unwrap();
    let out = tempfile::tempdir().unwrap();
    let result = export(
        &device,
        &out.path().join("备份.ksk"),
        VolumeLimits::default(),
    );
    let Err(error @ BackupError::Problems(_)) = result else {
        panic!("原图变了不应发布：{result:?}");
    };
    let ErrorKind::BackupProblems { problems } = ErrorKind::from(error) else {
        panic!();
    };
    assert!(matches!(
        &problems[..],
        [ErrorKind::BackupOriginalProblem { name, cause, .. }]
            if name == "旧库" && **cause == ErrorKind::BackupOriginalChanged
    ));
    assert!(names(out.path()).is_empty());
}

#[test]
fn newer_packages_ask_for_an_update_instead_of_falling_back() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    export(&device, &file, VolumeLimits::default()).unwrap();

    let needs_update = |edit: &dyn Fn(&mut serde_json::Value)| {
        let changed = out.path().join("改过.ksk");
        rewrite_root(&file, &changed, edit);
        let result = BackupSource::open(&changed);
        assert!(
            matches!(result, Err(BackupError::Package(PackageError::NeedsUpdate))),
            "{:?}",
            result.err()
        );
        assert_eq!(
            ErrorKind::from(result.err().unwrap()),
            ErrorKind::FileNeedsUpdate
        );
    };
    needs_update(&|v| {
        v["requiredFeatures"]
            .as_array_mut()
            .unwrap()
            .push("将来的能力".into())
    });
    needs_update(&|v| v["formatVersion"] = 99.into());
    needs_update(&|v| v["kind"] = "library".into());
    needs_update(&|v| {
        v["sections"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"name": "将来必需", "required": true, "entry": "future/"}))
    });

    // 不认识的可选段：预览里列出，主体照常恢复。
    let optional = out.path().join("可选.ksk");
    rewrite_root(&file, &optional, |v| {
        v["sections"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"name": "将来可选", "required": false, "entry": "future/"}))
    });
    let BackupSource::Package(package) = BackupSource::open(&optional).unwrap() else {
        panic!();
    };
    assert_eq!(package.preview().skipped_sections, vec!["将来可选"]);
    let target = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&target.path().join("reference-groups")).unwrap();
    let id = package.snapshot_id().to_string();
    let report = BackupSource::Package(package)
        .restore(RestoreRequest::new(
            &id,
            &target.path().join("图库"),
            &groups,
            at(1, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed());
}

#[test]
fn a_damaged_original_inside_the_file_is_not_restored() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    export(&device, &file, VolumeLimits::default()).unwrap();
    // 把一张原图的条目改成别的字节（长度不变，CRC 也重算），只有内容哈希能发现。
    let damaged = out.path().join("坏.ksk");
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&file).unwrap()).unwrap();
    let mut writer = zip::ZipWriter::new(std::fs::File::create(&damaged).unwrap());
    let mut changed = false;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).unwrap();
        let name = entry.name().to_string();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if !changed && name.starts_with("originals/") {
            bytes.iter_mut().for_each(|b| *b = !*b);
            changed = true;
        }
        writer
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.finish().unwrap();
    let source = BackupSource::open(&damaged).unwrap();
    let id = source.snapshots().unwrap()[0].id.clone();
    let target = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&target.path().join("reference-groups")).unwrap();
    let into: PathBuf = target.path().join("图库");
    assert!(
        source
            .restore(RestoreRequest::new(
                &id,
                &into,
                &groups,
                at(1, 1),
                &fresh_catalog(),
            ))
            .is_err()
    );
    assert!(names(&into).is_empty());
    assert!(groups.list().unwrap().is_empty());
}

#[test]
fn backup_counts_shared_originals_per_reference_but_packages_them_once() {
    let device = Device::new();
    device.curate();
    import(&device.old, &device.dir.path().join("shared"), &[1]);
    let folder = target(device.dir.path());
    let first = device.backup(&folder, at(0, 1));
    assert!(first.complete);
    assert_eq!((first.copied, first.reused), (5, 1));
    let second = device.backup(&folder, at(0, 2));
    assert_eq!((second.copied, second.reused), (0, 6));
    let out = device.dir.path().join("shared.kinshoko-backup");
    let report = export(&device, &out, VolumeLimits::default()).unwrap();
    assert_eq!(report.originals, 5);
    let mut archive = zip::ZipArchive::new(std::fs::File::open(out).unwrap()).unwrap();
    let manifest: serde_json::Value =
        serde_json::from_reader(archive.by_name("snapshot/manifest.json").unwrap()).unwrap();
    let libraries = manifest["libraries"].as_array().unwrap();
    assert_eq!(libraries.len(), 2);
    assert!(
        libraries
            .iter()
            .all(|lib| lib["originals"].as_array().unwrap().len() == 3)
    );
}

#[test]
fn backup_retries_a_shared_original_after_the_first_library_copy_fails() {
    let device = Device::new();
    import(&device.old, &device.dir.path().join("shared"), &[1]);
    let path = device.main.original_path(&device.main_images[0]).unwrap();
    std::fs::write(path, b"damaged").unwrap();

    let folder = target(device.dir.path());
    let report = device.backup(&folder, at(0, 1));
    assert!(!report.complete);
    assert_eq!((report.copied, report.reused), (5, 0));
    assert_eq!(report.problems.len(), 1);
    assert!(matches!(
        &report.problems[0].kind,
        ErrorKind::BackupOriginalProblem { name, .. } if name == &device.main.info().name
    ));
    assert!(folder.snapshots().unwrap().is_empty());
}
