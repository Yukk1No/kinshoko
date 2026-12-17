use super::*;

#[test]
fn a_large_legacy_batch_resolves_by_identity_and_keeps_existing_global_preference_explicit() {
    let dir = tempfile::tempdir().unwrap();
    let (a, image_a, _) = old_library(dir.path(), "a", "分发");
    let extra = (0..1200)
        .map(|index| kinshoko_core::library::TagEdit::Add {
            tag: TagRef::Named {
                namespace: TagNamespace::General,
                name: format!("普通旧名 {index}"),
                lang: "zh-CN".into(),
            },
        })
        .collect::<Vec<_>>();
    a.edit_tags(std::slice::from_ref(&image_a), &extra).unwrap();
    let before = a.image_tags(&image_a, "zh-CN").unwrap();
    let (b, _, _) = old_library(dir.path(), "b", "另一个旧名");
    let mut catalog = TagCatalog::open(&dir.path().join("app")).unwrap();
    let first = catalog.synchronize(&a).unwrap();
    let id = first
        .tags
        .iter()
        .find(|tag| !tag.external.is_empty())
        .unwrap()
        .id
        .clone();
    catalog.synchronize(&b).unwrap();
    catalog
        .set_name_preference(
            &id,
            &LocalizedName {
                lang: "zh-CN".into(),
                name: "全局指定".into(),
            },
        )
        .unwrap();
    let plan = catalog
        .plan_name_migration(&catalog.inspect().unwrap())
        .unwrap();
    assert_eq!(plan.groups.len(), 1201);
    let decisions = plan
        .groups
        .iter()
        .map(|group| LegacyNameDecision {
            catalog_id: group.catalog_id.clone(),
            lang: group.lang.clone(),
            resolution: if group.catalog_id == id {
                LegacyNameResolution::KeepPreference
            } else {
                LegacyNameResolution::FollowDefault
            },
        })
        .collect::<Vec<_>>();
    let preview = catalog.preview_name_migration(&plan, &decisions).unwrap();
    assert_eq!(preview.outcomes.len(), 1201);
    assert_eq!(
        preview
            .outcomes
            .iter()
            .find(|outcome| outcome.catalog_id == id)
            .unwrap()
            .display_name,
        "全局指定"
    );
    let snapshot = catalog.confirm_name_migration(&plan, &decisions).unwrap();
    assert!(
        catalog
            .plan_name_migration(&snapshot)
            .unwrap()
            .groups
            .is_empty()
    );
    assert_eq!(
        snapshot
            .tags
            .iter()
            .map(|tag| tag.name_preferences.len())
            .sum::<usize>(),
        1
    );
    assert_eq!(a.image_tags(&image_a, "zh-CN").unwrap(), before);
}
