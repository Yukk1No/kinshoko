use super::*;
use crate::library::LocalizedName;
use crate::tag_catalog::{CatalogMatchBasis, CatalogTag, LibraryTagMapping, TagNameProvenance};

fn name(lang: &str, text: &str) -> LocalizedName {
    LocalizedName {
        lang: lang.into(),
        name: text.into(),
    }
}

fn tag(id: &str) -> CatalogTag {
    CatalogTag {
        id: id.into(),
        namespace: crate::library::TagNamespace::General,
        names: Vec::new(),
        default_names: Vec::new(),
        name_preferences: Vec::new(),
        aliases: Vec::new(),
        external: Vec::new(),
        source_names: Vec::new(),
    }
}

fn legacy(id: &str) -> VocabularyTag {
    VocabularyTag {
        id: id.into(),
        namespace: crate::library::TagNamespace::General,
        names: Vec::new(),
        aliases: Vec::new(),
        external: Vec::new(),
        count: 0,
        source_names: Vec::new(),
    }
}

fn mapping(
    library: &str,
    local: &str,
    catalog: &str,
    source_names: Vec<LocalizedName>,
) -> LibraryTagMapping {
    LibraryTagMapping {
        library_id: library.into(),
        local_tag_id: local.into(),
        catalog_id: catalog.into(),
        legacy: legacy(local),
        name_provenance: TagNameProvenance::Catalog,
        basis: CatalogMatchBasis::External,
        source_names,
    }
}

fn semantic_fixture() -> CatalogInspection {
    let mut shared = tag("shared");
    shared.name_preferences = vec![name("en", "preferred blue")];
    let other = tag("other");
    let unused = tag("unused");
    CatalogInspection {
        revision: 7,
        tags: vec![shared, other, unused],
        mappings: vec![
            mapping(
                "library-a",
                "local-a",
                "shared",
                vec![name("zh-CN", "甲蓝"), name("ja", "青い目")],
            ),
            mapping(
                "library-a",
                "local-b",
                "other",
                vec![name("en", "other source")],
            ),
            mapping(
                "library-b",
                "local-a",
                "shared",
                vec![
                    name("zh-CN", "乙蓝"),
                    name("zh-CN", "甲蓝"),
                    name(crate::library::UND, "blue fallback"),
                ],
            ),
        ],
    }
}

fn scan_fill_visible_names(catalog: &mut CatalogInspection) {
    for tag in &mut catalog.tags {
        let id = tag.id.clone();
        let sources = catalog
            .mappings
            .iter()
            .filter(|mapping| mapping.catalog_id == id)
            .flat_map(|mapping| &mapping.source_names);
        crate::tag_catalog::fill_names(tag, sources);
    }
}

#[test]
fn bucketed_source_names_match_the_scan_field_by_field() {
    let mut reference = semantic_fixture();
    let mut bucketed = semantic_fixture();
    scan_fill_visible_names(&mut reference);
    fill_visible_names(&mut bucketed);

    assert_eq!(bucketed, reference);
    let shared = &bucketed.tags[0];
    assert_eq!(
        shared.source_names,
        vec![
            name("zh-CN", "甲蓝"),
            name("ja", "青い目"),
            name("zh-CN", "乙蓝"),
            name(crate::library::UND, "blue fallback"),
        ]
    );
    assert_eq!(
        shared.names,
        vec![
            name("en", "preferred blue"),
            name("ja", "青い目"),
            name("zh-CN", "甲蓝"),
            name(crate::library::UND, "blue fallback"),
        ]
    );
}

fn benchmark_catalog(size: usize) -> CatalogInspection {
    CatalogInspection {
        revision: 1,
        tags: (0..size).map(|i| tag(&format!("catalog-{i:05}"))).collect(),
        mappings: (0..size)
            .map(|i| {
                let local = format!("local-{i:05}");
                let mut mapping = mapping(
                    "library-a",
                    &local,
                    &format!("catalog-{i:05}"),
                    vec![name("en", &format!("source {i}"))],
                );
                mapping.legacy.source_names = mapping.source_names.clone();
                mapping
            })
            .collect(),
    }
}

fn measure_fill(size: usize, fill: fn(&mut CatalogInspection)) -> f64 {
    let base = benchmark_catalog(size);
    fill(&mut base.clone());
    let mut samples = Vec::with_capacity(9);
    for _ in 0..9 {
        let mut catalog = base.clone();
        let started = std::time::Instant::now();
        fill(&mut catalog);
        let elapsed = started.elapsed();
        std::hint::black_box(&catalog);
        samples.push(elapsed.as_secs_f64() * 1000.0);
    }
    samples.sort_by(f64::total_cmp);
    samples[samples.len() / 2]
}

#[test]
#[ignore = "performance measurement, run explicitly in release"]
fn measure_visible_name_fill_cost() {
    for size in [1_000usize, 10_000usize] {
        let scan = measure_fill(size, scan_fill_visible_names);
        let bucketed = measure_fill(size, fill_visible_names);
        println!("visible_name_fill size={size} scan_ms={scan:.3} bucketed_ms={bucketed:.3}");
    }
}

/// 改写前的 `local_labels`：逐条扫全部映射。
fn scan_local_labels(tag: &TagLabel, catalog: &CatalogInspection, library: &str) -> Vec<TagLabel> {
    catalog
        .mappings
        .iter()
        .filter(|m| m.library_id == library && m.catalog_id == tag.id)
        .map(|m| TagLabel {
            id: m.local_tag_id.clone(),
            ..tag.clone()
        })
        .collect()
}

#[test]
fn indexed_local_labels_match_the_mapping_scan() {
    let mut catalog = semantic_fixture();
    // 同一个库里两个本库标签映射到同一个统一标签，要按映射顺序都列出。
    catalog
        .mappings
        .push(mapping("library-a", "local-c", "shared", Vec::new()));
    for library in ["library-a", "library-b", "library-missing"] {
        let locals = LocalIds::new(&catalog, library);
        for id in ["shared", "other", "unused", "missing"] {
            let label = TagLabel {
                id: id.into(),
                namespace: crate::library::TagNamespace::General,
                name: format!("name of {id}"),
                untranslated: false,
                has_external: true,
            };
            assert_eq!(
                locals.local_labels(&label),
                scan_local_labels(&label, &catalog, library),
                "{library} {id}"
            );
        }
    }
    let locals = LocalIds::new(&catalog, "library-a");
    let shared = TagLabel {
        id: "shared".into(),
        namespace: crate::library::TagNamespace::General,
        name: "blue".into(),
        untranslated: false,
        has_external: false,
    };
    let ids: Vec<_> = locals
        .local_labels(&shared)
        .into_iter()
        .map(|label| label.id)
        .collect();
    assert_eq!(ids, vec!["local-a".to_owned(), "local-c".to_owned()]);
}

fn image(sha: &str, tags: &[&str], deleted: bool) -> ProviderImage {
    let mut image: ProviderImage = serde_json::from_value(serde_json::json!({
        "id": format!("image-{sha}"),
        "sha256": sha,
        "seq": 0,
        "width": 1,
        "height": 1,
        "deleted": deleted,
    }))
    .unwrap();
    image.tags = tags.iter().map(|tag| (*tag).to_owned()).collect();
    image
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
    images: Vec<ProviderImage>,
}

fn sources(libraries: &[Library]) -> Vec<Source<'_>> {
    libraries
        .iter()
        .map(|library| Source {
            library: &library.id,
            vocabulary: &library.vocabulary,
            images: &library.images,
        })
        .collect()
}

fn assert_dense_matches_sets(
    catalog: &CatalogInspection,
    libraries: &[Library],
    hidden: &BTreeSet<String>,
) {
    let sources = sources(libraries);
    for safe in [false, true] {
        assert_eq!(
            dense::aggregate(catalog, &sources, hidden, safe),
            Some(aggregate_by_sets(catalog, &sources, hidden, safe)),
            "safe {safe}"
        );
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
            images: vec![
                image("s1", &["a-blue", "a-blue2", "a-unmapped"], false),
                image("s2", &["a-sky", "a-blue"], false),
                image("s3", &["a-cat"], true),
                image("s4", &["a-cat", "a-sky"], false),
                image("s1", &["a-sky"], false),
                image("s5", &["a-not-in-vocabulary"], false),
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
            images: vec![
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
    assert_dense_matches_sets(&catalog, &libraries, &hidden);

    let sources = sources(&libraries);
    let count = |safe: bool, id: &str| {
        dense::aggregate(&catalog, &sources, &hidden, safe)
            .unwrap()
            .into_iter()
            .find(|tag| tag.id == id)
            .map(|tag| tag.count)
    };
    // s1 在两个库、同库两个本库标签都映射到 c-blue，只算一张；封印的 s4 只在安全模式关闭时算。
    assert_eq!(count(false, "c-blue"), Some(3));
    assert_eq!(count(true, "c-blue"), Some(2));
    // s1 在库 A 重复导入、又在库 B：c-sky 是 s1、s2、s4、s6。
    assert_eq!(count(false, "c-sky"), Some(4));
    assert_eq!(count(true, "c-sky"), Some(3));
    // 只在回收站与被封印的图上：安全模式开启时不列出。
    assert_eq!(count(false, "c-cat"), Some(1));
    assert_eq!(count(true, "c-cat"), None);
    // 只在回收站的图上的标签不列出。
    assert_eq!(count(false, "c-unused"), None);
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

/// 伪随机的多库：原图从一个小池子里取，大量重复；标签映射稀疏，部分本库标签没有映射。
fn generated_libraries(seed: u64) -> (CatalogInspection, Vec<Library>, BTreeSet<String>) {
    let mut random = Lcg(seed);
    let catalog_tags = 12u64;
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
        let images = (0..40)
            .map(|_| {
                let sha = format!("sha{}", random.below(30));
                let picked: Vec<String> = (0..random.below(4))
                    .map(|_| format!("{library}-t{}", random.below(11)))
                    .collect();
                let picked: Vec<&str> = picked.iter().map(String::as_str).collect();
                image(&sha, &picked, random.below(6) == 0)
            })
            .collect();
        libraries.push(Library {
            id: library,
            vocabulary: local_vocabulary(tags),
            images,
        });
    }
    let catalog = CatalogInspection {
        revision: 1,
        tags: (0..catalog_tags).map(|i| tag(&format!("c{i}"))).collect(),
        mappings,
    };
    let hidden = (0..30)
        .filter(|i| i % 4 == 0)
        .map(|i| format!("sha{i}"))
        .collect();
    (catalog, libraries, hidden)
}

#[test]
fn dense_aggregation_matches_the_set_aggregation_on_generated_libraries() {
    for seed in 1..=20u64 {
        let (catalog, libraries, hidden) = generated_libraries(seed);
        assert_dense_matches_sets(&catalog, &libraries, &hidden);
    }
}

#[test]
fn dense_ids_number_each_key_once_in_order() {
    let mut ids = dense::DenseIds::default();
    assert_eq!(ids.intern("b"), Some(0));
    assert_eq!(ids.intern("a"), Some(1));
    assert_eq!(ids.intern("b"), Some(0));
    assert_eq!(ids.get("a"), Some(1));
    assert_eq!(ids.get("c"), None);
    assert_eq!(ids.key(1), "a");
    assert_eq!(ids.count(), 2);
}
