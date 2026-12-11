use super::backup_content::{at, registration};
use kinshoko_core::Library;
use kinshoko_core::backup::{
    BackupSource, BackupSources, PackageExport, ScopeSelection, compute_scope,
    export_backup_package,
};
use kinshoko_core::library::{
    FactSource, ImportSource, SourceTag, TagNamespace, TagRef, TagTranslations,
};
use kinshoko_core::package::VolumeLimits;
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::tag_catalog::TagCatalog;

#[test]
fn restoring_a_current_backup_does_not_ask_to_confirm_unchanged_tag_names() {
    let temp = tempfile::tempdir().unwrap();
    let library = Library::create(&temp.path().join("source"), "Source").unwrap();
    let groups = ReferenceGroups::open(&temp.path().join("groups")).unwrap();
    let mut catalog = TagCatalog::open(&temp.path().join("app")).unwrap();
    let defaults = TagTranslations::bundled();
    library.use_translations_for_new_tags(defaults.clone());
    catalog.install_name_defaults(defaults).unwrap();
    catalog.synchronize(&library).unwrap();

    let input = temp.path().join("image.png");
    image::RgbaImage::from_pixel(24, 16, image::Rgba([12, 34, 56, 255]))
        .save(&input)
        .unwrap();
    let imported = library.import(ImportSource { paths: vec![input] }).wait();
    let image = imported.items[0].outcome.image_id().unwrap();
    library
        .replace_source_tags(
            &FactSource::model("test"),
            image,
            &[SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "blue_eyes".into(),
                },
                score: Some(0.9),
            }],
        )
        .unwrap();
    let before = catalog.synchronize(&library).unwrap();
    assert!(
        catalog
            .plan_name_migration(&before)
            .unwrap()
            .groups
            .is_empty()
    );

    let registry = [registration(&library)];
    let scope = compute_scope(&registry, &[], &ScopeSelection::All);
    let file = temp.path().join("backup.ksk");
    let exported = export_backup_package(
        &PackageExport {
            scope: &scope,
            sources: &BackupSources {
                libraries: &registry,
                groups: &groups,
            },
            catalog: Some(&before),
            settings: None,
            at: at(1),
            volume: VolumeLimits::default(),
        },
        &file,
        &|| false,
        &mut |_| {},
    )
    .unwrap();
    let source = BackupSource::open(&file).unwrap();
    let restored = source
        .restore_with_catalog(
            &exported.snapshot_id,
            &temp.path().join("restored"),
            &groups,
            at(2),
            &before,
            &[library.info().name.clone()],
        )
        .unwrap();
    assert!(restored.check.passed(), "{:?}", restored.check);
    let copy = Library::open(&restored.libraries[0].library.root).unwrap();
    let after = catalog.synchronize(&copy).unwrap();
    let plan = catalog.plan_name_migration(&after).unwrap();
    assert!(
        plan.groups.is_empty(),
        "unexpected older names: {:?}",
        plan.groups
    );
}
