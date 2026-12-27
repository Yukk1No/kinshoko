//! 备份清单里某一项的记录坏了（图库、原图、参考组、截图）：那一天照样列出来，恢复用到这一项时说出
//! 是哪一项，没用到它的内容照常恢复。文件夹、手动压成的 ZIP 与单文件备份包同一套规则。

#[path = "support/backup_device.rs"]
mod backup_device;
#[path = "support/restore.rs"]
mod restore_support;

use backup_device::*;
use restore_support::fresh_catalog;

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use kinshoko_core::backup::{
    BackupError, BackupPackage, BackupSource, BackupSources, PackageExport, RestoreRequest,
    RestoreSelection, RestoredBatch, ScopeSelection, compute_scope, export_backup_package,
};
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::package::VolumeLimits;
use kinshoko_core::reference_groups::ReferenceGroups;
use serde_json::{Value, json};
use zip::write::SimpleFileOptions;

/// 同一份备份的两种来源：备份文件夹，与把它压成的 ZIP。`layout` 是 `kinshoko-backup/`。
fn folder_and_zip(layout: &Path, out: &Path) -> [(&'static str, BackupSource); 2] {
    let zip = out.join("备份.zip");
    let mut writer = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
    let mut dirs = vec![layout.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path.strip_prefix(layout.parent().unwrap()).unwrap();
            let rel = rel.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                writer
                    .add_directory(rel, SimpleFileOptions::default())
                    .unwrap();
                dirs.push(path);
                continue;
            }
            writer
                .start_file(rel, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(&std::fs::read(&path).unwrap()).unwrap();
        }
    }
    writer.finish().unwrap();
    [
        ("文件夹", BackupSource::open(layout).unwrap()),
        ("ZIP", BackupSource::open(&zip).unwrap()),
    ]
}

fn edit_json(bytes: &[u8], edit: &dyn Fn(&mut Value)) -> Vec<u8> {
    let mut value: Value = serde_json::from_slice(bytes).unwrap();
    edit(&mut value);
    serde_json::to_vec(&value).unwrap()
}

/// 清单 `list` 里叫 `name` 的一项。
fn item<'a>(manifest: &'a mut Value, list: &str, name: &str) -> &'a mut Value {
    manifest[list]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|item| item["name"] == name)
        .unwrap()
}

struct Fixture {
    _backups: tempfile::TempDir,
    layout: PathBuf,
    first: String,
    second: String,
}

/// 两天的备份。
fn two_days() -> Fixture {
    let device = Device::new();
    device.curate();
    let backups = tempfile::tempdir().unwrap();
    let target = target(backups.path());
    let first = device.backup(&target, at(0, 1));
    let second = device.backup(&target, at(1, 1));
    assert!(first.complete && second.complete);
    Fixture {
        layout: target.dir().join("kinshoko-backup"),
        _backups: backups,
        first: first.snapshot_id,
        second: second.snapshot_id,
    }
}

impl Fixture {
    fn manifest(&self, id: &str) -> PathBuf {
        self.layout.join("snapshots").join(id).join("manifest.json")
    }
}

/// 在一台新设备上恢复；失败时确认什么也没留下。
fn restore(
    source: &BackupSource,
    id: &str,
    selection: Option<&RestoreSelection>,
) -> Result<RestoredBatch, ErrorKind> {
    let machine = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&machine.path().join("reference-groups")).unwrap();
    let into = machine.path().join("恢复");
    let result = source.restore(RestoreRequest {
        selection,
        ..RestoreRequest::new(id, &into, &groups, at(2, 1), &fresh_catalog())
    });
    if result.is_err() {
        assert!(groups.list().unwrap().is_empty());
        assert!(std::fs::read_dir(&into).map_or(true, |mut d| d.next().is_none()));
    }
    result.map_err(|error: BackupError| ErrorKind::from(error))
}

fn incomplete(cause: ErrorKind) -> ErrorKind {
    ErrorKind::SnapshotIncomplete {
        cause: Box::new(cause),
    }
}

type Damage = (&'static str, fn(&mut Value), fn(&Value) -> ErrorKind);

/// 每一种坏法，与恢复用到它时该说的话。
fn damages() -> Vec<Damage> {
    fn library_mismatch(_: &Value) -> ErrorKind {
        ErrorKind::SnapshotLibraryMismatch {
            name: "旧库".into(),
        }
    }
    fn original_missing(manifest: &Value) -> ErrorKind {
        let library = manifest["libraries"]
            .as_array()
            .unwrap()
            .iter()
            .find(|l| l["name"] == "旧库")
            .unwrap();
        ErrorKind::CheckLibraryProblem {
            name: "旧库".into(),
            cause: Box::new(ErrorKind::CheckOriginalMissing {
                file: library["originals"][0]["key"].as_str().unwrap().into(),
            }),
        }
    }
    fn group_mismatch(_: &Value) -> ErrorKind {
        ErrorKind::SnapshotGroupMismatch {
            name: "眼睛参考".into(),
        }
    }
    fn captures_mismatch(_: &Value) -> ErrorKind {
        ErrorKind::SnapshotCapturesMismatch {
            name: "眼睛参考".into(),
        }
    }
    vec![
        (
            "图库身份",
            |m| item(m, "libraries", "旧库")["id"] = json!("../旧库"),
            library_mismatch,
        ),
        (
            "数据库位置",
            |m| item(m, "libraries", "旧库")["databaseKey"] = json!("../../../library.sqlite"),
            library_mismatch,
        ),
        (
            "数据库哈希",
            |m| item(m, "libraries", "旧库")["databaseSha256"] = json!("坏"),
            library_mismatch,
        ),
        (
            "原图哈希",
            |m| item(m, "libraries", "旧库")["originals"][0]["sha256"] = json!("€€"),
            original_missing,
        ),
        (
            "参考组身份",
            |m| item(m, "groups", "眼睛参考")["id"] = json!("../../外面"),
            group_mismatch,
        ),
        (
            "参考组哈希",
            |m| item(m, "groups", "眼睛参考")["sha256"] = json!("abcd"),
            group_mismatch,
        ),
        (
            "截图文件名",
            |m| {
                item(m, "groups", "眼睛参考")["captures"] =
                    json!([{ "file": "../../../外面.png", "sha256": "0".repeat(64) }]);
            },
            captures_mismatch,
        ),
        (
            "截图哈希",
            |m| {
                item(m, "groups", "眼睛参考")["captures"] =
                    json!([{ "file": "a.png", "sha256": "坏" }]);
            },
            captures_mismatch,
        ),
    ]
}

/// 只恢复主库与只引用主库的“光照”。
fn healthy(manifest: &Value) -> RestoreSelection {
    let id = |list: &str, name: &str| {
        manifest[list]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["name"] == name)
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    RestoreSelection {
        libraries: vec![id("libraries", "主库")],
        groups: vec![id("groups", "光照")],
        names: Default::default(),
    }
}

fn assert_only_healthy(report: &RestoredBatch, what: &str) {
    assert!(report.check.passed(), "{what}：{:?}", report.check);
    assert_eq!(report.libraries.len(), 1, "{what}");
    assert_eq!(report.groups.len(), 1, "{what}");
}

/// 新的一天有一项记录坏了：两天都列着，恢复这一天说出坏的那一项，不悄悄换成另一天；只选没坏的
/// 部分照常恢复，另一天整个照常恢复。
#[test]
fn a_date_with_a_damaged_record_stays_listed_and_names_the_item() {
    let backups = two_days();
    let manifest = backups.manifest(&backups.second);
    let intact = std::fs::read(&manifest).unwrap();
    let before: Value = serde_json::from_slice(&intact).unwrap();
    for (what, edit, expected) in damages() {
        std::fs::write(&manifest, edit_json(&intact, &edit)).unwrap();
        let out = tempfile::tempdir().unwrap();
        for (kind, source) in folder_and_zip(&backups.layout, out.path()) {
            let what = format!("{what}，{kind}");
            let listed: Vec<String> = source
                .snapshots()
                .unwrap()
                .into_iter()
                .map(|s| s.id)
                .collect();
            assert_eq!(
                listed,
                [backups.second.clone(), backups.first.clone()],
                "{what}"
            );
            assert_eq!(
                restore(&source, &backups.second, None).unwrap_err(),
                incomplete(expected(&before)),
                "{what}"
            );
            let part = restore(&source, &backups.second, Some(&healthy(&before)))
                .unwrap_or_else(|e| panic!("{what}：没选坏的那一项仍被挡住：{e:?}"));
            assert_only_healthy(&part, &what);
        }
    }
    // 另一天不受影响。
    let folder = BackupSource::open(&backups.layout).unwrap();
    let whole = restore(&folder, &backups.first, None).unwrap();
    assert!(whole.check.passed());
    assert_eq!(whole.libraries.len(), 2);
}

/// 参考组引用的图库在清单里对不上：只有清单写明没备份它时才照原样恢复，否则不恢复成失去连接的组。
#[test]
fn a_group_is_not_restored_disconnected_from_a_damaged_library_record() {
    /// 从图库清单里去掉旧库，返回它的身份。
    fn drop_record(m: &mut Value) -> Value {
        let id = item(m, "libraries", "旧库")["id"].clone();
        let libraries = m["libraries"].as_array_mut().unwrap();
        libraries.retain(|l| l["id"] != id);
        id
    }
    fn drop_from_scope(m: &mut Value) -> Value {
        let id = drop_record(m);
        let libraries = m["scope"]["libraries"].as_array_mut().unwrap();
        libraries.retain(|l| l["id"] != id);
        id
    }
    fn uncovered(m: &mut Value, group: &str, id: Value) {
        let group = item(m, "groups", group);
        let group = json!({ "id": group["id"], "name": group["name"] });
        m["scope"]["uncovered"] = json!([{
            "kind": "library", "group": group, "libraryId": id, "libraryName": "旧库",
        }]);
    }
    let library = || {
        incomplete(ErrorKind::SnapshotLibraryMismatch {
            name: "旧库".into(),
        })
    };
    let group = || {
        incomplete(ErrorKind::SnapshotGroupMismatch {
            name: "眼睛参考".into(),
        })
    };
    let needs = ErrorKind::RestoreGroupNeedsLibrary {
        group: "眼睛参考".into(),
        library: "旧库".into(),
    };
    // 情况、改法、不选旧库时的结果、整天恢复的结果；`None` 是照常恢复。
    type Case = (
        &'static str,
        fn(&mut Value),
        Option<ErrorKind>,
        Option<ErrorKind>,
    );
    let cases: [Case; 7] = [
        (
            "身份不能用",
            |m| item(m, "libraries", "旧库")["id"] = json!("../旧库"),
            Some(needs.clone()),
            Some(library()),
        ),
        (
            "身份换成了别的",
            |m| item(m, "libraries", "旧库")["id"] = json!("0123456789abcdef"),
            Some(needs),
            Some(library()),
        ),
        (
            "图库的记录不见了",
            |m| {
                drop_record(m);
            },
            Some(library()),
            Some(library()),
        ),
        (
            "范围里也没有",
            |m| {
                drop_from_scope(m);
            },
            Some(group()),
            Some(group()),
        ),
        (
            "写明的是别的参考组没覆盖",
            |m| {
                let id = drop_from_scope(m);
                uncovered(m, "光照", id);
            },
            Some(group()),
            Some(group()),
        ),
        (
            "写明没覆盖",
            |m| {
                let id = drop_from_scope(m);
                uncovered(m, "眼睛参考", id);
            },
            None,
            None,
        ),
        (
            "写明跳过了",
            |m| {
                let id = drop_record(m);
                m["skipped"] = json!([{
                    "library": { "id": id, "name": "旧库" }, "reason": "移动盘没插",
                }]);
            },
            None,
            None,
        ),
    ];

    let backups = two_days();
    let manifest = backups.manifest(&backups.second);
    let intact = std::fs::read(&manifest).unwrap();
    let before: Value = serde_json::from_slice(&intact).unwrap();
    let healthy = healthy(&before);
    let linked = RestoreSelection {
        groups: vec![
            item(&mut before.clone(), "groups", "眼睛参考")["id"]
                .as_str()
                .unwrap()
                .into(),
        ],
        ..healthy.clone()
    };
    for (what, edit, without, whole) in cases {
        std::fs::write(&manifest, edit_json(&intact, &edit)).unwrap();
        let out = tempfile::tempdir().unwrap();
        for (kind, source) in folder_and_zip(&backups.layout, out.path()) {
            let what = format!("{what}，{kind}");
            let restored = |selection| restore(&source, &backups.second, selection);
            assert_eq!(restored(Some(&linked)).err(), without, "{what}");
            assert_eq!(restored(None).err(), whole, "{what}");
            assert_only_healthy(&restored(Some(&healthy)).unwrap(), &what);
        }
    }
}

/// 有一天的清单读不了：列表里另列那一天与原因，不悄悄少一天；选中它时照旧报错，另一天照常恢复。
#[test]
fn an_unreadable_date_is_listed_with_its_reason() {
    type Break = fn(&Path);
    let cases: [(&str, Break, &str); 5] = [
        (
            "清单写坏了",
            |snapshot| std::fs::write(snapshot.join("manifest.json"), b"{\"format\":").unwrap(),
            "manifestDamaged",
        ),
        (
            "清单不见了",
            |snapshot| std::fs::remove_file(snapshot.join("manifest.json")).unwrap(),
            "manifestUnreadable",
        ),
        (
            "更新的版本写的",
            |snapshot| {
                let path = snapshot.join("manifest.json");
                let bytes = edit_json(&std::fs::read(&path).unwrap(), &|m| {
                    m["formatVersion"] = json!(99);
                });
                std::fs::write(path, bytes).unwrap();
            },
            "backupFromNewerVersion",
        ),
        (
            "清单是另一天的",
            |snapshot| {
                let path = snapshot.join("manifest.json");
                let bytes = edit_json(&std::fs::read(&path).unwrap(), &|m| {
                    m["id"] = json!("20200101-000000-abcdef");
                });
                std::fs::write(path, bytes).unwrap();
            },
            "snapshotManifestMismatch",
        ),
        (
            "文件夹是空的",
            |snapshot| {
                std::fs::remove_dir_all(snapshot).unwrap();
                std::fs::create_dir(snapshot).unwrap();
            },
            "manifestUnreadable",
        ),
    ];
    let backups = two_days();
    let manifest = backups.manifest(&backups.second);
    let intact = std::fs::read(&manifest).unwrap();
    for (what, break_snapshot, code) in cases {
        std::fs::write(&manifest, &intact).unwrap();
        break_snapshot(manifest.parent().unwrap());
        let out = tempfile::tempdir().unwrap();
        for (kind, source) in folder_and_zip(&backups.layout, out.path()) {
            let what = format!("{what}，{kind}");
            let list = source.snapshot_list().unwrap();
            assert_eq!(list.snapshots.len(), 1, "{what}");
            assert_eq!(list.snapshots[0].id, backups.first, "{what}");
            assert_eq!(list.unreadable.len(), 1, "{what}");
            let unreadable = &list.unreadable[0];
            assert_eq!(unreadable.id, backups.second, "{what}");
            assert_eq!(
                unreadable.created_at.unwrap().local_datetime(),
                at(1, 1).local_datetime(),
                "{what}"
            );
            assert_eq!(
                serde_json::to_value(unreadable).unwrap()["reason"]["code"],
                code,
                "{what}"
            );
            let ErrorKind::SnapshotIncomplete { cause } =
                restore(&source, &backups.second, None).unwrap_err()
            else {
                panic!("{what}");
            };
            assert_eq!(*cause, unreadable.reason.kind, "{what}");
            restore(&source, &backups.first, None).unwrap();
        }
    }
}

/// 画师改过名的日期文件夹：说出它对不上，不按清单里的日期另列一份；空文件夹不算备份。
#[test]
fn a_renamed_date_folder_is_listed_as_unreadable() {
    let backups = two_days();
    let snapshots = backups.layout.join("snapshots");
    std::fs::rename(snapshots.join(&backups.second), snapshots.join("旧 备份")).unwrap();
    std::fs::create_dir(snapshots.join("新建 文件夹")).unwrap();
    let out = tempfile::tempdir().unwrap();
    for (what, source) in folder_and_zip(&backups.layout, out.path()) {
        let list = source.snapshot_list().unwrap();
        assert_eq!(list.snapshots.len(), 1, "{what}");
        assert_eq!(list.unreadable.len(), 1, "{what}");
        assert_eq!(list.unreadable[0].id, "旧 备份", "{what}");
        assert_eq!(list.unreadable[0].created_at, None, "{what}");
        assert_eq!(
            list.unreadable[0].reason.kind,
            ErrorKind::SnapshotManifestMismatch,
            "{what}"
        );
    }
}

/// 单文件备份包：打得开、看得到预览，不选坏的那一项就能恢复其余部分。
#[test]
fn a_backup_file_with_a_damaged_record_still_opens() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    let registry = device.registry();
    let scope = compute_scope(
        &registry,
        &device.groups.list().unwrap(),
        &ScopeSelection::All,
    );
    export_backup_package(
        &PackageExport {
            scope: &scope,
            sources: &BackupSources {
                libraries: &registry,
                groups: &device.groups,
            },
            catalog: None,
            settings: None,
            at: at(0, 1),
            volume: VolumeLimits::default(),
        },
        &file,
        &|| false,
        &mut |_| {},
    )
    .unwrap();
    for (what, edit, expected) in damages() {
        let damaged = out.path().join("坏.ksk");
        let before = rewrite_snapshot(&file, &damaged, &edit);
        let source = BackupSource::open(&damaged)
            .unwrap_or_else(|e| panic!("{what}：整个文件打不开：{e:?}"));
        let snapshot = source.snapshots().unwrap().remove(0);
        assert_eq!(snapshot.libraries.len(), 2, "{what}");
        assert_eq!(
            restore(&source, &snapshot.id, None).unwrap_err(),
            incomplete(expected(&before)),
            "{what}"
        );
        assert_only_healthy(
            &restore(&source, &snapshot.id, Some(&healthy(&before))).unwrap(),
            what,
        );

        // 坏的是图库的记录：预览照样说出跨库的参考组要它，界面据此提醒；不带上它就不恢复这个组。
        if what.starts_with("参考组") || what.starts_with("截图") {
            continue;
        }
        let preview = BackupPackage::open(&damaged).unwrap().preview();
        let eyes = &snapshot
            .groups
            .iter()
            .find(|g| g.name == "眼睛参考")
            .unwrap();
        let mut needs = preview
            .group_libraries
            .into_iter()
            .find(|g| g.group == eyes.id)
            .unwrap()
            .libraries;
        let mut listed: Vec<String> = snapshot.libraries.iter().map(|l| l.id.clone()).collect();
        needs.sort();
        listed.sort();
        assert_eq!(needs, listed, "{what}");
        let linked = RestoreSelection {
            groups: vec![eyes.id.clone()],
            ..healthy(&before)
        };
        assert_eq!(
            restore(&source, &snapshot.id, Some(&linked)).unwrap_err(),
            ErrorKind::RestoreGroupNeedsLibrary {
                group: "眼睛参考".into(),
                library: "旧库".into(),
            },
            "{what}"
        );
    }
}

/// 重写备份包里的快照清单，返回改动前的内容。
fn rewrite_snapshot(package: &Path, to: &Path, edit: &dyn Fn(&mut Value)) -> Value {
    let mut archive = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut writer = zip::ZipWriter::new(std::fs::File::create(to).unwrap());
    let mut before = None;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).unwrap();
        let name = entry.name().to_string();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if name == "snapshot/manifest.json" {
            before = Some(serde_json::from_slice(&bytes).unwrap());
            bytes = edit_json(&bytes, edit);
        }
        writer
            .start_file(name, SimpleFileOptions::default())
            .unwrap();
        writer.write_all(&bytes).unwrap();
    }
    writer.finish().unwrap();
    before.expect("包里有快照清单")
}

#[test]
fn damaged_restore_journals_do_not_block_other_batches_or_new_restores() {
    use kinshoko_core::backup::{pending_restores, recover_restores, settle_restores};
    use std::fs;

    let fixture = two_days();
    let source = BackupSource::open(&fixture.layout).unwrap();
    let machine = tempfile::tempdir().unwrap();
    let root = machine.path();
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let dir = root.join("groups/restore-transactions");
    let restore = |folder: &str| {
        source
            .restore(RestoreRequest::new(
                &fixture.first,
                &root.join(folder),
                &groups,
                at(2, 1),
                &fresh_catalog(),
            ))
            .unwrap()
    };
    let first = restore("first");
    let original = fs::read(dir.join(format!("{}.json", first.id))).unwrap();
    let journal = |id: &str, version: u32| {
        edit_json(&original, &|j| {
            j["id"] = json!(id);
            j["stage"] = json!(
                root.join("first")
                    .join(format!(".kinshoko-restore-{id}.incomplete"))
            );
            j["version"] = json!(version);
        })
    };
    let future = "a".repeat(32);
    let unknown = "b".repeat(32);
    let damaged = [
        (dir.join("truncated.json"), b"{".to_vec()),
        (dir.join("renamed.json"), original.clone()),
        (dir.join(format!("{future}.json")), journal(&future, 99)),
        (dir.join(format!("{unknown}.json")), journal(&unknown, 1)),
    ];
    for (path, bytes) in &damaged {
        fs::write(path, bytes).unwrap();
    }
    assert!(recover_restores(&groups).is_err());
    let repairs = fs::read_to_string(dir.join("repair.txt")).unwrap();
    for (path, _) in &damaged {
        assert!(repairs.contains(path.file_name().unwrap().to_str().unwrap()));
    }
    let pending = pending_restores(&groups).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].id, first.id);
    let second = restore("second");
    assert_eq!(pending_restores(&groups).unwrap().len(), 2);
    settle_restores(&groups, &|id| {
        first.libraries.iter().any(|l| l.library.id == id)
    })
    .unwrap();
    let remaining = pending_restores(&groups).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, second.id);
    for (path, bytes) in damaged {
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    assert!(first.libraries.iter().all(|l| l.library.root.exists()));
}
