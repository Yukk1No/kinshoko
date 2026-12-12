//! 程序设置备份：无效或变化的包、两个身份共用一个词（接 `application_settings_backup.rs`）。

use super::*;

#[test]
fn invalid_or_changed_packages_leave_existing_configuration_usable() {
    let dir = tempfile::tempdir().unwrap();
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    catalog.create_group("当前配置", None).unwrap();
    let mut settings = AppSettings::open(&dir.path().join("config")).unwrap();
    settings
        .set_viewer_background(kinshoko_core::ViewerBackground::Light)
        .unwrap();
    let path = dir.path().join("backup.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &catalog, &path).unwrap();
    let preview = ApplicationSettingsBackup::inspect(&path).unwrap();
    let bytes = std::fs::read(&path).unwrap();
    let mut package: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    package["version"] = 999.into();
    let incompatible = serde_json::to_vec(&package).unwrap();
    std::fs::write(&path, &incompatible).unwrap();
    // 预览不给不兼容的包指纹；指纹对得上，恢复自己也要拒绝。
    let fingerprint = format!(
        "{:x}",
        <sha2::Sha256 as sha2::Digest>::digest(&incompatible)
    );
    assert!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &path,
            &fingerprint
        )
        .unwrap_err()
        .to_string()
        .contains("兼容")
    );
    assert_eq!(catalog.group_definitions().unwrap()[0].name, "当前配置");
    std::fs::write(&path, bytes).unwrap();
    catalog.create_group("后来的配置", None).unwrap();
    ApplicationSettingsBackup::export(&settings, &catalog, &path).unwrap();
    assert!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &path,
            &preview.fingerprint
        )
        .unwrap_err()
        .to_string()
        .contains("变化")
    );
    assert_eq!(catalog.group_definitions().unwrap().len(), 2);
    let empty = TagCatalog::open(&dir.path().join("empty")).unwrap();
    let empty_settings = AppSettings::open(&dir.path().join("empty-config")).unwrap();
    ApplicationSettingsBackup::export(&empty_settings, &empty, &path).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&path)
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(&mut settings, &mut catalog, &path, &fingerprint)
        .unwrap();
    assert!(catalog.group_definitions().unwrap().is_empty());
    assert_eq!(
        settings.viewer_background(),
        Some(kinshoko_core::ViewerBackground::Mid)
    );
}

#[test]
fn restored_external_ownership_does_not_change_when_two_portable_identities_share_a_word() {
    use kinshoko_core::library::PackageOrigin;
    let dir = tempfile::tempdir().unwrap();
    let (library, image) = tagged(dir.path());
    let mut source = TagCatalog::open(&dir.path().join("source")).unwrap();
    let original_id = source.synchronize(&library).unwrap().mappings[0]
        .catalog_id
        .clone();
    let lens = library.take_reference_lens().unwrap();
    let mut snapshot = lens.snapshot(&image).unwrap();
    snapshot.tags[0].definition.as_mut().unwrap().id = "000-independent-portable-identity".into();
    let second = Library::create(&dir.path().join("second"), "独立定义来源").unwrap();
    second
        .import_from_package(
            &PackageOrigin {
                package_id: "fixture".into(),
                source_library_id: library.info().id.clone(),
                source_image_id: image.clone(),
                group_id: "fixture-group".into(),
                group_name: "参考组".into(),
                exported_at: 1,
                location: "fixture.kinshoko-group".into(),
            },
            &std::fs::read(lens.original_path(&image).unwrap()).unwrap(),
            &snapshot,
        )
        .unwrap();
    source.synchronize(&second).unwrap();
    let settings = AppSettings::open(&dir.path().join("source-config")).unwrap();
    let path = dir.path().join("backup.kinshoko-settings");
    ApplicationSettingsBackup::export(&settings, &source, &path).unwrap();
    let mut restored = TagCatalog::open(&dir.path().join("restored")).unwrap();
    let mut settings = AppSettings::open(&dir.path().join("restored-config")).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&path)
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(&mut settings, &mut restored, &path, &fingerprint)
        .unwrap();
    let (third, _) = tagged(&dir.path().join("third"));
    let after = restored.synchronize(&third).unwrap();
    assert_eq!(
        after
            .mappings
            .iter()
            .find(|m| m.library_id == third.info().id)
            .unwrap()
            .catalog_id,
        original_id,
        "explicit external ownership is configuration, not alphabetical tag order"
    );
}

#[test]
fn custom_preferences_count_name_preferences_and_changed_tag_groups() {
    use kinshoko_core::tag_catalog::CatalogGroupEdit;
    let dir = tempfile::tempdir().unwrap();
    let (library, _image) = tagged(dir.path());
    let settings = AppSettings::open(&dir.path().join("config")).unwrap();
    let custom = |catalog: &TagCatalog| {
        ApplicationSettingsBackup::has_custom_preferences(&settings, catalog).unwrap()
    };
    let fresh = |name: &str| {
        let mut catalog = TagCatalog::open(&dir.path().join(name)).unwrap();
        catalog.synchronize(&library).unwrap();
        catalog.ensure_preset_groups(false).unwrap();
        catalog
    };

    assert!(!custom(
        &TagCatalog::open(&dir.path().join("never-preset")).unwrap()
    ));
    let untouched = fresh("untouched");
    assert!(!custom(&untouched), "only the untouched preset groups");

    let mut renamed = fresh("renamed");
    let vocabulary = renamed.search_vocabulary(&library).unwrap();
    let preset = renamed.group_definitions().unwrap()[0].id.clone();
    renamed
        .edit_group(
            &CatalogGroupEdit::Rename {
                group_id: preset.clone(),
                name: "头发".into(),
            },
            &vocabulary,
        )
        .unwrap();
    assert!(custom(&renamed), "a renamed preset group");

    let mut deleted = fresh("deleted");
    for group in deleted.group_definitions().unwrap() {
        deleted
            .edit_group(
                &CatalogGroupEdit::Delete { group_id: group.id },
                &vocabulary,
            )
            .unwrap();
    }
    assert!(custom(&deleted), "deleted preset groups");

    let mut created = fresh("created");
    created.create_group("场景", None).unwrap();
    assert!(custom(&created), "a group of the artist's own");

    let mut named = fresh("named");
    let tag = named.inspect().unwrap().tags[0].clone();
    named
        .set_name_preference(&tag.id, &tag.default_names[0])
        .unwrap();
    assert!(custom(&named), "an explicit name preference");
}
