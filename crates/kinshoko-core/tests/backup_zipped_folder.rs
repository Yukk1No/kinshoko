//! 画师把备份文件夹手动压成 ZIP 再拖进来（降级兼容，不是备份格式）：按条目内容认出备份，
//! 列出其中的日期，从 ZIP 直接读取恢复成新图库，不先整包解压。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::*;
use restore_support::fresh_catalog;

use std::collections::BTreeSet;
use std::io::Write;
use std::path::{Path, PathBuf};

use kinshoko_core::Library;
use kinshoko_core::backup::{BackupError, BackupSource, RestoreRequest};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::ImportSource;
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

#[path = "backup_zipped_upgrade.rs"]
mod upgrade;

/// 跳过（`None`）或改写条目。
type Edit<'a> = dyn Fn(&str, Vec<u8>) -> Option<Vec<u8>> + 'a;

struct Zipping<'a> {
    /// 压进 ZIP 的文件夹。
    dir: &'a Path,
    /// 条目名前缀，如 `kinshoko-backup/`；空串表示没有外层文件夹。
    prefix: &'a str,
    method: CompressionMethod,
    /// 条目带 ZIP64 字段，并补足 65536 个空条目，逼出 ZIP64 的目录结尾记录。
    large_file: bool,
    /// 跳过或改写某些条目（按 `dir` 下的相对路径，用 `/` 分隔）。
    edit: &'a Edit<'a>,
}

fn keep(_: &str, bytes: Vec<u8>) -> Option<Vec<u8>> {
    Some(bytes)
}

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

fn zip_folder(to: &Path, z: Zipping) -> PathBuf {
    let mut writer = zip::ZipWriter::new(std::fs::File::create(to).unwrap());
    let options = SimpleFileOptions::default()
        .compression_method(z.method)
        .large_file(z.large_file);
    if !z.prefix.is_empty() {
        writer.add_directory(z.prefix, options).unwrap();
    }
    let mut all = Vec::new();
    files(z.dir, &mut all);
    all.sort();
    for path in all {
        let rel = path
            .strip_prefix(z.dir)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        let Some(bytes) = (z.edit)(&rel, std::fs::read(&path).unwrap()) else {
            continue;
        };
        writer
            .start_file(format!("{}{rel}", z.prefix), options)
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    if z.large_file {
        for i in 0..=u16::MAX {
            writer
                .start_file(format!("{}填充/{i}", z.prefix), options)
                .unwrap();
        }
    }
    writer.finish().unwrap();
    to.to_path_buf()
}

/// 本设备做两次备份（第二次多一个文件夹），返回备份目标里的 `kinshoko-backup/` 与两个快照 id。
fn two_backups(device: &Device, backups: &Path) -> (PathBuf, String, String) {
    device.curate();
    let target = target(backups);
    let first = device.backup(&target, at(0, 1));
    assert!(first.complete);
    device.main.create_folder("第二次", None).unwrap();
    let second = device.backup(&target, at(1, 1));
    assert!(second.complete);
    (
        target.dir().join("kinshoko-backup"),
        first.snapshot_id,
        second.snapshot_id,
    )
}

fn folder_names(library: &Path) -> BTreeSet<String> {
    let copy = Library::open(library).unwrap();
    copy.set_safe_mode(false);
    copy.sidebar()
        .unwrap()
        .folders
        .into_iter()
        .map(|f| f.name)
        .collect()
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

/// 外层包一层文件夹、没有外层、外层改了名、整个备份目标压进去，都按条目内容认出来，日期新的在前。
#[test]
fn a_zipped_backup_folder_is_recognised_by_its_entries_not_its_name() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, first, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let cases = [
        (layout.as_path(), "kinshoko-backup/"),
        (layout.as_path(), ""),
        (layout.as_path(), "我的备份 2026/"),
        (layout.parent().unwrap(), "移动盘/"),
    ];
    for (i, (dir, prefix)) in cases.into_iter().enumerate() {
        // 名字看不出是备份，也不以 .zip 结尾。
        let zip = zip_folder(
            &out.path().join(format!("压缩包{i}.dat")),
            Zipping {
                dir,
                prefix,
                method: CompressionMethod::Stored,
                large_file: false,
                edit: &keep,
            },
        );
        let source = ImportSource {
            paths: vec![zip.clone()],
        };
        assert_eq!(source.backups(), vec![zip.clone()], "{prefix:?}");
        let listed: Vec<String> = BackupSource::open(&zip)
            .unwrap()
            .snapshots()
            .unwrap()
            .into_iter()
            .map(|s| s.id)
            .collect();
        assert_eq!(listed, vec![second.clone(), first.clone()], "{prefix:?}");
    }
}

/// 普通图片 ZIP、别的 ZIP（清单不是 Kinshoko 备份）、图片本身、损坏的 ZIP 都不算备份。
#[test]
fn an_ordinary_zip_is_not_taken_for_a_backup() {
    let out = tempfile::tempdir().unwrap();
    let pictures = out.path().join("图");
    std::fs::create_dir_all(&pictures).unwrap();
    let picture = png(&pictures.join("a.png"), 3);
    let plain = zip_folder(
        &out.path().join("图片.zip"),
        Zipping {
            dir: &pictures,
            prefix: "",
            method: CompressionMethod::Deflated,
            large_file: false,
            edit: &keep,
        },
    );
    let lookalike_dir = out.path().join("像");
    std::fs::create_dir_all(lookalike_dir.join("snapshots/20260101-000000-abcdef")).unwrap();
    std::fs::write(
        lookalike_dir.join("snapshots/20260101-000000-abcdef/manifest.json"),
        br#"{"format":"something.else","formatVersion":1}"#,
    )
    .unwrap();
    let lookalike = zip_folder(
        &out.path().join("像备份.zip"),
        Zipping {
            dir: &lookalike_dir,
            prefix: "",
            method: CompressionMethod::Stored,
            large_file: false,
            edit: &keep,
        },
    );
    let broken = out.path().join("坏.zip");
    let mut bytes = std::fs::read(&lookalike).unwrap();
    bytes.truncate(bytes.len() / 2);
    std::fs::write(&broken, bytes).unwrap();

    let source = ImportSource {
        paths: vec![plain.clone(), lookalike.clone(), picture, broken.clone()],
    };
    assert!(source.backups().is_empty());
    for zip in [&plain, &lookalike, &broken] {
        assert!(
            matches!(BackupSource::open(zip), Err(BackupError::Incomplete(_))),
            "{zip:?}"
        );
    }
}

/// 选 ZIP 里较早的日期恢复（条目用 Deflate 压缩），恢复的是那一天：文件夹、备注、参考组都回来。
#[test]
fn a_chosen_date_is_restored_from_a_zipped_backup() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, first, _) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let zip = zip_folder(
        &out.path().join("备份.zip"),
        Zipping {
            dir: &layout,
            prefix: "kinshoko-backup/",
            method: CompressionMethod::Deflated,
            large_file: false,
            edit: &keep,
        },
    );
    let groups_before = device.groups.list().unwrap().len();
    let into = device.dir.path().join("恢复");
    let report = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &first,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!(report.snapshot_id, first);
    let main = report
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    assert_eq!(
        folder_names(&main.library.root),
        BTreeSet::from(["眼睛".to_string()]),
        "恢复的是选中的那一天"
    );
    let copy = Library::open(&main.library.root).unwrap();
    copy.set_safe_mode(false);
    assert_eq!(
        copy.image(&device.main_images[0]).unwrap(),
        device.main.image(&device.main_images[0]).unwrap(),
    );
    assert_eq!(report.groups.len(), 2);
    assert_eq!(device.groups.list().unwrap().len(), groups_before + 2);
    assert!(
        entries(&into).iter().all(|n| !n.starts_with('.')),
        "暂存清理干净：{:?}",
        entries(&into)
    );
}

/// 超过 4 GiB 的 ZIP 会用 ZIP64 记录；条目都带 ZIP64 字段时照样读取恢复。
#[test]
fn a_zip64_backup_is_restored() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, _, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let zip = zip_folder(
        &out.path().join("备份.zip"),
        Zipping {
            dir: &layout,
            prefix: "kinshoko-backup/",
            method: CompressionMethod::Stored,
            large_file: true,
            edit: &keep,
        },
    );
    let bytes = std::fs::read(&zip).unwrap();
    assert!(
        bytes
            .windows(4)
            .rev()
            .take(1024)
            .any(|w| w == b"PK\x06\x06"),
        "有 ZIP64 的目录结尾记录"
    );
    let source = BackupSource::open(&zip).unwrap();
    assert_eq!(source.snapshots().unwrap()[0].id, second);
    let into = device.dir.path().join("恢复");
    let report = source
        .restore(RestoreRequest::new(
            &second,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    let main = report
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    assert_eq!(
        folder_names(&main.library.root),
        BTreeSet::from(["眼睛".to_string(), "第二次".to_string()])
    );
}

fn is_original(rel: &str) -> bool {
    rel.starts_with("originals/")
}

/// 缺原图：开始写入前就拒绝，说出是哪个图库缺了哪张原图，本设备上什么也不留。
#[test]
fn a_zipped_backup_missing_an_original_is_refused_before_writing() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, _, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let dropped = std::cell::Cell::new(false);
    let zip = zip_folder(
        &out.path().join("备份.zip"),
        Zipping {
            dir: &layout,
            prefix: "kinshoko-backup/",
            method: CompressionMethod::Stored,
            large_file: false,
            edit: &|rel, bytes| {
                if is_original(rel) && !dropped.get() {
                    dropped.set(true);
                    return None;
                }
                Some(bytes)
            },
        },
    );
    assert!(dropped.get());
    let groups_before = device.groups.list().unwrap().len();
    let into = device.dir.path().join("恢复");
    let err = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &second,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap_err();
    let ErrorKind::SnapshotIncomplete { cause } = ErrorKind::from(err) else {
        panic!("不是快照不完整");
    };
    assert!(
        matches!(*cause, ErrorKind::CheckLibraryProblem { ref cause, .. }
            if matches!(**cause, ErrorKind::CheckOriginalMissing { .. })),
        "{cause:?}"
    );
    assert_eq!(device.groups.list().unwrap().len(), groups_before);
    assert!(entries(&into).is_empty(), "{:?}", entries(&into));
}

/// 原图内容坏了（大小不变）：恢复失败并撤回本批，不留下半个图库。
#[test]
fn a_zipped_backup_with_a_damaged_original_is_rolled_back() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, _, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let zip = zip_folder(
        &out.path().join("备份.zip"),
        Zipping {
            dir: &layout,
            prefix: "",
            method: CompressionMethod::Deflated,
            large_file: false,
            edit: &|rel, mut bytes| {
                if is_original(rel) {
                    let n = bytes.len();
                    bytes[n - 20] ^= 0xff;
                }
                Some(bytes)
            },
        },
    );
    let groups_before = device.groups.list().unwrap().len();
    let into = device.dir.path().join("恢复");
    assert!(
        BackupSource::open(&zip)
            .unwrap()
            .restore(RestoreRequest::new(
                &second,
                &into,
                &device.groups,
                at(2, 1),
                &fresh_catalog()
            ))
            .is_err()
    );
    assert_eq!(device.groups.list().unwrap().len(), groups_before);
    assert!(entries(&into).is_empty(), "{:?}", entries(&into));
}

/// 备份文件夹也能指定日期，不再总是最新一份。
#[test]
fn a_backup_folder_restores_the_chosen_date() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, first, second) = two_backups(&device, backups.path());
    let source = BackupSource::open(&layout.join("originals")).unwrap();
    let listed: Vec<String> = source
        .snapshots()
        .unwrap()
        .into_iter()
        .map(|s| s.id)
        .collect();
    assert_eq!(listed, vec![second, first.clone()]);
    let into = device.dir.path().join("恢复");
    let report = source
        .restore(RestoreRequest::new(
            &first,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    let main = report
        .libraries
        .iter()
        .find(|l| l.old_id == device.main.info().id)
        .unwrap();
    assert_eq!(
        folder_names(&main.library.root),
        BTreeSet::from(["眼睛".to_string()])
    );
}

#[test]
fn oversized_deflated_database_is_rejected_before_hash_verification() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, _, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let replaced = std::cell::Cell::new(false);
    let zip = zip_folder(
        &out.path().join("db-bomb.zip"),
        Zipping {
            dir: &layout,
            prefix: "kinshoko-backup/",
            method: CompressionMethod::Deflated,
            large_file: false,
            edit: &|rel, bytes| {
                if rel.starts_with(&format!("snapshots/{second}/"))
                    && rel.ends_with(".sqlite")
                    && !replaced.get()
                {
                    replaced.set(true);
                    return Some(vec![0u8; 32 << 20]);
                }
                Some(bytes)
            },
        },
    );
    assert!(replaced.get());
    let into = device.dir.path().join("恢复");
    let res = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &second,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ));
    assert!(
        res.is_err()
            && !matches!(
                res,
                Err(BackupError::Incomplete(ref w))
                    if matches!(&**w, kinshoko_core::backup::RestoreProblem::LibraryMismatch { .. })
            ),
        "expected size limit error before LibraryMismatch, got {res:?}"
    );
    assert!(entries(&into).is_empty(), "{:?}", entries(&into));
}

#[test]
fn legacy_v1_manifest_without_database_size_still_restores() {
    let device = Device::new();
    let backups = tempfile::tempdir().unwrap();
    let (layout, _, second) = two_backups(&device, backups.path());
    let out = tempfile::tempdir().unwrap();
    let stripped = std::cell::Cell::new(false);
    let zip = zip_folder(
        &out.path().join("legacy-v1.zip"),
        Zipping {
            dir: &layout,
            prefix: "kinshoko-backup/",
            method: CompressionMethod::Deflated,
            large_file: false,
            edit: &|rel, bytes| {
                if rel.ends_with("/manifest.json") {
                    let mut value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                    if let Some(libs) = value["libraries"].as_array_mut() {
                        for lib in libs {
                            if let Some(obj) = lib.as_object_mut()
                                && obj.remove("databaseSize").is_some()
                            {
                                stripped.set(true);
                            }
                        }
                    }
                    return Some(serde_json::to_vec(&value).unwrap());
                }
                Some(bytes)
            },
        },
    );
    assert!(stripped.get());
    let into = device.dir.path().join("恢复");
    let report = BackupSource::open(&zip)
        .unwrap()
        .restore(RestoreRequest::new(
            &second,
            &into,
            &device.groups,
            at(2, 1),
            &fresh_catalog(),
        ))
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
}
