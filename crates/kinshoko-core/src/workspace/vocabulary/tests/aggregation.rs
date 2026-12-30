//! 词表聚合：列出每张图（#147 S24 以前的做法）与按 `tag_usage` 直方图计数、只列出重复原图的结果相同。
use super::super::candidates::{describe_homonyms, homonyms};
use super::*;
use crate::library::provider::{ProviderTags, TagFacts};
use crate::library::{ContentRating, SafeModeScope};
use std::sync::atomic::{AtomicUsize, Ordering};

/// 一行图片和它的有效标签。
struct Row {
    image: ProviderImage,
    tags: Vec<String>,
}

fn image(sha: &str, tags: &[&str], deleted: bool) -> Row {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let image: ProviderImage = serde_json::from_value(serde_json::json!({
        "id": format!("image-{}", NEXT.fetch_add(1, Ordering::Relaxed)),
        "sha256": sha,
        "seq": 0,
        "width": 1,
        "height": 1,
        "deleted": deleted,
    }))
    .unwrap();
    // effective_tag_mat 的主键让一张图的每个标签只出现一次。
    let mut tags: Vec<String> = tags.iter().map(|tag| (*tag).to_owned()).collect();
    tags.sort();
    tags.dedup();
    Row { image, tags }
}

fn local_vocabulary(tags: Vec<VocabularyTag>) -> Vocabulary {
    Vocabulary {
        revision: 0,
        tags,
        personal_approx: Vec::new(),
        safe_mode: false,
        safe_mode_scope: Default::default(),
    }
}

fn named(
    id: &str,
    names: Vec<LocalizedName>,
    aliases: &[&str],
    external: &[&str],
) -> VocabularyTag {
    VocabularyTag {
        names,
        aliases: aliases
            .iter()
            .map(|alias| TagAlias {
                name: (*alias).into(),
                lang: None,
            })
            .collect(),
        external: external.iter().map(|e| (*e).to_owned()).collect(),
        ..legacy(id)
    }
}

struct Library {
    id: String,
    vocabulary: Vocabulary,
    rows: Vec<Row>,
}

/// 一个资料库在快照里的样子：清单与标签事实。
struct Held {
    images: Vec<ProviderImage>,
    facts: TagFacts,
}

fn tags_of(row: &Row) -> ProviderTags {
    row.tags.iter().cloned().collect()
}

/// 每张图都列出标签。
fn listed(libraries: &[Library]) -> Vec<Held> {
    libraries
        .iter()
        .map(|library| Held {
            images: library.rows.iter().map(|r| r.image.clone()).collect(),
            facts: TagFacts::listing(library.rows.iter().map(|r| (&r.image, tags_of(r)))),
        })
        .collect()
}

/// 按直方图计数，只列出原图在多处的图，合并的本库标签整组计数：快照补全后的样子。
/// `groups_first` 先数整组再列出，走 `list_counted` 从组里扣除的那条路。
fn counted(catalog: &CatalogInspection, libraries: &[Library], groups_first: bool) -> Vec<Held> {
    let mut copies = BTreeMap::<&str, usize>::new();
    for row in libraries.iter().flat_map(|l| &l.rows) {
        *copies.entry(row.image.sha256.as_str()).or_default() += 1;
    }
    libraries
        .iter()
        .map(|library| {
            let rows = || library.rows.iter();
            let usage = TagFacts::usage_of(rows().map(|r| (&r.image, r.tags.as_slice())));
            let mut facts = TagFacts::counting(&usage);
            let lookup = |id: &str| rows().map(|r| &r.image).find(|i| i.id == id);
            let list = |facts: &mut TagFacts| {
                for row in rows().filter(|r| copies[r.image.sha256.as_str()] > 1) {
                    facts.list_counted(&row.image, tags_of(row));
                }
            };
            if !groups_first {
                list(&mut facts);
            }
            for group in merged_tags(catalog, &library.id, &library.vocabulary) {
                let key = [String::new()];
                let carrying = rows().filter(|r| r.tags.iter().any(|t| group.contains(t)));
                let all = TagFacts::usage_of(carrying.map(|r| (&r.image, key.as_slice())));
                let all = all.get("").copied().unwrap_or_default();
                facts.add_group(group, all, lookup);
            }
            if groups_first {
                list(&mut facts);
            }
            Held {
                images: library.rows.iter().map(|r| r.image.clone()).collect(),
                facts,
            }
        })
        .collect()
}

fn sources<'a>(libraries: &'a [Library], held: &'a [Held]) -> Vec<Source<'a>> {
    libraries
        .iter()
        .zip(held)
        .map(|(library, held)| Source {
            library: &library.id,
            vocabulary: &library.vocabulary,
            images: &held.images,
            tags: &held.facts,
        })
        .collect()
}

/// 安全模式范围：成人分级的图被封印。夹具里只有 `hidden` 的原图有这一档。
const SCOPE: SafeModeScope = SafeModeScope::Sensitive;

/// 列出每张图时，逐个集合与密集编号相同；按直方图计数时，各项结果也与列出每张图相同。
fn assert_counts_match(
    catalog: &CatalogInspection,
    libraries: &[Library],
    hidden: &BTreeSet<String>,
) {
    let reference = listed(libraries);
    let old = sources(libraries, &reference);
    let seals = |sha: &str| hidden.contains(sha);
    for groups_first in [false, true] {
        let held = counted(catalog, libraries, groups_first);
        let new = sources(libraries, &held);
        for safe in [false, true] {
            let lens = Lens::new(safe, SCOPE, &seals);
            let expected = aggregate_by_sets(catalog, &old, &lens);
            let context = format!("safe {safe}, groups first {groups_first}");
            assert_eq!(
                dense::aggregate(catalog, &old, &lens).as_ref(),
                Some(&expected),
                "{context}"
            );
            assert_eq!(
                dense::aggregate(catalog, &new, &lens).as_ref(),
                Some(&expected),
                "{context}"
            );
            assert_eq!(
                aggregate_by_sets(catalog, &new, &lens),
                expected,
                "{context}"
            );
            for (before, after) in old.iter().zip(&new) {
                assert_eq!(presence(before, &lens), presence(after, &lens), "{context}");
                assert_eq!(
                    local_counts(before, &lens),
                    local_counts(after, &lens),
                    "{context}"
                );
            }
        }
    }
}

/// 多个资料库：同一张原图在两个库、同库重复导入、回收站、封印、两个本库标签映射到同一个统一标签、
/// 词表里重复的本库标签、没有映射或不在词表里的标签。
fn aggregation_fixture() -> (CatalogInspection, Vec<Library>, BTreeSet<String>) {
    let mut blue = tag("c-blue");
    blue.names = vec![name("en", "blue")];
    let mut pending = mapping("library-a", "a-cat", "c-cat", Vec::new());
    pending.name_provenance = TagNameProvenance::Pending;
    let catalog = CatalogInspection {
        revision: 3,
        tags: vec![blue, tag("c-sky"), tag("c-cat"), tag("c-unused")],
        mappings: vec![
            mapping("library-a", "a-blue", "c-blue", vec![name("zh-CN", "蓝")]),
            mapping("library-a", "a-blue2", "c-blue", Vec::new()),
            mapping("library-a", "a-sky", "c-sky", Vec::new()),
            pending,
            mapping("library-b", "b-blue", "c-blue", Vec::new()),
            mapping("library-b", "b-sky", "c-sky", vec![name("en", "sky")]),
            mapping("library-b", "b-only", "c-unused", Vec::new()),
        ],
    };
    let libraries = vec![
        Library {
            id: "library-a".into(),
            vocabulary: local_vocabulary(vec![
                named("a-blue", vec![name("en", "blue a")], &["azure"], &["blue"]),
                named(
                    "a-blue2",
                    vec![name("ja", "青")],
                    &["azure", "cyan"],
                    &["aqua"],
                ),
                named("a-sky", Vec::new(), &[], &["sky"]),
                named(
                    "a-blue",
                    vec![name("en", "duplicate")],
                    &["never"],
                    &["never"],
                ),
                named("a-cat", vec![name("en", "cat")], &[], &[]),
                named("a-unmapped", vec![name("en", "loose")], &[], &[]),
            ]),
            rows: vec![
                image("s1", &["a-blue", "a-blue2", "a-unmapped"], false),
                image("s2", &["a-sky", "a-blue"], false),
                image("s3", &["a-cat"], true),
                image("s4", &["a-cat", "a-sky"], false),
                image("s1", &["a-sky"], false),
                image("s5", &["a-not-in-vocabulary"], false),
                image("s8", &["a-blue", "a-blue2"], false),
            ],
        },
        Library {
            id: "library-b".into(),
            vocabulary: local_vocabulary(vec![
                named(
                    "b-sky",
                    vec![name("en", "sky b")],
                    &["heaven"],
                    &["sky", "sky_b"],
                ),
                named("b-blue", vec![name("en", "blue b")], &["azure"], &["blue"]),
                named("b-only", Vec::new(), &[], &[]),
            ]),
            rows: vec![
                image("s1", &["b-blue", "b-sky"], false),
                image("s6", &["b-sky"], false),
                image("s4", &["b-blue"], false),
                image("s7", &["b-only"], true),
            ],
        },
    ];
    (catalog, libraries, BTreeSet::from(["s4".to_owned()]))
}

#[test]
fn dense_aggregation_matches_the_set_aggregation() {
    let (catalog, libraries, hidden) = aggregation_fixture();
    assert_counts_match(&catalog, &libraries, &hidden);

    let reference = listed(&libraries);
    let sources = sources(&libraries, &reference);
    let seals = |sha: &str| hidden.contains(sha);
    let count = |safe: bool, id: &str| {
        dense::aggregate(&catalog, &sources, &Lens::new(safe, SCOPE, &seals))
            .unwrap()
            .into_iter()
            .find(|tag| tag.id == id)
            .map(|tag| tag.count)
    };
    // s1 在两个库、同库两个本库标签都映射到 c-blue，只算一张；s8 只在一处、带着两个也只算一张；
    // 封印的 s4 只在安全模式关闭时算。
    assert_eq!(count(false, "c-blue"), Some(4));
    assert_eq!(count(true, "c-blue"), Some(3));
    // s1 在库 A 重复导入、又在库 B：c-sky 是 s1、s2、s4、s6。
    assert_eq!(count(false, "c-sky"), Some(4));
    assert_eq!(count(true, "c-sky"), Some(3));
    // 只在回收站与被封印的图上：安全模式开启时不列出。
    assert_eq!(count(false, "c-cat"), Some(1));
    assert_eq!(count(true, "c-cat"), None);
    // 只在回收站的图上的标签不列出。
    assert_eq!(count(false, "c-unused"), None);
}

#[test]
fn homonyms_use_only_live_visible_mappings_without_changing_counts() {
    let (mut catalog, mut libraries, hidden) = aggregation_fixture();
    for tag in &mut catalog.tags[..2] {
        tag.names = vec![name("en", "same")];
    }
    // s4 is sealed. b-only is trashed. Neither may supply a name in safe mode.
    catalog.mappings.push(mapping(
        "library-b",
        "secret",
        "c-blue",
        vec![name("en", "hidden")],
    ));
    catalog.mappings[6] = mapping("library-b", "b-only", "c-blue", vec![name("en", "trash")]);
    libraries[1].vocabulary.tags.push(legacy("secret"));
    libraries[1].rows[2].tags.push("secret".into());
    // Only s4 contributes to blue in B. Sky still has matches in both libraries.
    libraries[1].rows[0].tags.retain(|id| id != "b-blue");
    let held = counted(&catalog, &libraries, false);
    let sources = sources(&libraries, &held);
    let seals = |sha: &str| hidden.contains(sha);
    for safe in [true, false] {
        let lens = Lens::new(safe, SCOPE, &seals);
        let vocabulary = local_vocabulary(aggregate_by_sets(&catalog, &sources, &lens));
        let search = Search::new(&vocabulary, &BuiltinApproxTable::from_pairs(0, []));
        let mut hits = search.candidates("same", "en", 8);
        assert_eq!(hits.len(), 2);
        assert!(homonyms(&hits[..1]).is_empty());
        let wanted = homonyms(&hits);
        describe_homonyms(
            &mut hits,
            &wanted,
            &catalog,
            &candidates::visible_sources(&catalog, &mapping_slots(&catalog), &sources, &lens),
            &sources.iter().map(|s| (s.library, s.library)).collect(),
        );
        let blue = hits.iter().find(|c| c.tag.id == "c-blue").unwrap();
        let sky = hits.iter().find(|c| c.tag.id == "c-sky").unwrap();
        assert_eq!(blue.count, if safe { 3 } else { 4 });
        assert_eq!(blue.count, sky.count);
        assert_eq!(sky.library_names, ["library-a", "library-b"]);
        assert_eq!(sky.source_names, ["sky"]);
        if safe {
            assert_eq!(blue.library_names, ["library-a"]);
            assert_eq!(blue.source_names, ["蓝"]);
        } else {
            assert_eq!(blue.library_names, ["library-a", "library-b"]);
            assert!(blue.source_names.iter().any(|name| name == "hidden"));
        }
        assert!(!blue.source_names.iter().any(|name| name == "trash"));
    }
}

/// 线性同余的伪随机数，测试可重现。
struct Lcg(u64);

impl Lcg {
    fn below(&mut self, bound: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % bound
    }
}

/// 伪随机的多库：原图从一个小池子里取，大量重复；标签映射稀疏，部分本库标签没有映射，
/// 同库几个本库标签常映射到同一个统一标签。被封印的原图只有一处带成人分级，其余各处可以没有分级：
/// 只在一处的原图按自己的分级封印，在多处的按任何一处封印。
fn generated_libraries(seed: u64) -> (CatalogInspection, Vec<Library>, BTreeSet<String>) {
    let mut random = Lcg(seed);
    let catalog_tags = 12u64;
    let pool = 30 + random.below(40);
    let hidden: BTreeSet<String> = (0..pool)
        .filter(|i| i % 4 == 0)
        .map(|i| format!("sha{i}"))
        .collect();
    let mut sealed = BTreeSet::new();
    let mut mappings = Vec::new();
    let mut libraries = Vec::new();
    for l in 0..3 {
        let library = format!("library-{l}");
        let mut tags = Vec::new();
        for t in 0..10 {
            let local = format!("{library}-t{t}");
            if random.below(5) > 0 {
                let target = format!("c{}", random.below(catalog_tags));
                mappings.push(mapping(&library, &local, &target, Vec::new()));
            }
            let alias = format!("alias{}", random.below(4));
            let external = format!("ext{}", random.below(4));
            tags.push(named(
                &local,
                vec![name("en", &format!("name{}", random.below(6)))],
                &[alias.as_str()],
                &[external.as_str()],
            ));
        }
        let rows = (0..40)
            .map(|_| {
                let sha = format!("sha{}", random.below(pool));
                let picked: Vec<String> = (0..random.below(4))
                    .map(|_| format!("{library}-t{}", random.below(11)))
                    .collect();
                let picked: Vec<&str> = picked.iter().map(String::as_str).collect();
                let mut row = image(&sha, &picked, random.below(6) == 0);
                row.image.rating = if hidden.contains(&sha) && sealed.insert(sha.clone()) {
                    Some(ContentRating::Explicit)
                } else if hidden.contains(&sha) || random.below(2) == 0 {
                    None
                } else {
                    Some(ContentRating::General)
                };
                row
            })
            .collect();
        libraries.push(Library {
            id: library,
            vocabulary: local_vocabulary(tags),
            rows,
        });
    }
    let catalog = CatalogInspection {
        revision: 1,
        tags: (0..catalog_tags).map(|i| tag(&format!("c{i}"))).collect(),
        mappings,
    };
    (catalog, libraries, hidden)
}

#[test]
fn dense_aggregation_matches_the_set_aggregation_on_generated_libraries() {
    for seed in 1..=40u64 {
        let (catalog, libraries, hidden) = generated_libraries(seed);
        assert_counts_match(&catalog, &libraries, &hidden);
    }
}
