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
        let locals = LocalLabels::new(&catalog, &catalog);
        for id in ["shared", "other", "unused", "missing"] {
            let label = TagLabel {
                id: id.into(),
                namespace: crate::library::TagNamespace::General,
                name: format!("name of {id}"),
                untranslated: false,
                has_external: true,
            };
            assert_eq!(
                locals.local_labels(&catalog, library, &label),
                scan_local_labels(&label, &catalog, library),
                "{library} {id}"
            );
        }
    }
    let locals = LocalLabels::new(&catalog, &catalog);
    let shared = TagLabel {
        id: "shared".into(),
        namespace: crate::library::TagNamespace::General,
        name: "blue".into(),
        untranslated: false,
        has_external: false,
    };
    let ids: Vec<_> = locals
        .local_labels(&catalog, "library-a", &shared)
        .into_iter()
        .map(|label| label.id)
        .collect();
    assert_eq!(ids, vec!["local-a".to_owned(), "local-c".to_owned()]);
}

mod aggregation;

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

#[test]
fn local_ids_keep_saved_ids_alongside_projected_aliases_in_each_library() {
    let raw = semantic_fixture();
    let mut projected = raw.clone();
    projected.mappings[1].catalog_id = "shared".into();
    let index = LocalLabels::new(&raw, &projected);
    let ids = |library, id: &str| {
        index
            .local_labels(
                &raw,
                library,
                &TagLabel {
                    id: id.into(),
                    namespace: crate::library::TagNamespace::General,
                    name: id.into(),
                    untranslated: false,
                    has_external: false,
                },
            )
            .into_iter()
            .map(|tag| tag.id)
            .collect::<Vec<_>>()
    };
    assert_eq!(ids("library-a", "shared"), ["local-a", "local-b"]);
    assert_eq!(ids("library-a", "other"), ["local-b"]);
    assert_eq!(ids("library-b", "shared"), ["local-a"]);
    assert!(ids("library-b", "unused").is_empty());
}

#[test]
fn picker_reuses_ten_prefixes_and_evicts_the_least_recent_library() {
    let cache = Pickers::default();
    let builds = std::cell::Cell::new(0);
    let builtin = BuiltinApproxTable::default();
    let query = |library, safe, text: &str| {
        cache
            .get(library, safe, &builtin, || {
                builds.update(|n| n + 1);
                let mut tag = legacy("local");
                tag.names.push(name("en", "abcdefghij"));
                tag.count = if safe { 1 } else { 2 };
                Search::new(
                    &Vocabulary {
                        revision: 1,
                        tags: vec![tag],
                        personal_approx: vec![],
                        safe_mode: safe,
                        safe_mode_scope: Default::default(),
                    },
                    &builtin,
                )
            })
            .candidates(text, "en", 8)[0]
            .count
    };
    for n in 1..=10 {
        assert_eq!(query("a", false, &"abcdefghij"[..n]), 2);
    }
    assert_eq!(builds.get(), 1);
    assert_eq!(query("a", true, "a"), 1);
    query("b", false, "a");
    query("a", false, "a");
    query("c", false, "a");
    query("a", true, "a");
    assert_eq!(builds.get(), 4);
    query("b", false, "a");
    assert_eq!(builds.get(), 5);
}

#[test]
fn image_sets_index_preserves_provider_order() {
    let pages = SetPages::new((0..100_000).map(|i| (i % 10_000 == 1).then_some("set")));
    assert_eq!(
        pages.members("set"),
        (1..100_000).step_by(10_000).collect::<Vec<_>>()
    );
    assert!(pages.members("missing").is_empty());
}
