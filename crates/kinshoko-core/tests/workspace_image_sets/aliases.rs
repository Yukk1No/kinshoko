use super::*;

#[test]
fn automatic_aliases_are_common_and_search_counts_distinct_images() {
    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::library::{SafeMode, TagTranslations, WorkTag};
    use kinshoko_core::safe_mode::SafeModeState;
    use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
    let mut f = Fixture::new();
    f.library
        .use_translations_for_new_tags(TagTranslations::bundled());
    for (page, names) in [vec!["鳴潮", "鸣潮"], vec!["WutheringWaves"]]
        .into_iter()
        .enumerate()
    {
        let mut input = subscription_page("789", page as u32);
        input.tags = names.into_iter().map(WorkTag::from).collect();
        f.library
            .import_from_subscription(input, &png(page as u8 + 71))
            .unwrap();
    }
    // A decision on an unrelated page must not split the two automatic pages.
    use kinshoko_core::library::{TagEdit, TagNamespace, TagRef};
    let other = f.collect("900", 0, 83);
    f.library
        .edit_tags(
            &[other],
            &[TagEdit::Reject {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "WutheringWaves".into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
    let extra = f.collect("901", 0, 84);
    f.library
        .edit_tags(
            &[extra],
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "鳴潮".into(),
                    lang: "ja".into(),
                },
            }],
        )
        .unwrap();
    let builtin = BuiltinApproxTable::default();
    for safe in [false, true] {
        let tags = f
            .workspace
            .image_set_tags(
                &f.device,
                &mut f.catalog,
                &SafeModeState::new(SafeMode::new(safe, Default::default())),
                &f.library.info().id,
                "pixiv:789",
                "zh-CN",
            )
            .unwrap();
        assert_eq!(tags.len(), 1, "{tags:?}");
        for word in ["鳴潮", "鸣潮", "WutheringWaves"] {
            let result = f
                .workspace
                .candidates(&f.device, &mut f.catalog, word, "zh-CN", 10, safe, &builtin)
                .unwrap();
            assert_eq!(result.len(), 1, "{result:?}");
            assert_eq!(result[0].count, 3);
            let local = f
                .workspace
                .library_candidates(
                    &f.device,
                    &mut f.catalog,
                    &f.library.info().id,
                    word,
                    "zh-CN",
                    10,
                    safe,
                    &builtin,
                )
                .unwrap();
            assert_eq!(local.len(), 1, "{local:?}");
            assert_eq!(local[0].count, 3);
            let mut q = query(false);
            q.conditions = f
                .workspace
                .resolve(
                    &f.device,
                    &mut f.catalog,
                    &SearchInput {
                        conditions: vec![ConditionInput {
                            any: vec![TermInput::Tag {
                                id: result[0].tag.id.clone(),
                                dismissed: vec![],
                            }],
                            negate: false,
                        }],
                        exact: true,
                    },
                    "zh-CN",
                    safe,
                    &builtin,
                )
                .unwrap();
            assert_eq!(f.browse(&q, safe).len(), 3);
        }
    }
}

#[test]
fn catalog_correction_keeps_automatic_labels_separate() {
    use kinshoko_core::library::{FactSource, SourceTag, TagNamespace, TagRef, WorkTag};
    use kinshoko_core::tag_catalog::CatalogCorrection;
    let mut f = Fixture::new();
    let mut input = subscription_page("300", 0);
    input.tags = vec![WorkTag::from("鳴潮")];
    let image = f.library.import_from_subscription(input, &png(61)).unwrap();
    let local = f.library.image_tags(&image, "zh-CN").unwrap().tags[0]
        .tag
        .id
        .clone();
    f.library
        .replace_source_tags(
            &FactSource::model("test"),
            &image,
            &[SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::Work,
                    name: "wuthering_waves".into(),
                },
                score: None,
            }],
        )
        .unwrap();
    assert_eq!(
        f.catalog
            .image_tags(&f.library, &image, "zh-CN")
            .unwrap()
            .image
            .tags
            .len(),
        1
    );
    f.catalog
        .correct(&f.library, &local, CatalogCorrection::Separate)
        .unwrap();
    assert_eq!(
        f.catalog
            .image_tags(&f.library, &image, "zh-CN")
            .unwrap()
            .image
            .tags
            .len(),
        2
    );
}

#[test]
fn provider_aliases_unite_but_saved_group_ids_remain_addressable() {
    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::library::{
        FactSource, SourceTag, TagNamespace, TagRef, TagTranslations, WorkTag,
    };
    use kinshoko_core::tag_catalog::CatalogGroupEdit;
    let mut f = Fixture::new();
    let mut input = subscription_page("303", 0);
    input.tags = vec![WorkTag::from("鳴潮")];
    f.library.import_from_subscription(input, &png(43)).unwrap();
    let builtin = BuiltinApproxTable::default();
    let old = f
        .workspace
        .candidates(
            &f.device,
            &mut f.catalog,
            "鳴潮",
            "zh-CN",
            10,
            false,
            &builtin,
        )
        .unwrap()[0]
        .tag
        .id
        .clone();
    let group = f.catalog.create_group("我的作品", None).unwrap();
    f.workspace
        .edit_group(
            &f.device,
            &mut f.catalog,
            &CatalogGroupEdit::AddMembers {
                group_id: group.clone(),
                tag_ids: vec![old.clone()],
            },
            false,
        )
        .unwrap();
    let mut second = subscription_page("304", 0);
    second.tags = vec![WorkTag::from("鸣潮")];
    f.library
        .import_from_subscription(second, &png(45))
        .unwrap();
    let b = f.device.create(&f.dir.path().join("other"), "B").unwrap();
    b.use_translations_for_new_tags(TagTranslations::bundled());
    let id = b
        .import_from_subscription(subscription_page("302", 0), &png(44))
        .unwrap();
    b.replace_source_tags(
        &FactSource::model("test"),
        &id,
        &[SourceTag {
            tag: TagRef::External {
                namespace: TagNamespace::Work,
                name: "wuthering_waves".into(),
            },
            score: None,
        }],
    )
    .unwrap();
    for safe in [false, true] {
        let result = f
            .workspace
            .candidates(
                &f.device,
                &mut f.catalog,
                "鳴潮",
                "zh-CN",
                10,
                safe,
                &builtin,
            )
            .unwrap();
        assert_eq!(result.len(), 1, "{result:?}");
        assert_eq!(result[0].count, 3);
        for spelling in ["鸣潮", "鳴潮"] {
            let local = f
                .workspace
                .library_candidates(
                    &f.device,
                    &mut f.catalog,
                    &f.library.info().id,
                    spelling,
                    "zh-CN",
                    10,
                    safe,
                    &builtin,
                )
                .unwrap();
            assert_eq!(local.len(), 1, "{local:?}");
            assert_eq!(local[0].count, 2);
        }
        let groups = f
            .workspace
            .tag_groups(
                &f.device,
                &mut f.catalog,
                &f.library.info().id,
                "zh-CN",
                safe,
            )
            .unwrap();
        assert_eq!(groups.iter().find(|g| g.id == group).unwrap().tags.len(), 1);
    }
}

#[test]
fn common_original_survives_a_rejected_work_in_either_page_order() {
    use kinshoko_core::library::{
        FactSource, SafeMode, SourceTag, TagEdit, TagNamespace, TagRef, WorkTag,
    };
    use kinshoko_core::safe_mode::SafeModeState;
    for rejected in [0, 1] {
        let mut f = Fixture::new();
        let work = TagRef::External {
            namespace: TagNamespace::Work,
            name: "wuthering_waves".into(),
        };
        for page in 0..2 {
            let mut input = subscription_page("916", page);
            input.tags = vec![WorkTag::from("鳴潮")];
            let id = f
                .library
                .import_from_subscription(input, &png(120 + page as u8))
                .unwrap();
            f.library
                .replace_source_tags(
                    &FactSource::model("test"),
                    &id,
                    &[SourceTag {
                        tag: work.clone(),
                        score: None,
                    }],
                )
                .unwrap();
            if page == rejected {
                f.library
                    .edit_tags(&[id], &[TagEdit::Reject { tag: work.clone() }])
                    .unwrap();
            }
        }
        let tags = f
            .workspace
            .image_set_tags(
                &f.device,
                &mut f.catalog,
                &SafeModeState::new(SafeMode::new(false, Default::default())),
                &f.library.info().id,
                "pixiv:916",
                "zh-CN",
            )
            .unwrap();
        assert_eq!(tags.len(), 1);
        assert_eq!(tags[0].namespace, TagNamespace::General);
        assert_eq!(tags[0].name, "鳴潮");
    }
}
