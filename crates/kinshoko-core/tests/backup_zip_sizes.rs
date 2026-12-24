//! 从一个文件恢复（备份包、手动压缩的备份文件夹）时数据库快照的大小：以清单与 ZIP 目录记下的为准，
//! 对不上就说出是哪个图库，不写出多余的内容；没有记大小的旧备份与大于 1 GiB 的图库照常恢复。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;
#[path = "support/zip_archive.rs"]
mod zip_archive;

use backup_device::*;
use restore_support::fresh_catalog;
use zip_archive::{forge_size, write_zip};

use std::io::Read;
use std::path::Path;

use kinshoko_core::backup::{
    BackupError, BackupSource, BackupSources, PackageExport, RestoreProblem, RestoreReport,
    RestoreRequest, ScopeSelection, compute_scope, export_backup_package,
};
use kinshoko_core::package::VolumeLimits;
use kinshoko_core::reference_groups::ReferenceGroups;
use sha2::{Digest, Sha256};

type Entries = Vec<(String, Vec<u8>)>;

/// 同一台设备的两种单文件备份，按条目取出。
fn archives(device: &Device) -> Vec<(&'static str, Entries)> {
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let registry = device.registry();
    let package = out.path().join("备份.ksk");
    export_backup_package(
        &PackageExport {
            scope: &compute_scope(
                &registry,
                &device.groups.list().unwrap(),
                &ScopeSelection::All,
            ),
            sources: &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            catalog: None,
            settings: None,
            at: at(0, 1),
            volume: VolumeLimits::default(),
        },
        &package,
        &|| false,
        &mut |_| {},
    )
    .unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(&package).unwrap()).unwrap();
    let packaged = (0..zip.len())
        .map(|i| {
            let mut entry = zip.by_index(i).unwrap();
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes).unwrap();
            (entry.name().to_owned(), bytes)
        })
        .collect();

    let target = target(&out.path().join("folder"));
    assert!(device.backup(&target, at(0, 2)).complete);
    let mut zipped = Vec::new();
    collect(target.dir(), target.dir(), &mut zipped);
    vec![("备份包", packaged), ("压缩的备份文件夹", zipped)]
}

fn collect(base: &Path, dir: &Path, out: &mut Entries) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect(base, &path, out);
        } else {
            let rel = path.strip_prefix(base).unwrap().to_string_lossy();
            out.push((rel.replace('\\', "/"), std::fs::read(&path).unwrap()));
        }
    }
}

/// 改快照清单里的第一个图库，返回它的名称与数据库条目的序号。
fn first_library(
    entries: &mut Entries,
    edit: impl FnOnce(&mut serde_json::Value, &mut Vec<u8>),
) -> (String, usize) {
    let manifest = entries
        .iter()
        .position(|(name, _)| name.ends_with("/manifest.json"))
        .unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&entries[manifest].1).unwrap();
    let library = &mut value["libraries"][0];
    let suffix = format!(
        "/libraries/{}/{}",
        library["id"].as_str().unwrap(),
        library["databaseKey"].as_str().unwrap()
    );
    let database = entries
        .iter()
        .position(|(name, _)| name.ends_with(&suffix))
        .unwrap();
    edit(library, &mut entries[database].1);
    let name = library["name"].as_str().unwrap().to_owned();
    entries[manifest].1 = serde_json::to_vec(&value).unwrap();
    (name, database)
}

/// 恢复这个文件；失败时什么都没留下。
fn restore(file: &Path) -> Result<RestoreReport, BackupError> {
    let source = BackupSource::open(file).unwrap();
    let id = source.snapshots().unwrap()[0].id.clone();
    let dir = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&dir.path().join("reference-groups")).unwrap();
    let into = dir.path().join("图库");
    let result = source.restore(RestoreRequest::new(
        &id,
        &into,
        &groups,
        at(1, 1),
        &fresh_catalog(),
    ));
    if result.is_err() {
        let left = std::fs::read_dir(&into).map_or(0, |entries| entries.count());
        assert_eq!(left, 0, "{result:?}");
        assert!(groups.list().unwrap().is_empty(), "{result:?}");
    }
    result
}

#[test]
fn a_database_of_another_size_names_its_library_and_leaves_nothing() {
    const BOMB: usize = 32 << 20;
    let device = Device::new();
    let out = tempfile::tempdir().unwrap();
    for (kind, entries) in archives(&device) {
        // 情况、清单怎么记大小、数据库的内容、目录里是否谎报原来的大小。
        type Case = (
            &'static str,
            fn(&mut serde_json::Value),
            fn(&mut Vec<u8>),
            bool,
        );
        let keep: fn(&mut serde_json::Value) = |_| {};
        let forget: fn(&mut serde_json::Value) = |library| {
            library.as_object_mut().unwrap().remove("databaseSize");
        };
        let bomb: fn(&mut Vec<u8>) = |bytes| *bytes = vec![0; BOMB];
        let cases: [Case; 6] = [
            ("换成更大的", keep, bomb, false),
            ("旧清单，换成更大的", forget, bomb, false),
            ("目录谎报大小", keep, bomb, true),
            ("旧清单，目录谎报大小", forget, bomb, true),
            (
                "少了一字节",
                keep,
                |bytes| {
                    bytes.pop();
                },
                false,
            ),
            (
                "清单记的大小离谱",
                |library| library["databaseSize"] = u64::MAX.into(),
                |_| {},
                false,
            ),
        ];
        for (case, record, content, forged) in cases {
            let mut entries = entries.clone();
            let mut size = 0;
            let (name, database) = first_library(&mut entries, |library, bytes| {
                size = bytes.len();
                record(library);
                content(bytes);
            });
            let file = out.path().join("改过.zip");
            write_zip(&file, &entries);
            if forged {
                forge_size(&file, &entries[database].0, size as u32);
            }
            let error = restore(&file).unwrap_err();
            assert!(
                matches!(
                    &error,
                    BackupError::Incomplete(why)
                        if matches!(&**why, RestoreProblem::LibraryMismatch { name: n } if *n == name)
                ),
                "{kind}，{case}：{error:?}"
            );
        }
    }
}

#[test]
fn backups_record_the_database_size_and_older_ones_without_it_still_restore() {
    let device = Device::new();
    let out = tempfile::tempdir().unwrap();
    for (kind, mut entries) in archives(&device) {
        first_library(&mut entries, |library, bytes| {
            let recorded = library.as_object_mut().unwrap().remove("databaseSize");
            assert_eq!(recorded, Some(bytes.len().into()), "{kind}");
        });
        let file = out.path().join("旧.zip");
        write_zip(&file, &entries);
        let report = restore(&file).unwrap();
        assert!(report.check.passed(), "{kind}：{:?}", report.check);
    }
}

/// 数据库末尾补零到 1 GiB 以上：SQLite 按文件头里的页数读，内容不变，只有文件变大。
#[test]
#[ignore = "writes several GiB to the temporary directory"]
fn a_database_over_one_gib_restores_with_and_without_a_recorded_size() {
    let device = Device::new();
    let out = tempfile::tempdir().unwrap();
    for (kind, entries) in archives(&device) {
        for recorded in [true, false] {
            let mut entries = entries.clone();
            first_library(&mut entries, |library, bytes| {
                bytes.resize((1 << 30) + (1 << 20), 0);
                library["databaseSha256"] = format!("{:x}", Sha256::digest(&*bytes)).into();
                if recorded {
                    library["databaseSize"] = bytes.len().into();
                } else {
                    library.as_object_mut().unwrap().remove("databaseSize");
                }
            });
            let file = out.path().join("大.zip");
            write_zip(&file, &entries);
            let report = restore(&file).unwrap();
            assert!(
                report.check.passed(),
                "{kind}，{recorded}：{:?}",
                report.check
            );
        }
    }
}
