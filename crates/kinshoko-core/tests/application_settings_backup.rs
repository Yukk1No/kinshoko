//! T13: public configuration actions with real Library/SQLite/files.
//! Legacy Library group rows are seeded directly because Library no longer writes them.
use image::{Rgba, RgbaImage};
use kinshoko_core::library::{
    FactSource, ImportSource, LocalizedName, SourceTag, TagNamespace, TagRef,
};
use kinshoko_core::{
    AppSettings, Library, ShortcutAction,
    application_settings_backup::{ApplicationSettingsBackup, SettingsBackupError},
    tag_catalog::TagCatalog,
};
use std::fs;
use std::path::Path;

#[path = "application_settings_backup_failures.rs"]
mod failures;
#[path = "support/legacy_tag_groups.rs"]
mod legacy_tag_groups;
#[path = "application_settings_backup_packages.rs"]
mod packages;
use legacy_tag_groups::insert_tag_group;

fn tagged(dir: &Path) -> (Library, String) {
    let library = Library::create(&dir.join("library"), "资料库").unwrap();
    let file = dir.join("image.png");
    RgbaImage::from_pixel(5, 3, Rgba([10, 20, 30, 255]))
        .save(&file)
        .unwrap();
    let report = library.import(ImportSource { paths: vec![file] }).wait();
    let id = report.items[0].outcome.image_id().unwrap();
    library.use_translations_for_new_tags(kinshoko_core::library::TagTranslations {
        entries: vec![kinshoko_core::library::TagTranslation {
            external: "parted_hair".into(),
            namespace: Default::default(),
            names: std::collections::BTreeMap::from([("zh-CN".into(), "分缝发型".into())]),
            aliases: vec![],
        }],
    });
    library
        .replace_source_tags(
            &FactSource::model("fixture"),
            id,
            &[SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "parted_hair".into(),
                },
                score: None,
            }],
        )
        .unwrap();
    (library, id.to_owned())
}
/// 单独导出的偏好设置文件的字节。
fn read(path: &Path) -> Vec<u8> {
    ApplicationSettingsBackup::read_file(path).unwrap()
}

#[test]
fn a_blank_application_restores_the_explicit_default_name_and_shell_preferences() {
    let dir = tempfile::tempdir().unwrap();
    let (library, _image) = tagged(dir.path());
    let mut source = TagCatalog::open(&dir.path().join("source")).unwrap();
    let inspection = source.synchronize(&library).unwrap();
    let tag = &inspection.tags[0];
    let default = tag.default_names[0].clone();
    source.set_name_preference(&tag.id, &default).unwrap();
    let mut settings = AppSettings::open(&dir.path().join("source-config")).unwrap();
    settings.set_autostart(false).unwrap();
    settings.set_show_approx_source(true).unwrap();
    let package = dir.path().join("settings.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &source, &package).unwrap();
    let mut target = TagCatalog::open(&dir.path().join("target")).unwrap();
    let mut target_settings = AppSettings::open(&dir.path().join("target-config")).unwrap();
    target_settings.set_autostart(true).unwrap();
    target_settings.set_close_to_tray(false).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(
        &mut target_settings,
        &mut target,
        &read(&package),
        &fingerprint,
    )
    .unwrap();
    let restored = target.inspect().unwrap();
    assert_eq!(
        restored.tags.len(),
        1,
        "the package must explain names without the original library"
    );
    assert_eq!(
        restored.tags[0].name_preferences,
        vec![LocalizedName {
            lang: default.lang,
            name: default.name
        }]
    );
    assert!(
        target_settings.autostart(),
        "starting with Windows belongs to this computer"
    );
    assert!(!target_settings.close_to_tray());
    assert!(target_settings.show_approx_source());
}

#[test]
fn replacement_keeps_deleted_aliases_and_migrated_rules_deleted_after_reconnect() {
    use kinshoko_core::approx::ApproxRelation;
    use kinshoko_core::library::{TagAlias, TagTranslation, TagTranslations};
    use kinshoko_core::tag_catalog::{CatalogApproxEdit, CatalogGroupEdit};
    let dir = tempfile::tempdir().unwrap();
    let (library, image) = tagged(dir.path());
    library
        .replace_source_tags(
            &FactSource::model("fixture"),
            &image,
            &[
                SourceTag {
                    tag: TagRef::External {
                        namespace: TagNamespace::General,
                        name: "parted_hair".into(),
                    },
                    score: None,
                },
                SourceTag {
                    tag: TagRef::External {
                        namespace: TagNamespace::General,
                        name: "long_hair".into(),
                    },
                    score: None,
                },
            ],
        )
        .unwrap();
    let locals = library
        .vocabulary()
        .unwrap()
        .tags
        .into_iter()
        .map(|t| t.id)
        .collect::<Vec<_>>();
    let old = insert_tag_group(&library, "旧分组", None, &locals);
    library
        .set_tag_approx(&locals[0], &locals[1], ApproxRelation::Similar)
        .unwrap();
    let source_dir = dir.path().join("source");
    let mut source = TagCatalog::open(&source_dir).unwrap();
    let inspection = source.synchronize(&library).unwrap();
    let mut vocabulary = source.search_vocabulary(&library).unwrap();
    for tag in &mut vocabulary.tags {
        tag.id = inspection
            .mappings
            .iter()
            .find(|m| m.local_tag_id == tag.id)
            .unwrap()
            .catalog_id
            .clone();
    }
    let pair = inspection
        .tags
        .iter()
        .map(|t| t.id.clone())
        .collect::<Vec<_>>();
    let migrated = source.group_definitions().unwrap()[0].id.clone();
    source
        .edit_group(
            &CatalogGroupEdit::Delete { group_id: migrated },
            &vocabulary,
        )
        .unwrap();
    source
        .edit_approx(
            &CatalogApproxEdit::Remove {
                a: pair[0].clone(),
                b: pair[1].clone(),
            },
            &vocabulary,
        )
        .unwrap();
    let kept = source.create_group("保留的全局分组", None).unwrap();
    source
        .edit_group(
            &CatalogGroupEdit::AddMembers {
                group_id: kept.clone(),
                tag_ids: pair.clone(),
            },
            &vocabulary,
        )
        .unwrap();
    let alias = TagAlias {
        name: "旧叫法".into(),
        lang: Some("zh-CN".into()),
    };
    source.add_alias(&pair[0], &alias).unwrap();
    source.remove_alias(&pair[0], &alias).unwrap();
    let settings = AppSettings::open(&source_dir).unwrap();
    let package = dir.path().join("backup.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &source, &package).unwrap();
    let target_dir = dir.path().join("target");
    let mut target = TagCatalog::open(&target_dir).unwrap();
    target.create_group("不得合并回来", None).unwrap();
    let mut target_settings = AppSettings::open(&target_dir).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(
        &mut target_settings,
        &mut target,
        &read(&package),
        &fingerprint,
    )
    .unwrap();
    assert_eq!(
        target
            .group_definitions()
            .unwrap()
            .iter()
            .map(|g| g.name.as_str())
            .collect::<Vec<_>>(),
        vec!["保留的全局分组"]
    );
    assert_eq!(target.group_definitions().unwrap()[0].members, pair);
    drop(target);
    let mut target = TagCatalog::open(&target_dir).unwrap();
    target.synchronize(&library).unwrap();
    let external = target
        .inspect()
        .unwrap()
        .tags
        .into_iter()
        .find(|t| t.id == pair[0])
        .unwrap()
        .external[0]
        .name
        .clone();
    target
        .install_name_defaults(TagTranslations {
            entries: vec![TagTranslation {
                external,
                namespace: Default::default(),
                names: Default::default(),
                aliases: vec![alias.clone()],
            }],
        })
        .unwrap();
    assert!(
        !target
            .inspect()
            .unwrap()
            .tags
            .iter()
            .find(|t| t.id == pair[0])
            .unwrap()
            .aliases
            .contains(&alias)
    );
    assert_eq!(target.group_definitions().unwrap().len(), 1);
    assert!(
        target
            .group_migrations()
            .unwrap()
            .iter()
            .any(|m| m.source.group.id == old && m.target.is_none())
    );
    assert!(target.approx_definitions().unwrap().is_empty());
    assert!(
        target
            .approx_decisions()
            .unwrap()
            .iter()
            .any(|r| r.explicit && r.relation.is_none())
    );
    assert!(
        target
            .approx_migrations()
            .unwrap()
            .iter()
            .all(|m| m.confirmed)
    );
}

#[test]
fn restoring_settings_keeps_current_library_identity_corrections_and_every_image_fact() {
    use kinshoko_core::library::{ContentRating, ImageEdit, TagEdit};
    use kinshoko_core::tag_catalog::CatalogCorrection;
    let dir = tempfile::tempdir().unwrap();
    let (library, image) = tagged(dir.path());
    let app = dir.path().join("app");
    let mut catalog = TagCatalog::open(&app).unwrap();
    let before = catalog.synchronize(&library).unwrap();
    let local = before.mappings[0].local_tag_id.clone();
    let mut settings = AppSettings::open(&app).unwrap();
    settings.set_safe_mode(false).unwrap();
    let package = dir.path().join("backup.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &catalog, &package).unwrap();
    let corrected = catalog
        .correct(&library, &local, CatalogCorrection::Separate)
        .unwrap();
    let current_id = corrected.mappings[0].catalog_id.clone();
    catalog
        .set_name_preference(
            &current_id,
            &LocalizedName {
                lang: "zh-CN".into(),
                name: "恢复前临时偏好".into(),
            },
        )
        .unwrap();
    let folder = library.create_folder("整理目录", None).unwrap();
    library
        .edit(
            std::slice::from_ref(&image),
            &[
                ImageEdit::SetNote {
                    text: "独立人工备注".into(),
                },
                ImageEdit::SetRating {
                    rating: ContentRating::General,
                },
                ImageEdit::AddToFolder { folder_id: folder },
            ],
        )
        .unwrap();
    library
        .edit_tags(
            std::slice::from_ref(&image),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "人工标签".into(),
                    lang: "zh-CN".into(),
                },
            }],
        )
        .unwrap();
    catalog.synchronize(&library).unwrap();
    let snapshot = (
        serde_json::to_value(library.image(&image).unwrap()).unwrap(),
        library.image_tags(&image, "zh-CN").unwrap(),
        library.image_rating(&image).unwrap(),
    );
    let original = std::fs::read(library.original_path(&image).unwrap()).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(
        &mut settings,
        &mut catalog,
        &read(&package),
        &fingerprint,
    )
    .unwrap();
    let restored = catalog.synchronize(&library).unwrap();
    assert_eq!(
        restored
            .mappings
            .iter()
            .find(|m| m.local_tag_id == local)
            .unwrap()
            .catalog_id,
        current_id,
        "settings restore must not undo the current provider identity"
    );
    assert!(
        restored
            .tags
            .iter()
            .find(|t| t.id == current_id)
            .unwrap()
            .name_preferences
            .is_empty(),
        "absent preferences are replaced, not merged"
    );
    assert_eq!(
        (
            serde_json::to_value(library.image(&image).unwrap()).unwrap(),
            library.image_tags(&image, "zh-CN").unwrap(),
            library.image_rating(&image).unwrap()
        ),
        snapshot
    );
    assert_eq!(
        std::fs::read(library.original_path(&image).unwrap()).unwrap(),
        original
    );
}

#[test]
fn a_settings_write_failure_keeps_the_old_complete_configuration() {
    let dir = tempfile::tempdir().unwrap();
    let mut source = TagCatalog::open(&dir.path().join("source")).unwrap();
    source.create_group("备份中的配置", None).unwrap();
    let mut source_settings = AppSettings::open(&dir.path().join("source-config")).unwrap();
    source_settings.set_show_approx_source(true).unwrap();
    let package = dir.path().join("backup.kinshoko-settings");
    ApplicationSettingsBackup::export(&source_settings, &source, &package).unwrap();
    let target_dir = dir.path().join("target");
    let config = dir.path().join("target-config");
    let mut target = TagCatalog::open(&target_dir).unwrap();
    target.create_group("现有完整配置", None).unwrap();
    let mut settings = AppSettings::open(&config).unwrap();
    settings.set_show_approx_source(false).unwrap();
    std::fs::remove_file(config.join("settings.json")).unwrap();
    std::fs::create_dir(config.join("settings.json")).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
        .unwrap()
        .fingerprint;
    let error = ApplicationSettingsBackup::restore_checked(
        &mut settings,
        &mut target,
        &read(&package),
        &fingerprint,
    )
    .unwrap_err();
    assert!(matches!(
        error,
        kinshoko_core::application_settings_backup::SettingsBackupError::Settings(_)
    ));
    let text = error.to_string();
    assert_eq!(
        serde_json::to_value(kinshoko_core::error_projection::ErrorKind::from(error)).unwrap()["code"],
        "settingsIo"
    );
    assert!(text.starts_with("读写设置文件失败："), "{text}");
    assert_eq!(
        target
            .group_definitions()
            .unwrap()
            .iter()
            .map(|g| g.name.as_str())
            .collect::<Vec<_>>(),
        vec!["现有完整配置"]
    );
    assert!(!settings.show_approx_source());
}

const RESTORE_CHILD: &str = "child_restores_until_configuration_fault";
#[test]
#[ignore = "executed by the crash parent with a real persistent configuration"]
fn child_restores_until_configuration_fault() {
    let dir =
        std::path::PathBuf::from(std::env::var_os("KINSHOKO_TEST_SETTINGS_RESTORE_DIR").unwrap());
    let mut catalog = TagCatalog::open(&dir.join("target")).unwrap();
    let mut settings = AppSettings::open(&dir.join("target-config")).unwrap();
    let package = dir.join("backup.kinshoko-settings");
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
        .unwrap()
        .fingerprint;
    let result = ApplicationSettingsBackup::restore_checked(
        &mut settings,
        &mut catalog,
        &read(&package),
        &fingerprint,
    );
    if std::env::var("KINSHOKO_FAULT_ACTION").as_deref() == Ok("error") {
        assert!(result.is_err());
    } else {
        result.unwrap();
    }
}

fn interrupt_restore(root: &Path, point: &str, action: &str) {
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([RESTORE_CHILD, "--exact", "--ignored", "--nocapture"])
        .env("KINSHOKO_TEST_SETTINGS_RESTORE_DIR", root)
        .env("KINSHOKO_FAULT", point)
        .env("KINSHOKO_FAULT_ACTION", action)
        .status()
        .unwrap();
    assert_eq!(
        status.code(),
        Some(if action == "error" { 0 } else { 99 }),
        "{point} {action}"
    );
}

#[test]
fn restart_recovers_one_complete_configuration_after_catalog_publication_is_interrupted() {
    for point in [
        "settings_restore_after_journal",
        "settings_restore_after_catalog",
        "settings_restore_after_settings",
    ] {
        for action in ["crash", "error"] {
            let dir = tempfile::tempdir().unwrap();
            let mut source = TagCatalog::open(&dir.path().join("source")).unwrap();
            source.create_group("备份配置", None).unwrap();
            let mut source_settings = AppSettings::open(&dir.path().join("source-config")).unwrap();
            source_settings.set_show_approx_source(true).unwrap();
            ApplicationSettingsBackup::export(
                &source_settings,
                &source,
                &dir.path().join("backup.kinshoko-settings"),
            )
            .unwrap();
            let mut target = TagCatalog::open(&dir.path().join("target")).unwrap();
            target.create_group("现有配置", None).unwrap();
            let mut target_settings = AppSettings::open(&dir.path().join("target-config")).unwrap();
            target_settings.set_show_approx_source(false).unwrap();
            drop(target);
            drop(target_settings);
            interrupt_restore(dir.path(), point, action);
            let data = dir.path().join("target");
            let config = dir.path().join("target-config");
            assert_eq!(
                ApplicationSettingsBackup::recover(&data, &config).unwrap(),
                action == "crash"
            );
            assert!(!ApplicationSettingsBackup::recover(&data, &config).unwrap());
            let mut recovered = TagCatalog::open(&data).unwrap();
            let mut settings = AppSettings::open(&config).unwrap();
            assert_eq!(recovered.group_definitions().unwrap()[0].name, "现有配置");
            assert!(!settings.show_approx_source(), "{point} {action}");
            let package = dir.path().join("backup.kinshoko-settings");
            let fingerprint = ApplicationSettingsBackup::inspect(&read(&package))
                .unwrap()
                .fingerprint;
            ApplicationSettingsBackup::restore_checked(
                &mut settings,
                &mut recovered,
                &read(&package),
                &fingerprint,
            )
            .unwrap();
            assert_eq!(recovered.group_definitions().unwrap()[0].name, "备份配置");
            assert!(settings.show_approx_source());
        }
    }
}

const JOURNAL: &str = "application-settings-restore.json";

fn assert_only_group(data: &Path, expected: &str) {
    let catalog = TagCatalog::open(data).unwrap();
    let groups = catalog.group_definitions().unwrap();
    assert_eq!(groups.len(), 1);
    assert_eq!(groups[0].name, expected);
}

fn assert_conflict_recovered_once(data: &Path, config: &Path, original: &[u8]) {
    for expected in [true, false] {
        assert_eq!(
            ApplicationSettingsBackup::recover(data, config).unwrap(),
            expected
        );
        assert!(!data.join(JOURNAL).exists());
        assert_only_group(data, "before");
        let settings = AppSettings::open(config).unwrap();
        assert!(!settings.show_approx_source());
        assert_eq!(settings.shortcut(ShortcutAction::Capture), Some("F3"));
        assert_eq!(settings.shortcut(ShortcutAction::PinClipboard), Some("F3"));
    }
    assert!(fs::read_dir(data).unwrap().any(|entry| {
        let path = entry.unwrap().path();
        path.extension().is_some_and(|ext| ext == "json") && read(&path) == original
    }));
}

#[test]
fn settings_restore_crash_with_capture_on_default_pin_key_recovers_once() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut source = TagCatalog::open(&root.join("source")).unwrap();
    source.create_group("after", None).unwrap();
    let mut settings = AppSettings::open(&root.join("source-config")).unwrap();
    settings.set_show_approx_source(true).unwrap();
    ApplicationSettingsBackup::export(&settings, &source, &root.join("backup.kinshoko-settings"))
        .unwrap();

    let data = root.join("target");
    let config = root.join("target-config");
    TagCatalog::open(&data)
        .unwrap()
        .create_group("before", None)
        .unwrap();
    fs::create_dir(&config).unwrap();
    fs::write(
        config.join("settings.json"),
        r#"{"version":1,"shortcuts":{"capture":"F3"}}"#,
    )
    .unwrap();
    interrupt_restore(root, "settings_restore_after_catalog", "crash");
    let journal = read(&data.join(JOURNAL));
    assert_only_group(&data, "after");
    assert_conflict_recovered_once(&data, &config, &journal);
}

#[test]
fn legacy_settings_journal_is_preserved_and_replayed_only_internally() {
    use sha2::{Digest, Sha256};
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("target");
    let config = dir.path().join("config");
    let mut before = TagCatalog::open(&dir.path().join("before")).unwrap();
    before.create_group("before", None).unwrap();
    let mut settings = AppSettings::open(&config).unwrap();
    let bytes = ApplicationSettingsBackup::export_bytes(&settings, &before).unwrap();
    let mut old: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    old["settings"]["shortcuts"] = serde_json::json!({"capture":"F3"});
    let original = serde_json::to_vec(&old).unwrap();

    let mut target = TagCatalog::open(&data).unwrap();
    target.create_group("after", None).unwrap();
    settings.set_show_approx_source(true).unwrap();
    assert!(matches!(
        ApplicationSettingsBackup::inspect(&original),
        Err(SettingsBackupError::PackageSharedShortcut)
    ));
    assert!(matches!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut target,
            &original,
            &format!("{:x}", Sha256::digest(&original)),
        ),
        Err(SettingsBackupError::PackageSharedShortcut)
    ));
    drop(target);
    let journal = data.join(JOURNAL);
    old["catalog"]["groups"][0]["name"] = "".into();
    let invalid = serde_json::to_vec(&old).unwrap();
    fs::write(&journal, &invalid).unwrap();
    assert!(matches!(
        ApplicationSettingsBackup::recover(&data, &config),
        Err(SettingsBackupError::RestorePending(cause))
            if matches!(*cause, SettingsBackupError::Catalog(_))
    ));
    assert_eq!(read(&journal), invalid);
    assert_only_group(&data, "after");
    assert!(AppSettings::open(&config).unwrap().show_approx_source());

    fs::write(&journal, &original).unwrap();
    let blocked = config.join("settings.json.tmp");
    fs::create_dir(&blocked).unwrap();
    assert!(matches!(
        ApplicationSettingsBackup::recover(&data, &config),
        Err(SettingsBackupError::Settings(_))
    ));
    assert_eq!(read(&journal), original);
    fs::remove_dir(blocked).unwrap();
    assert_conflict_recovered_once(&data, &config, &original);
}

#[test]
fn an_invalid_key_after_a_conflict_blocks_settings_restore_before_publication() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("target");
    let mut target = TagCatalog::open(&data).unwrap();
    target.create_group("before", None).unwrap();
    let source = TagCatalog::open(&dir.path().join("source")).unwrap();
    let mut settings = AppSettings::open(&data).unwrap();
    settings.set_show_approx_source(true).unwrap();
    let bytes = ApplicationSettingsBackup::export_bytes(&settings, &source).unwrap();
    let preview = ApplicationSettingsBackup::inspect(&bytes).unwrap();
    let invalid = r#"{"version":1,"shortcuts":{"capture":"F3","hideAllPins":"Ctrl+A+B"}}"#;
    fs::write(data.join("settings.json"), invalid).unwrap();
    let mut settings = AppSettings::open(&data).unwrap();
    assert!(matches!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut target,
            &bytes,
            &preview.fingerprint
        ),
        Err(SettingsBackupError::Shortcut(_))
    ));
    assert!(!data.join(JOURNAL).exists());
    assert_eq!(target.group_definitions().unwrap()[0].name, "before");
    assert_eq!(read(&data.join("settings.json")), invalid.as_bytes());
}
