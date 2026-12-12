//! 备份包按勾选恢复：只恢复选中的图库与参考组，恢复出的图库可改名（接 `backup_package.rs`）。

use super::*;

#[test]
fn only_the_chosen_libraries_and_groups_are_restored_and_can_be_renamed() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    export(&device, &file, VolumeLimits::default()).unwrap();
    let source = BackupSource::open(&file).unwrap();
    let snapshot = source.snapshots().unwrap().remove(0);
    let id_of = |items: &[kinshoko_core::backup::ScopeItem], name: &str| {
        items.iter().find(|i| i.name == name).unwrap().id.clone()
    };
    let main = id_of(&snapshot.libraries, "主库");
    let old = id_of(&snapshot.libraries, "旧库");
    let light = id_of(&snapshot.groups, "光照");
    let eyes = id_of(&snapshot.groups, "眼睛参考");

    let target = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&target.path().join("reference-groups")).unwrap();
    let into = target.path().join("图库");
    let catalog = fresh_catalog();

    // 跨库的组缺了依赖的库：整次不做，本机什么都没多。
    let missing = source.restore(RestoreRequest {
        selection: Some(&RestoreSelection {
            libraries: vec![main.clone()],
            groups: vec![eyes.clone()],
            names: Default::default(),
        }),
        ..RestoreRequest::new(&snapshot.id, &into, &groups, at(1, 1), &catalog)
    });
    let Err(error @ BackupError::GroupNeedsLibrary { .. }) = missing else {
        panic!("缺依赖应拒绝：{missing:?}");
    };
    assert_eq!(
        ErrorKind::from(error),
        ErrorKind::RestoreGroupNeedsLibrary {
            group: "眼睛参考".into(),
            library: "旧库".into(),
        }
    );
    assert!(names(&into).is_empty());
    assert!(groups.list().unwrap().is_empty());

    // 跳过这个组：只恢复主库与只引用主库的组，主库改名。
    let report = source
        .restore(RestoreRequest {
            selection: Some(&RestoreSelection {
                libraries: vec![main.clone()],
                groups: vec![light],
                names: [(main.clone(), "场景参考".to_string())].into(),
            }),
            ..RestoreRequest::new(&snapshot.id, &into, &groups, at(1, 1), &catalog)
        })
        .unwrap();
    assert!(report.check.passed(), "{:?}", report.check);
    assert_eq!(report.libraries.len(), 1);
    assert_eq!(report.libraries[0].library.name, "场景参考");
    assert_eq!(report.groups.len(), 1);
    assert_eq!(names(&into), vec!["场景参考"]);

    // 再恢复一次同一个恢复点：已有的副本在。画师改的名字重名时不悄悄换名，整次不做。
    assert_eq!(
        restored_copies(&registered(&report), &groups, &snapshot.id)
            .libraries
            .len(),
        1
    );
    let both = |names: &[(&String, &str)]| RestoreSelection {
        libraries: vec![main.clone(), old.clone()],
        groups: vec![eyes.clone()],
        names: names
            .iter()
            .map(|(id, n)| ((*id).clone(), n.to_string()))
            .collect(),
    };
    for (selection, existing) in [
        (both(&[(&main, "场景参考")]), vec![]),
        (both(&[(&main, "新名"), (&old, "新名")]), vec![]),
        (both(&[(&main, "旧电脑")]), vec!["旧电脑".to_string()]),
    ] {
        let taken = source.restore(RestoreRequest {
            selection: Some(&selection),
            existing: &existing,
            ..RestoreRequest::new(&snapshot.id, &into, &groups, at(1, 2), &catalog)
        });
        let Err(error @ BackupError::LibraryNameTaken { .. }) = taken else {
            panic!("重名应拒绝：{taken:?}");
        };
        assert!(matches!(
            ErrorKind::from(error),
            ErrorKind::RestoreLibraryNameTaken { .. }
        ));
        assert_eq!(names(&into), vec!["场景参考"]);
    }
    // Windows 保留的设备名只在文件夹名上加前缀，图库名照用；没改名的按默认名。
    let again = source
        .restore(RestoreRequest {
            selection: Some(&both(&[(&old, "AUX")])),
            ..RestoreRequest::new(&snapshot.id, &into, &groups, at(1, 2), &catalog)
        })
        .unwrap();
    assert!(again.check.passed(), "{:?}", again.check);
    assert_eq!(again.libraries[0].library.name, "主库（恢复）");
    assert_eq!(again.libraries[1].library.name, "AUX");
    assert!(again.libraries[1].library.root.ends_with("_AUX"));
    assert_eq!(again.groups.len(), 1);
}

#[test]
fn a_restored_library_folder_is_named_like_the_library() {
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let file = out.path().join("备份.ksk");
    export(&device, &file, VolumeLimits::default()).unwrap();
    let source = BackupSource::open(&file).unwrap();
    let snapshot = source.snapshots().unwrap().remove(0);
    let target = tempfile::tempdir().unwrap();
    let groups = ReferenceGroups::open(&target.path().join("reference-groups")).unwrap();
    let into = target.path().join("图库");
    let catalog = fresh_catalog();
    let all = RestoreSelection {
        libraries: snapshot.libraries.iter().map(|l| l.id.clone()).collect(),
        groups: snapshot.groups.iter().map(|g| g.id.clone()).collect(),
        names: Default::default(),
    };
    // 文件夹名与图库名相同；再恢复两次，序号放进括号里：“（恢复 2）”“（恢复 3）”。
    for (hour, suffix) in [(1, ""), (2, " 2"), (3, " 3")] {
        let report = source
            .restore(RestoreRequest {
                selection: Some(&all),
                ..RestoreRequest::new(&snapshot.id, &into, &groups, at(1, hour), &catalog)
            })
            .unwrap();
        for restored in &report.libraries {
            let folder = restored.library.root.file_name().unwrap().to_string_lossy();
            assert_eq!(folder, restored.library.name);
            assert!(
                restored
                    .library
                    .name
                    .ends_with(&format!("（恢复{suffix}）"))
            );
        }
    }
}
