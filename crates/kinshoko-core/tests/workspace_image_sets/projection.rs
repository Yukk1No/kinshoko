use super::*;

#[test]
fn ordinary_copies_inherit_the_wall_set_but_keep_local_tags() {
    use kinshoko_core::library::{SafeMode, TagEdit, TagNamespace, TagRef};
    use kinshoko_core::safe_mode::SafeModeState;
    let mut f = Fixture::new();
    let b = f.device.create(&f.dir.path().join("other"), "B").unwrap();
    for page in 0..2 {
        let seed = 91 + page;
        let id = plain(&f.library, f.dir.path(), seed);
        f.library
            .edit_tags(
                &[id],
                &[TagEdit::Add {
                    tag: TagRef::Named {
                        namespace: TagNamespace::General,
                        name: "shared".into(),
                        lang: "en".into(),
                    },
                }],
            )
            .unwrap();
        b.import_from_subscription(subscription_page("902", u32::from(page)), &png(seed))
            .unwrap();
    }
    let tags = f
        .workspace
        .image_set_tags(
            &f.device,
            &mut f.catalog,
            &SafeModeState::new(SafeMode::new(false, Default::default())),
            &f.library.info().id,
            "pixiv:902",
            "en",
        )
        .unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].name, "shared");
}

fn recognize_work(f: &Fixture, id: &str) {
    use kinshoko_core::library::{FactSource, SourceTag, TagNamespace, TagRef};
    f.library
        .replace_source_tags(
            &FactSource::model("test"),
            id,
            &[SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::Work,
                    name: "wuthering_waves".into(),
                },
                score: None,
            }],
        )
        .unwrap();
}

fn original(f: &Fixture, name: &str, page: u8) -> String {
    let mut input = subscription_page("905", u32::from(page));
    input.tags = vec![kinshoko_core::library::WorkTag::from(name)];
    f.library
        .import_from_subscription(input, &png(95 + page))
        .unwrap()
}

#[test]
fn display_rename_is_not_automatic_evidence() {
    use kinshoko_core::library::{TagEdit, TagNamespace, TagRef};
    let f = Fixture::new();
    let other = f.collect("906", 0, 94);
    f.library
        .edit_tags(
            std::slice::from_ref(&other),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "draft".into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
    let tag = f.library.image_tags(&other, "en").unwrap().tags[0]
        .tag
        .id
        .clone();
    let id = original(&f, "draft", 0);
    f.library.rename_tag(&tag, "en", "鳴潮").unwrap();
    recognize_work(&f, &id);
    assert_eq!(f.library.image_tags(&id, "en").unwrap().tags.len(), 2);
}

#[test]
fn visible_originals_stay_together_when_model_is_sealed() {
    use kinshoko_core::approx::BuiltinApproxTable;
    let mut f = Fixture::new();
    original(&f, "鳴潮", 0);
    original(&f, "鸣潮", 1);
    let id = f.collect("906", 0, 94);
    recognize_work(&f, &id);
    f.library
        .edit(
            &[id],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    for name in ["鸣潮", "鳴潮"] {
        let c = f
            .workspace
            .candidates(
                &f.device,
                &mut f.catalog,
                name,
                "zh-CN",
                10,
                true,
                &BuiltinApproxTable::default(),
            )
            .unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].count, 2);
    }
}

#[test]
fn personal_similar_survives_a_new_owner() {
    use kinshoko_core::approx::{ApproxRelation, BuiltinApproxTable, PersonalApprox};
    use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
    use kinshoko_core::tag_catalog::CatalogApproxEdit;
    let mut f = Fixture::new();
    let id = original(&f, "鳴潮", 0);
    original(&f, "other", 1);
    let table = BuiltinApproxTable::default();
    let [a, b] = ["鳴潮", "other"].map(|name| {
        f.workspace
            .candidates(&f.device, &mut f.catalog, name, "zh-CN", 10, false, &table)
            .unwrap()[0]
            .tag
            .id
            .clone()
    });
    f.workspace
        .edit_approx(
            &f.device,
            &mut f.catalog,
            &CatalogApproxEdit::Set {
                rules: vec![PersonalApprox {
                    a,
                    b,
                    relation: ApproxRelation::Similar,
                }],
            },
            false,
        )
        .unwrap();
    for recognized in [false, true] {
        if recognized {
            recognize_work(&f, &id);
        }
        let mut q = query(false);
        q.conditions = f
            .workspace
            .resolve(
                &f.device,
                &mut f.catalog,
                &SearchInput {
                    conditions: vec![ConditionInput {
                        any: vec![TermInput::Text {
                            text: "other".into(),
                            dismissed: vec![],
                        }],
                        negate: false,
                    }],
                    exact: false,
                },
                "zh-CN",
                false,
                &table,
            )
            .unwrap();
        assert_eq!(f.browse(&q, false).len(), 2);
    }
}
