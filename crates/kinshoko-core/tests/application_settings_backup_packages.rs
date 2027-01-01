//! 程序设置备份：无效或变化的包、两个身份共用一个词、只换可带走的设置（接
//! `application_settings_backup.rs`）。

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
    let bytes = read(&path);
    let preview = ApplicationSettingsBackup::inspect(&bytes).unwrap();
    let mut package: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    package["version"] = 999.into();
    let incompatible = serde_json::to_vec(&package).unwrap();
    // 预览不给不兼容的包指纹；指纹对得上，恢复自己也要拒绝。
    let fingerprint = format!(
        "{:x}",
        <sha2::Sha256 as sha2::Digest>::digest(&incompatible)
    );
    assert!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &incompatible,
            &fingerprint
        )
        .unwrap_err()
        .to_string()
        .contains("兼容")
    );
    assert_eq!(catalog.group_definitions().unwrap()[0].name, "当前配置");
    catalog.create_group("后来的配置", None).unwrap();
    ApplicationSettingsBackup::export(&settings, &catalog, &path).unwrap();
    assert!(
        ApplicationSettingsBackup::restore_checked(
            &mut settings,
            &mut catalog,
            &read(&path),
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
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&path))
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(
        &mut settings,
        &mut catalog,
        &read(&path),
        &fingerprint,
    )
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
    let fingerprint = ApplicationSettingsBackup::inspect(&read(&path))
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(
        &mut settings,
        &mut restored,
        &read(&path),
        &fingerprint,
    )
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

/// 另一台电脑：可带走的设置都不是默认值，本机的设置也是它自己的。
fn other_computer(dir: &Path) -> (AppSettings, TagCatalog) {
    use kinshoko_core::library::SafeModeScope;
    use kinshoko_core::tagging::Device;
    use kinshoko_core::{TagDisplay, TagStyle, UpdateChannel, ViewerBackground};
    let mut settings = AppSettings::open(&dir.join("other-config")).unwrap();
    settings.set_safe_mode(false).unwrap();
    settings
        .set_safe_mode_scope(SafeModeScope::Explicit)
        .unwrap();
    settings.set_show_approx_source(true).unwrap();
    settings.set_force_srgb(true).unwrap();
    settings
        .set_viewer_background(ViewerBackground::Checker)
        .unwrap();
    settings.set_keep_selection_on_safe_mode(true).unwrap();
    settings.set_pin_edge_contrast(true).unwrap();
    settings
        .set_tag_display(TagDisplay {
            style: TagStyle::Grouped,
            high: 0.9,
            low: 0.2,
        })
        .unwrap();
    settings.set_subscriptions(false).unwrap();
    settings.set_autostart(false).unwrap();
    settings.set_tagging_device(Some(Device::Cpu)).unwrap();
    settings.set_run_log(false).unwrap();
    settings.set_update_channel(UpdateChannel::Stable).unwrap();
    settings.set_inspector_width(500).unwrap();
    settings.set_inspector_open(true).unwrap();
    settings.set_wall_density(400).unwrap();
    let catalog = TagCatalog::open(&dir.join("other")).unwrap();
    (settings, catalog)
}

/// 偏好设置包只换可带走的设置（GLOSSARY“偏好设置包”）；开机自启、打标硬件、运行日志、更新通道、
/// 按 sRGB 显示与详情面板、缩略图大小这些界面状态留这台电脑的。
#[test]
fn restoring_replaces_portable_settings_and_keeps_this_computers_own() {
    use kinshoko_core::library::SafeModeScope;
    use kinshoko_core::tagging::Device;
    use kinshoko_core::{ShortcutAction, TagStyle, UpdateChannel, ViewerBackground};
    let dir = tempfile::tempdir().unwrap();
    let (other, other_catalog) = other_computer(dir.path());
    let mut package: serde_json::Value = serde_json::from_slice(
        &ApplicationSettingsBackup::export_bytes(&other, &other_catalog).unwrap(),
    )
    .unwrap();
    assert!(package["settings"]["taggingDevice"].is_null());
    // 快捷键只经全局快捷键注册改，这里直接在包里清掉一个绑定。
    package["settings"]["shortcuts"] = serde_json::json!({ "capture": null });
    let package = serde_json::to_vec(&package).unwrap();

    let config = dir.path().join("config");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let mut here = AppSettings::open(&config).unwrap();
    here.set_autostart(true).unwrap();
    here.set_tagging_device(Some(Device::DirectMl)).unwrap();
    here.set_run_log(true).unwrap();
    here.set_update_channel(UpdateChannel::Beta).unwrap();
    here.set_inspector_width(300).unwrap();
    here.set_inspector_open(false).unwrap();
    here.set_wall_density(200).unwrap();
    // 按 sRGB 显示跟这台电脑的显示器有关：另一台开着，这台关着，恢复后仍关着。
    here.set_force_srgb(false).unwrap();
    here.show_tray_hint_once(|| true).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&package)
        .unwrap()
        .fingerprint;
    ApplicationSettingsBackup::restore_checked(&mut here, &mut catalog, &package, &fingerprint)
        .unwrap();

    for settings in [&here, &AppSettings::open(&config).unwrap()] {
        assert!(settings.autostart());
        assert_eq!(settings.tagging_device(), Some(Device::DirectMl));
        assert!(settings.run_log());
        assert_eq!(settings.update_channel(), UpdateChannel::Beta);
        assert_eq!(settings.inspector_width(), Some(300));
        assert!(!settings.inspector_open());
        assert_eq!(settings.wall_density(), 200);
        assert!(!settings.force_srgb());
        settings
            .clone()
            .show_tray_hint_once(|| panic!("这台电脑已经提示过"))
            .unwrap();

        assert_eq!(settings.shortcut(ShortcutAction::Capture), None);
        assert!(!settings.safe_mode());
        assert_eq!(settings.safe_mode_scope(), SafeModeScope::Explicit);
        assert!(settings.show_approx_source());
        assert_eq!(
            settings.viewer_background(),
            Some(ViewerBackground::Checker)
        );
        assert!(settings.keep_selection_on_safe_mode());
        assert!(settings.pin_edge_contrast());
        assert_eq!(settings.tag_display().style, TagStyle::Grouped);
        assert!(!settings.subscriptions());
    }
}

/// “改没改过偏好”只看可带走的设置，与恢复时替换的是同一份：只改了本机的设置时，从备份恢复默认勾上
/// 偏好设置。
#[test]
fn custom_preferences_ignore_this_computers_own_settings() {
    use kinshoko_core::UpdateChannel;
    use kinshoko_core::tagging::Device;
    let dir = tempfile::tempdir().unwrap();
    let catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let mut settings = AppSettings::open(&dir.path().join("config")).unwrap();
    let custom = |settings: &AppSettings| {
        ApplicationSettingsBackup::has_custom_preferences(settings, &catalog).unwrap()
    };
    settings.set_autostart(false).unwrap();
    settings.set_tagging_device(Some(Device::Cpu)).unwrap();
    settings.set_run_log(false).unwrap();
    settings.set_update_channel(UpdateChannel::Stable).unwrap();
    settings.set_inspector_width(500).unwrap();
    settings.set_inspector_open(true).unwrap();
    settings.set_wall_density(400).unwrap();
    settings.set_force_srgb(true).unwrap();
    assert!(!custom(&settings));
    settings.set_pin_edge_contrast(true).unwrap();
    assert!(custom(&settings));
}
