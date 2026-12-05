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

// ci path validation: rust-only
