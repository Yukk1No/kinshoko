//! 恢复旧备份（备份文件夹或手动压成的 ZIP）时报告原图写了多少，画师可以中途取消；取消后本设备
//! 回到恢复前：没有新图库文件夹、暂存或新参考组，之后照常能恢复同一天。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/group_fixture.rs"]
mod group_fixture;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::*;
use restore_support::fresh_catalog;

use std::cell::{Cell, RefCell};
use std::io::Write;
use std::path::{Path, PathBuf};

use kinshoko_core::backup::{
    BackupError, BackupSource, PackageProgress, RestoreControl, RestoreRequest,
};
use kinshoko_core::error_projection::ErrorKind;

/// 本设备做一次备份，返回 `kinshoko-backup/` 与快照 id。
fn one_backup(device: &Device, backups: &Path) -> (PathBuf, String) {
    device.curate();
    let target = target(backups);
    let report = device.backup(&target, at(0, 1));
    assert!(report.complete);
    (target.dir().join("kinshoko-backup"), report.snapshot_id)
}

/// 把 `dir` 下的文件压进 ZIP（条目名带 `kinshoko-backup/` 前缀）。
fn zip_folder(dir: &Path, to: &Path) -> PathBuf {
    fn files(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                files(&path, out);
            } else {
                out.push(path);
            }
        }
    }
    let mut writer = zip::ZipWriter::new(std::fs::File::create(to).unwrap());
    let mut all = Vec::new();
    files(dir, &mut all);
    for path in all {
        let rel = path
            .strip_prefix(dir)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        writer
            .start_file(
                format!("kinshoko-backup/{rel}"),
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        writer.write_all(&std::fs::read(&path).unwrap()).unwrap();
    }
    writer.finish().unwrap();
    to.to_path_buf()
}

fn entries(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|d| {
            d.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

/// 两种旧来源：备份文件夹本身，和它手动压成的 ZIP。
fn sources(layout: &Path, out: &Path) -> Vec<(&'static str, PathBuf)> {
    vec![
        ("文件夹", layout.to_path_buf()),
        ("ZIP", zip_folder(layout, &out.join("备份.zip"))),
    ]
}

/// 原图写多少报多少：从小到大，最后一次写满总量，总量就是快照里各库原图的字节数之和。
#[test]
fn restoring_an_old_backup_reports_bytes_of_originals_written() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, snapshot) = one_backup(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let catalog = fresh_catalog();
    for (name, path) in sources(&layout, out.path()) {
        let source = BackupSource::open(&path).unwrap();
        let seen: RefCell<Vec<PackageProgress>> = RefCell::new(Vec::new());
        let into = device.dir.path().join(format!("恢复-{name}"));
        let report = source
            .restore(RestoreRequest {
                control: RestoreControl {
                    committing: &|| {},
                    cancelled: &|| false,
                    progress: &|p| seen.borrow_mut().push(p),
                },
                ..RestoreRequest::new(&snapshot, &into, &device.groups, at(1, 1), &catalog)
            })
            .unwrap();
        let seen = seen.into_inner();
        assert!(report.check.passed(), "{name}: {:?}", report.check);
        let total = seen.first().expect("至少报一次").total_bytes;
        assert!(total > 0, "{name}");
        assert!(seen.iter().all(|p| p.total_bytes == total), "{name}");
        assert!(
            seen.windows(2).all(|w| w[0].done_bytes <= w[1].done_bytes),
            "{name}: {seen:?}"
        );
        assert_eq!(seen.last().unwrap().done_bytes, total, "{name}");
        // 总量是写进恢复出的图库的原图字节数。
        let written: u64 = report
            .libraries
            .iter()
            .flat_map(|l| walk(&l.library.root.join("originals")))
            .map(|f| std::fs::metadata(f).unwrap().len())
            .sum();
        assert_eq!(total, written, "{name}");
    }
}

fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(read) = std::fs::read_dir(dir) {
        for entry in read.flatten() {
            let path = entry.path();
            if path.is_dir() {
                out.extend(walk(&path));
            } else {
                out.push(path);
            }
        }
    }
    out
}

/// 写了第一张原图后取消：以 `RestoreCancelled` 结束，恢复位置里什么也不留，参考组不多，随后
/// 再恢复同一天能成功。
#[test]
fn cancelling_while_originals_are_written_leaves_the_device_as_before() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, snapshot) = one_backup(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let catalog = fresh_catalog();
    for (name, path) in sources(&layout, out.path()) {
        let source = BackupSource::open(&path).unwrap();
        let groups_before = device.groups.list().unwrap().len();
        let into = device.dir.path().join(format!("取消-{name}"));
        std::fs::create_dir_all(&into).unwrap();
        let cancel = Cell::new(false);
        let error = source
            .restore(RestoreRequest {
                control: RestoreControl {
                    committing: &|| panic!("cancelled restore committed"),
                    cancelled: &|| cancel.get(),
                    progress: &|p| {
                        if p.done_bytes > 0 {
                            cancel.set(true);
                        }
                    },
                },
                ..RestoreRequest::new(&snapshot, &into, &device.groups, at(1, 1), &catalog)
            })
            .unwrap_err();
        assert!(matches!(error, BackupError::Cancelled), "{name}: {error:?}");
        assert_eq!(ErrorKind::from(error), ErrorKind::RestoreCancelled);
        assert!(entries(&into).is_empty(), "{name}: {:?}", entries(&into));
        assert_eq!(device.groups.list().unwrap().len(), groups_before, "{name}");

        let again = source
            .restore(RestoreRequest::new(
                &snapshot,
                &into,
                &device.groups,
                at(1, 2),
                &catalog,
            ))
            .unwrap();
        assert!(again.check.passed(), "{name}: {:?}", again.check);
    }
}

/// 开始前就取消（画师点了取消、恢复刚排上）：不动本设备。
#[test]
fn cancelling_before_anything_is_written_restores_nothing() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, snapshot) = one_backup(&device, backups.path());
    let into = device.dir.path().join("恢复");
    let error = BackupSource::open(&layout)
        .unwrap()
        .restore(RestoreRequest {
            control: RestoreControl {
                committing: &|| panic!("cancelled restore committed"),
                cancelled: &|| true,
                progress: &|_| {},
            },
            ..RestoreRequest::new(&snapshot, &into, &device.groups, at(1, 1), &fresh_catalog())
        })
        .unwrap_err();
    assert!(matches!(error, BackupError::Cancelled), "{error:?}");
    assert!(entries(&into).is_empty(), "{:?}", entries(&into));
}

#[test]
fn captures_only_commit_after_the_last_cancel_check_before_publication() {
    use kinshoko_core::backup::RestoreSelection;
    use kinshoko_core::desktop::{CaptureHistory, PinContent, Screenshot};
    let device = Device::new();
    let mut history = CaptureHistory::open(&device.dir.path().join("captures")).unwrap();
    let capture = history
        .add(&Screenshot {
            image: image::RgbaImage::new(16, 9),
            icc: None,
        })
        .unwrap();
    let mut pin = device.pin(&device.main, &device.main_images[0], None, 0);
    pin.content = PinContent::Capture {
        capture_id: capture.id,
    };
    let group =
        group_fixture::save_group_with_history(&device.groups, &mut history, "capture", &mut [pin])
            .unwrap();
    let selection = RestoreSelection {
        groups: vec![group.id],
        ..Default::default()
    };
    let backups = tempfile::tempdir().unwrap();
    let (layout, snapshot) = one_backup(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    for (name, path) in sources(&layout, out.path()) {
        let into = device.dir.path().join(name);
        std::fs::create_dir_all(&into).unwrap();
        let before = device.groups.list().unwrap().len();
        let committed = Cell::new(false);
        let started = Cell::new(false);
        let report = BackupSource::open(&path)
            .unwrap()
            .restore(RestoreRequest {
                selection: Some(&selection),
                control: RestoreControl {
                    cancelled: &|| committed.get(),
                    progress: &|p| {
                        assert_eq!(p.total_bytes, 0);
                        started.set(true);
                    },
                    committing: &|| {
                        assert!(started.get());
                        assert!(!committed.replace(true));
                        assert_eq!(device.groups.list().unwrap().len(), before);
                    },
                },
                ..RestoreRequest::new(&snapshot, &into, &device.groups, at(1, 1), &fresh_catalog())
            })
            .unwrap();
        assert!(committed.get());
        assert_eq!(report.groups.len(), 1);
        assert!(report.libraries.is_empty());
    }
}
