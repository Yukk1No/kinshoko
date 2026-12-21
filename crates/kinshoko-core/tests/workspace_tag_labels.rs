//! 工作区候选标签在原图删除或失去可用来源后的名称保留。
use super::*;

#[test]
fn same_artist_name_in_two_libraries_selects_each_visible_image_set() {
    use kinshoko_core::library::SubscriptionPage;
    use std::collections::BTreeSet;
    use std::io::Cursor;

    let collect = |library: &Library, seed: u8, explicit| {
        let mut png = Cursor::new(Vec::new());
        RgbaImage::from_pixel(4, 3, Rgba([seed, 34, 56, 255]))
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        library
            .import_from_subscription(
                SubscriptionPage {
                    source: "pixiv".into(),
                    work_id: seed.to_string(),
                    page: 0,
                    original_name: format!("{seed}_p0.png"),
                    page_url: format!("https://www.pixiv.net/artworks/{seed}"),
                    author: Some("天三月".into()),
                    tags: vec![],
                    explicit,
                    collected_at: 1,
                },
                png.get_ref(),
            )
            .unwrap()
    };
    for second in [[4, 5, 6], [3, 4, 5], [3, 1, 2]] {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let a = device.create(&dir.path().join("a"), "收藏").unwrap();
        let b = device.create(&dir.path().join("b"), "速写").unwrap();
        b.set_safe_mode(false);
        let first_ids = [1, 2, 3].map(|seed| collect(&a, seed, false));
        let second_ids = second.map(|seed| collect(&b, seed, seed == second[0]));
        b.set_safe_mode(true);
        let mut workspace = Workspace::open(&app).unwrap();
        let mut catalog = TagCatalog::open(&app).unwrap();
        let builtin = BuiltinApproxTable::default();
        for safe in [false, true] {
            let hits = workspace
                .candidates(&device, &mut catalog, "天三月", "zh-CN", 8, safe, &builtin)
                .unwrap();
            assert_eq!(hits.len(), 2);
            assert_ne!(hits[0].tag.id, hits[1].tag.id);
            for (name, ids, seeds) in [
                ("收藏", &first_ids, [1, 2, 3]),
                ("速写", &second_ids, second),
            ] {
                let hit = hits.iter().find(|hit| hit.library_names == [name]).unwrap();
                assert_eq!(hit.tag.namespace, TagNamespace::Artist);
                assert_eq!(hit.tag.name, "天三月");
                assert_eq!(hit.source_names, ["天三月"]);
                let expected: BTreeSet<_> = ids
                    .iter()
                    .zip(seeds)
                    .filter(|(_, seed)| !safe || *seed != second[0])
                    .map(|(id, _)| id.as_str())
                    .collect();
                let input = SearchInput {
                    conditions: vec![ConditionInput {
                        any: vec![TermInput::Tag {
                            id: hit.tag.id.clone(),
                            dismissed: vec![],
                        }],
                        negate: false,
                    }],
                    exact: false,
                };
                let conditions = workspace
                    .resolve(&device, &mut catalog, &input, "zh-CN", safe, &builtin)
                    .unwrap();
                let page = workspace
                    .browse(
                        &device,
                        &mut catalog,
                        &WorkspaceQuery {
                            conditions,
                            limit: 8,
                            ..query()
                        },
                        safe,
                    )
                    .unwrap();
                assert_eq!(hit.count as usize, expected.len());
                assert_eq!(page.total as usize, expected.len());
                let actual: BTreeSet<_> = page
                    .cards
                    .iter()
                    .map(|card| card.image_id.as_str())
                    .collect();
                assert_eq!(actual, expected);
                let matched: Vec<_> = seeds
                    .into_iter()
                    .filter(|seed| !safe || *seed != second[0])
                    .collect();
                println!(
                    "safe={safe} 作者：{} 图库 {name} {} {matched:?}",
                    hit.tag.name, hit.count
                );
            }
        }
    }
}

#[test]
fn selected_tag_keeps_its_name_when_its_only_image_is_trashed() {
    use kinshoko_core::search::Term;

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let image = files(dir.path(), &[&library], 18);
    tag(&library, &image[0], &["blue_eyes"]);
    files(dir.path(), &[&library], 19);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let builtin = BuiltinApproxTable::default();
    let candidates = workspace
        .candidates(&device, &mut catalog, "blue eyes", "en", 10, true, &builtin)
        .unwrap();
    let candidate = &candidates[0];
    assert_eq!(candidate.count, 1);
    let input = SearchInput {
        conditions: vec![ConditionInput {
            any: vec![TermInput::Tag {
                id: candidate.tag.id.clone(),
                dismissed: vec![],
            }],
            negate: false,
        }],
        exact: true,
    };
    let mut observe = |state| {
        let conditions = workspace
            .resolve(&device, &mut catalog, &input, "en", true, &builtin)
            .unwrap();
        let resolved = match conditions.conditions[0].any.as_slice() {
            [Term::Tag { tag, .. }] => Some(tag.clone()),
            [] => None,
            other => panic!("unexpected resolved terms: {other:?}"),
        };
        let page = workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    conditions,
                    ..query()
                },
                true,
            )
            .unwrap();
        let candidates = workspace
            .candidates(&device, &mut catalog, "blue eyes", "en", 10, true, &builtin)
            .unwrap();
        assert_eq!(candidates.len(), page.total as usize);
        println!(
            "{state}: resolved tag = {:?}, results = {}",
            resolved.as_ref().map(|tag| tag.name.as_str()),
            page.total
        );
        (resolved, page.total)
    };

    assert_eq!(observe("active"), (Some(candidate.tag.clone()), 1));
    library.edit(&image, &[ImageEdit::Delete]).unwrap();
    assert_eq!(observe("trashed"), (Some(candidate.tag.clone()), 0));
    library.edit(&image, &[ImageEdit::Restore]).unwrap();
    assert_eq!(observe("restored"), (Some(candidate.tag.clone()), 1));
}

#[test]
fn a_large_any_tag_search_still_browses_after_most_tags_lose_their_only_live_image() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let active = files(dir.path(), &[&library], 18);
    let trashed = files(dir.path(), &[&library], 19);
    let names: Vec<String> = (0..1_100).map(|i| format!("bulk-tag-{i}")).collect();
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    tag(&library, &active[0], &names[..1]);
    tag(&library, &trashed[0], &names);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let builtin = BuiltinApproxTable::default();
    let candidates = workspace
        .candidates(
            &device,
            &mut catalog,
            "bulk-tag-",
            "en",
            names.len(),
            true,
            &builtin,
        )
        .unwrap();
    assert_eq!(candidates.len(), names.len());
    let input = SearchInput {
        conditions: vec![ConditionInput {
            any: candidates
                .into_iter()
                .map(|candidate| TermInput::Tag {
                    id: candidate.tag.id,
                    dismissed: vec![],
                })
                .collect(),
            negate: false,
        }],
        exact: true,
    };
    library.edit(&trashed, &[ImageEdit::Delete]).unwrap();
    let conditions = workspace
        .resolve(&device, &mut catalog, &input, "en", true, &builtin)
        .unwrap();
    assert_eq!(conditions.conditions[0].any.len(), names.len());
    let page = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                conditions,
                ..query()
            },
            true,
        )
        .unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.cards[0].image_id, active[0]);
}
