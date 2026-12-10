//! 备份包按名单存：名单外打不开的图库被参考组引用时，不因关联被补选回来，整份备份照常完成。

#[path = "support/backup_device.rs"]
mod backup_device;

use backup_device::*;

use std::collections::BTreeSet;

use kinshoko_core::backup::{
    BackupError, BackupScope, BackupSources, PackageExport, ScopeSelection, Uncovered,
    compute_scope, compute_scope_without, export_backup_package,
};
use kinshoko_core::package::VolumeLimits;

#[test]
fn an_offline_library_left_out_of_the_list_does_not_fail_the_export() {
    let device = Device::new();
    device.curate();
    let mut registry = device.registry();
    let main = registry[0].id.clone();
    let old = registry[1].id.clone();
    // 旧库所在的盘没插：登记还在，根目录读不到。
    registry[1].root = device.dir.path().join("拔掉的盘").join("旧库");
    let groups = device.groups.list().unwrap();
    let selection = ScopeSelection::Libraries {
        ids: vec![main.clone()],
        include_linked: true,
    };
    let out = tempfile::tempdir().unwrap();
    let export = |scope: &BackupScope, name: &str| {
        export_backup_package(
            &PackageExport {
                scope,
                sources: &BackupSources {
                    libraries: &registry,
                    groups: &device.groups,
                },
                catalog: None,
                settings: None,
                at: at(0, 1),
                volume: VolumeLimits::default(),
            },
            &out.path().join(name),
            &|| false,
            &mut |_| {},
        )
    };

    // 关联规则把旧库补回来，读不到它，整份失败。
    let linked = compute_scope(&registry, &groups, &selection);
    assert!(matches!(
        export(&linked, "补选.ksk"),
        Err(BackupError::Problems(_))
    ));

    let scope = compute_scope_without(
        &registry,
        &groups,
        &selection,
        &BTreeSet::from([old.clone()]),
    );
    let report = export(&scope, "不补选.ksk").unwrap();
    assert_eq!(
        report.libraries.iter().map(|l| &l.id).collect::<Vec<_>>(),
        [&main]
    );
    assert!(report.uncovered.iter().any(|u| matches!(
        u,
        Uncovered::Library { library_id, library_name: Some(name), .. }
            if *library_id == old && name == "旧库"
    )));
}
