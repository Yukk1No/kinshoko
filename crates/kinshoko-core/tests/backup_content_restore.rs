//! #78 T12: content restore uses real public Library/TagCatalog/Backup actions.
//! Legacy Library group rows are seeded directly because Library no longer writes them.

#[path = "support/backup_content.rs"]
mod backup_content;
#[path = "support/group_fixture.rs"]
mod group_fixture;
#[path = "support/legacy_tag_groups.rs"]
mod legacy_tag_groups;
use group_fixture::GroupFixture;
use legacy_tag_groups::insert_tag_group;

use backup_content::*;

use kinshoko_core::Library;
use kinshoko_core::backup::{
    BackupSource, BackupSources, BackupTarget, RestoreRequest, ScopeSelection, compute_scope,
    forget_restore, pending_restores, recover_restores, settle_restores,
};
use kinshoko_core::library::{ContentRating, ImageEdit};
use kinshoko_core::library::{LocalizedName, TagAlias, TagEdit, TagNamespace, TagRef};
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::tag_catalog::{CatalogCorrection, TagCatalog};

#[test]
fn independent_content_restore_keeps_existing_app_preferences_and_shared_groups() {
    let temp = tempfile::tempdir().unwrap();
    let (a, image_a, local_a) = tagged(temp.path(), "A", 50);
    let (b, image_b, local_b) = tagged(temp.path(), "B", 51);
    a.edit_tags(
        std::slice::from_ref(&image_a),
        &[
            TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::Artist,
                    name: "白".into(),
                    lang: "zh-CN".into(),
                },
            },
            TagEdit::Reject {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "拒绝项".into(),
                    lang: "zh-CN".into(),
                },
            },
        ],
    )
    .unwrap();
    let parent = a.create_folder("人物", None).unwrap();
    let child = a.create_folder("头部", Some(&parent)).unwrap();
    a.edit(
        std::slice::from_ref(&image_a),
        &[
            ImageEdit::SetNote {
                text: "人工备注".into(),
            },
            ImageEdit::AddToFolder { folder_id: child },
            ImageEdit::SetRating {
                rating: ContentRating::Sensitive,
            },
        ],
    )
    .unwrap();
    let mut source_app = TagCatalog::open(&temp.path().join("source-app")).unwrap();
    source_app.synchronize(&a).unwrap();
    let shared_a = source_app
        .inspect()
        .unwrap()
        .mappings
        .iter()
        .find(|m| m.local_tag_id == local_a)
        .unwrap()
        .catalog_id
        .clone();
    source_app
        .correct(
            &b,
            &local_b,
            CatalogCorrection::Use {
                catalog_id: shared_a.clone(),
            },
        )
        .unwrap();
    let shared_b = source_app
        .correct(&b, &local_b, CatalogCorrection::Separate)
        .unwrap()
        .mappings
        .iter()
        .find(|m| m.library_id == b.info().id && m.local_tag_id == local_b)
        .unwrap()
        .catalog_id
        .clone();
    assert_ne!(shared_a, shared_b);
    let alias = TagAlias {
        name: "旧别名".into(),
        lang: None,
    };
    source_app.add_alias(&shared_a, &alias).unwrap();
    source_app
        .set_name_preference(
            &shared_a,
            &LocalizedName {
                name: "源程序偏好".into(),
                lang: "zh-CN".into(),
            },
        )
        .unwrap();
    let source_groups = ReferenceGroups::open(&temp.path().join("source-groups")).unwrap();
    let source_group = source_groups
        .save_group(
            "跨库参考",
            &mut [pin(&a, &image_a, "A-pin"), pin(&b, &image_b, "B-pin")],
        )
        .unwrap();
    let registry = [registration(&a), registration(&b)];
    let scope = compute_scope(
        &registry,
        &source_groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let target_dir = temp.path().join("backup");
    std::fs::create_dir_all(&target_dir).unwrap();
    let backup = BackupTarget::new(&target_dir);
    let saved = backup
        .run_with_catalog(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &source_groups,
            },
            &source_app.inspect().unwrap(),
            at(1),
            &mut |_| {},
        )
        .unwrap();
    assert!(saved.complete);
    let destination_groups = ReferenceGroups::open(&temp.path().join("target-groups")).unwrap();
    let mut target_app = TagCatalog::open(&temp.path().join("target-app")).unwrap();
    let first = BackupSource::Folder(backup.clone())
        .restore(RestoreRequest::new(
            &saved.snapshot_id,
            &temp.path().join("first-restore"),
            &destination_groups,
            at(2),
            &target_app.inspect().unwrap(),
        ))
        .unwrap();
    for restored in &first.libraries {
        let copy = Library::open(&restored.library.root).unwrap();
        target_app.synchronize(&copy).unwrap();
    }
    let fresh_tag = target_app
        .inspect()
        .unwrap()
        .tags
        .into_iter()
        .find(|tag| tag.id == shared_a)
        .unwrap();
    assert!(fresh_tag.name_preferences.is_empty());
    assert_eq!(fresh_tag.default_names[0].name, "白");
    target_app
        .set_name_preference(
            &shared_a,
            &LocalizedName {
                name: "目标程序偏好".into(),
                lang: "zh-CN".into(),
            },
        )
        .unwrap();
    target_app.remove_alias(&shared_a, &alias).unwrap();
    let global_group = target_app.create_group("目标程序分组", None).unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&temp.path().join("target-app")).unwrap();
    for restored in &first.libraries {
        device.add_registration(&restored.library.root).unwrap();
    }
    let mut workspace =
        kinshoko_core::workspace::Workspace::open(&temp.path().join("target-app")).unwrap();
    workspace
        .edit_approx(
            &device,
            &mut target_app,
            &kinshoko_core::tag_catalog::CatalogApproxEdit::Set {
                rules: vec![kinshoko_core::approx::PersonalApprox {
                    a: shared_a.clone(),
                    b: shared_b.clone(),
                    relation: kinshoko_core::approx::ApproxRelation::NotSimilar,
                }],
            },
            false,
        )
        .unwrap();
    let before_approx = target_app.approx_decisions().unwrap();
    let before_migrations = target_app.approx_migrations().unwrap();
    let before_groups = target_app.group_definitions().unwrap();
    let second = BackupSource::Folder(backup.clone())
        .restore(RestoreRequest::new(
            &saved.snapshot_id,
            &temp.path().join("second-restore"),
            &destination_groups,
            at(3),
            &target_app.inspect().unwrap(),
        ))
        .unwrap();
    assert!(second.check.passed(), "{:?}", second.check);
    for restored in &second.libraries {
        let source = if restored.old_id == a.info().id {
            &a
        } else {
            &b
        };
        assert_ne!(restored.library.id, source.info().id);
        let copy = Library::open(&restored.library.root).unwrap();
        copy.set_safe_mode(false);
        target_app.synchronize(&copy).unwrap();
        let image = if source.info().id == a.info().id {
            &image_a
        } else {
            &image_b
        };
        assert_eq!(copy.image(image).unwrap(), source.image(image).unwrap());
        assert_eq!(
            copy.image_tags(image, "zh-CN").unwrap(),
            source.image_tags(image, "zh-CN").unwrap()
        );
        assert_eq!(
            std::fs::read(copy.original_path(image).unwrap()).unwrap(),
            std::fs::read(source.original_path(image).unwrap()).unwrap()
        );
        assert_eq!(
            copy.restore_provenance().unwrap()[0].old_library_id,
            source.info().id
        );
    }
    let after = target_app.inspect().unwrap();
    let tag = after.tags.iter().find(|tag| tag.id == shared_a).unwrap();
    assert_eq!(tag.name_preferences[0].name, "目标程序偏好");
    assert!(!tag.aliases.iter().any(|a| a.name == "旧别名"));
    assert_eq!(target_app.group_definitions().unwrap(), before_groups);
    assert_eq!(target_app.approx_decisions().unwrap(), before_approx);
    assert_eq!(target_app.approx_migrations().unwrap(), before_migrations);
    assert_eq!(before_groups[0].id, global_group);
    assert_ne!(second.groups[0].id, source_group.id);
    let restored_group = destination_groups.get(&second.groups[0].id).unwrap();
    assert_eq!(
        restored_group.restored_from.as_ref().unwrap().group_id,
        source_group.id
    );
    for (after, before) in restored_group.members.iter().zip(&source_group.members) {
        assert_eq!(
            after.library_id(),
            second
                .libraries
                .iter()
                .find(|lib| before.library_id() == Some(lib.old_id.as_str()))
                .unwrap()
                .library
                .id
                .as_str()
                .into()
        );
        assert_eq!(after.image_id(), before.image_id());
        assert_eq!(after.crop, before.crop);
        assert_eq!(after.placement, before.placement);
    }
    assert_eq!(
        after
            .mappings
            .iter()
            .find(|m| m.library_id
                == second
                    .libraries
                    .iter()
                    .find(|lib| lib.old_id == b.info().id)
                    .unwrap()
                    .library
                    .id
                && m.local_tag_id == local_b)
            .unwrap()
            .catalog_id,
        shared_b
    );
    drop(target_app);
    let reopened = TagCatalog::open(&temp.path().join("target-app")).unwrap();
    assert_eq!(
        reopened
            .inspect()
            .unwrap()
            .tags
            .iter()
            .find(|tag| tag.id == shared_a)
            .unwrap()
            .name_preferences[0]
            .name,
        "目标程序偏好"
    );
}

#[test]
#[ignore = "parent executes the fault child through public restore"]
fn content_restore_fault_child() {
    let root = std::path::PathBuf::from(std::env::var_os("KINSHOKO_T12_FAULT_ROOT").unwrap());
    let backup = BackupTarget::new(&root.join("backup"));
    let groups = ReferenceGroups::open(&root.join("target-groups")).unwrap();
    let snapshot = backup.snapshots().unwrap()[0].id.clone();
    let catalog = TagCatalog::open(&root.join("existing-app"))
        .unwrap()
        .inspect()
        .unwrap();
    let result = BackupSource::Folder(backup).restore(RestoreRequest::new(
        &snapshot,
        &root.join("restored"),
        &groups,
        at(2),
        &catalog,
    ));
    if std::env::var("KINSHOKO_FAULT_ACTION").as_deref() == Ok("error") {
        use kinshoko_core::backup::{BackupError, RestoreProblem};
        let Err(error) = result else {
            panic!("fault did not interrupt restore");
        };
        assert!(
            !matches!(&error, BackupError::Incomplete(reason)
                if matches!(**reason, RestoreProblem::RollbackIncomplete { .. })),
            "inline rollback failed at {:?}: {error:?}",
            std::env::var("KINSHOKO_FAULT")
        );
    } else {
        result.unwrap();
    }
}

#[test]
fn interrupted_and_failed_publication_rolls_back_only_its_batch_then_can_retry() {
    for point in [
        "content_restore_library_unpacked",
        "content_restore_library_published",
        "content_restore_group_published",
    ] {
        for action in ["exit", "error"] {
            let temp = tempfile::tempdir().unwrap();
            let (a, image_a, _) = tagged(temp.path(), "A", 70);
            let (b, image_b, _) = tagged(temp.path(), "B", 71);
            let source_groups = ReferenceGroups::open(&temp.path().join("source-groups")).unwrap();
            source_groups
                .save_group("A-参考", &mut [pin(&a, &image_a, "A-pin")])
                .unwrap();
            source_groups
                .save_group("B-参考", &mut [pin(&b, &image_b, "B-pin")])
                .unwrap();
            let registry = [registration(&a), registration(&b)];
            let scope = compute_scope(
                &registry,
                &source_groups.list().unwrap(),
                &ScopeSelection::All,
            );
            let mut app = TagCatalog::open(&temp.path().join("app")).unwrap();
            app.synchronize(&a).unwrap();
            app.synchronize(&b).unwrap();
            let target_dir = temp.path().join("backup");
            std::fs::create_dir_all(&target_dir).unwrap();
            let backup = BackupTarget::new(&target_dir);
            let saved = backup
                .run_with_catalog(
                    &scope,
                    &BackupSources {
                        libraries: &registry,
                        groups: &source_groups,
                    },
                    &app.inspect().unwrap(),
                    at(1),
                    &mut |_| {},
                )
                .unwrap();
            let (old, old_image, old_local) = tagged(temp.path(), "existing", 72);
            let mut existing_app = TagCatalog::open(&temp.path().join("existing-app")).unwrap();
            let old_identity = existing_app
                .synchronize(&old)
                .unwrap()
                .mappings
                .iter()
                .find(|mapping| mapping.local_tag_id == old_local)
                .unwrap()
                .catalog_id
                .clone();
            existing_app
                .set_name_preference(
                    &old_identity,
                    &LocalizedName {
                        lang: "zh-CN".into(),
                        name: "保持旧设置".into(),
                    },
                )
                .unwrap();
            let groups = ReferenceGroups::open(&temp.path().join("target-groups")).unwrap();
            let old_group = groups
                .save_group("保持旧参考组", &mut [pin(&old, &old_image, "old-pin")])
                .unwrap();
            let status = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "content_restore_fault_child",
                    "--exact",
                    "--ignored",
                    "--nocapture",
                ])
                .env("KINSHOKO_T12_FAULT_ROOT", temp.path())
                .env("KINSHOKO_FAULT", format!("{point}@1"))
                .env("KINSHOKO_FAULT_ACTION", action)
                .status()
                .unwrap();
            assert_eq!(
                status.code(),
                Some(if action == "exit" { 99 } else { 0 }),
                "{point}/{action}"
            );
            let recovered = kinshoko_core::backup::recover_restores(&groups).unwrap();
            assert_eq!(
                recovered,
                if action == "exit" { 1 } else { 0 },
                "{point}/{action}"
            );
            assert_eq!(groups.get(&old_group.id).unwrap(), old_group);
            assert_eq!(groups.list().unwrap().len(), 1);
            assert_eq!(
                std::fs::read_dir(temp.path().join("restored"))
                    .unwrap()
                    .count(),
                0
            );
            assert_eq!(
                Library::inspect(&old.info().root).unwrap().id,
                old.info().id
            );
            assert_eq!(
                existing_app
                    .inspect()
                    .unwrap()
                    .tags
                    .iter()
                    .find(|tag| tag.id == old_identity)
                    .unwrap()
                    .name_preferences[0]
                    .name,
                "保持旧设置"
            );
            let retry = BackupSource::Folder(backup.clone())
                .restore(RestoreRequest::new(
                    &saved.snapshot_id,
                    &temp.path().join("restored"),
                    &groups,
                    at(3),
                    &existing_app.inspect().unwrap(),
                ))
                .unwrap();
            assert!(retry.check.passed(), "{point}/{action}: {:?}", retry.check);
            assert_eq!(retry.libraries.len(), 2);
            assert_eq!(retry.groups.len(), 2);
            assert_eq!(groups.list().unwrap().len(), 3);
            println!(
                "verified {point}/{action}: recovery={recovered}, existing library/group/preference retained, retry complete"
            );
        }
    }
}

/// 内容核对完、登记之前进程结束：不撤回，补登记时不用再读备份（ADR 0021）。
#[test]
fn a_restore_interrupted_before_registration_is_registered_later_without_the_backup() {
    let temp = tempfile::tempdir().unwrap();
    let (a, image_a, _) = tagged(temp.path(), "A", 70);
    let (b, _, _) = tagged(temp.path(), "B", 71);
    let source_groups = ReferenceGroups::open(&temp.path().join("source-groups")).unwrap();
    source_groups
        .save_group("A-参考", &mut [pin(&a, &image_a, "A-pin")])
        .unwrap();
    let registry = [registration(&a), registration(&b)];
    let scope = compute_scope(
        &registry,
        &source_groups.list().unwrap(),
        &ScopeSelection::All,
    );
    let mut app = TagCatalog::open(&temp.path().join("existing-app")).unwrap();
    app.synchronize(&a).unwrap();
    app.synchronize(&b).unwrap();
    let backup = temp.path().join("backup");
    std::fs::create_dir_all(&backup).unwrap();
    BackupTarget::new(&backup)
        .run_with_catalog(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &source_groups,
            },
            &app.inspect().unwrap(),
            at(1),
            &mut |_| {},
        )
        .unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["content_restore_fault_child", "--exact", "--ignored"])
        .env("KINSHOKO_T12_FAULT_ROOT", temp.path())
        .env("KINSHOKO_FAULT", "content_restore_committed@1")
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(99));
    std::fs::remove_dir_all(&backup).unwrap();

    let groups = ReferenceGroups::open(&temp.path().join("target-groups")).unwrap();
    let restored = temp.path().join("restored");
    assert_eq!(recover_restores(&groups).unwrap(), 0, "核对过的内容不撤回");
    assert_eq!(groups.list().unwrap().len(), 1);
    let pending = pending_restores(&groups).unwrap();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending[0].libraries.len(), 2);

    // 登记表写不进去：仍留着待办，也不会多出一份图库。
    let device_dir = temp.path().join("device");
    std::fs::create_dir_all(device_dir.join("device.json.tmp")).unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&device_dir).unwrap();
    let register = |device: &mut kinshoko_core::DeviceLibraries| {
        let (inspected, _) = kinshoko_core::DeviceLibraries::inspect_restored(
            device.libraries(),
            &pending[0].libraries,
        );
        device.add_registrations(inspected)
    };
    assert!(register(&mut device).is_err());
    settle_restores(&groups, &|_| false).unwrap();
    assert_eq!(std::fs::read_dir(&restored).unwrap().count(), 2, "只剩图库");
    assert_eq!(pending_restores(&groups).unwrap(), pending);

    // 模拟 rc.1 已清掉暂存，删 v1 日志前退出。此时图库和参考组都已有可核对的来源。
    let path = temp
        .path()
        .join("target-groups/restore-transactions")
        .join(format!("{}.json", pending[0].id));
    let mut legacy: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    legacy["version"] = serde_json::json!(1);
    legacy.as_object_mut().unwrap().remove("staged");
    std::fs::write(&path, legacy.to_string()).unwrap();
    assert_eq!(recover_restores(&groups).unwrap(), 0);
    assert_eq!(pending_restores(&groups).unwrap(), pending);
    assert_eq!(groups.list().unwrap().len(), 1);

    std::fs::remove_dir(device_dir.join("device.json.tmp")).unwrap();
    register(&mut device).unwrap();
    // 只登记了一部分时，已登记的不再列出。
    let first = &pending[0].libraries[0].id;
    settle_restores(&groups, &|id| id == first).unwrap();
    let remaining = pending_restores(&groups).unwrap().remove(0);
    assert!(!remaining.matches_retry(&remaining.id, std::slice::from_ref(first)));
    assert!(!remaining.matches_retry("gone", &[remaining.libraries[0].id.clone()]));
    assert!(remaining.matches_retry(&remaining.id, &[remaining.libraries[0].id.clone()]));
    assert_eq!(
        pending_restores(&groups).unwrap()[0].libraries,
        pending[0].libraries[1..]
    );
    // 从列表移除只划掉这一个，不碰它的文件夹；暂存清不掉（这里换成一个文件）也算移除了。
    let stage = restored.join(format!(".kinshoko-restore-{}.incomplete", pending[0].id));
    std::fs::write(&stage, b"locked").unwrap();
    assert!(settle_restores(&groups, &|_| false).is_err(), "暂存清不掉");
    forget_restore(&groups, &remaining.id, &remaining.libraries[0].id).unwrap();
    assert!(pending_restores(&groups).unwrap().is_empty());
    assert!(remaining.libraries[0].root.exists());
    std::fs::remove_file(&stage).unwrap();
    let registered = device.libraries().to_vec();
    settle_restores(&groups, &|id| registered.iter().any(|l| l.id == id)).unwrap();
    assert!(pending_restores(&groups).unwrap().is_empty());
    assert_eq!(recover_restores(&groups).unwrap(), 0);
    assert_eq!(registered.len(), 2);
    assert_eq!(std::fs::read_dir(&restored).unwrap().count(), 2);
}

#[test]
fn older_content_snapshot_cannot_replay_legacy_program_settings() {
    let temp = tempfile::tempdir().unwrap();
    let (source, image, local) = tagged(temp.path(), "source", 84);
    source
        .edit_tags(
            std::slice::from_ref(&image),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "雪".into(),
                    lang: "zh-CN".into(),
                },
            }],
        )
        .unwrap();
    let other = source
        .vocabulary()
        .unwrap()
        .tags
        .into_iter()
        .find(|tag| tag.id != local)
        .unwrap()
        .id;
    insert_tag_group(&source, "旧版程序分组", None, &[]);
    source
        .set_tag_approx(
            &local,
            &other,
            kinshoko_core::approx::ApproxRelation::Similar,
        )
        .unwrap();
    let registry = [registration(&source)];
    let groups = ReferenceGroups::open(&temp.path().join("groups")).unwrap();
    let scope = compute_scope(&registry, &groups.list().unwrap(), &ScopeSelection::All);
    let target_dir = temp.path().join("backup");
    std::fs::create_dir_all(&target_dir).unwrap();
    let backup = BackupTarget::new(&target_dir);
    // Compatibility API produces the former whole-DB payload, without an app catalog adapter.
    let saved = backup
        .run(
            &scope,
            &BackupSources {
                libraries: &registry,
                groups: &groups,
            },
            at(1),
            &mut |_| {},
        )
        .unwrap();
    let mut app = TagCatalog::open(&temp.path().join("target-app")).unwrap();
    let restored = BackupSource::Folder(backup.clone())
        .restore(RestoreRequest::new(
            &saved.snapshot_id,
            &temp.path().join("restored"),
            &groups,
            at(2),
            &app.inspect().unwrap(),
        ))
        .unwrap();
    assert!(restored.check.passed(), "{:?}", restored.check);
    let copy = Library::open(&restored.libraries[0].library.root).unwrap();
    let existing_group = app.create_group("当前程序分组", None).unwrap();
    app.synchronize(&copy).unwrap();
    assert_eq!(
        app.group_definitions()
            .unwrap()
            .iter()
            .map(|group| group.id.clone())
            .collect::<Vec<_>>(),
        [existing_group],
        "old content restore must not replay source settings"
    );
    assert!(copy.personal_approx("zh-CN").unwrap().is_empty());
    assert_eq!(source.personal_approx("zh-CN").unwrap().len(), 1);
}
