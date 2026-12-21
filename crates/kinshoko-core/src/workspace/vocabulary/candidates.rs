use super::*;

pub(super) fn homonyms(hits: &[Candidate]) -> FastMap<String, usize> {
    let mut groups = BTreeMap::new();
    for (i, hit) in hits.iter().enumerate() {
        groups
            .entry((hit.tag.namespace, &hit.tag.name))
            .or_insert_with(Vec::new)
            .push(i);
    }
    groups
        .into_values()
        .filter(|group| group.len() > 1)
        .flatten()
        .map(|i| (hits[i].tag.id.clone(), i))
        .collect()
}

pub(in crate::workspace) fn describe_candidates(
    snapshot: &Snapshot,
    safe: bool,
    hits: &mut [Candidate],
) {
    let wanted = homonyms(hits);
    if wanted.is_empty() {
        return;
    }
    let seals = |sha: &str| snapshot.adult.contains(sha);
    let lens = Lens::new(safe, snapshot.scope, &seals);
    let names = snapshot
        .providers
        .iter()
        .map(|p| &p.registration.library)
        .map(|l| (l.id.as_str(), l.name.as_str()))
        .collect::<FastMap<_, _>>();
    let sources = Source::all(snapshot);
    describe_homonyms(
        hits,
        &wanted,
        snapshot.query_catalog(safe),
        sources.iter().map(|source| (source, names[source.library])),
        &lens,
    );
}

/// Only mappings with a live match can describe a candidate. The management
/// catalog also contains unused definitions and tags on deleted images.
pub(super) fn describe_homonyms<'a>(
    hits: &mut [Candidate],
    wanted: &FastMap<String, usize>,
    catalog: &CatalogInspection,
    sources: impl Iterator<Item = (&'a Source<'a>, &'a str)>,
    lens: &Lens<'_>,
) {
    let mut by_library = FastMap::default();
    for m in &catalog.mappings {
        if let Some(&i) = wanted.get(&m.catalog_id) {
            by_library
                .entry(m.library_id.as_str())
                .or_insert_with(FastMap::default)
                .insert(m.local_tag_id.as_str(), (m, i));
        }
    }
    for (source, name) in sources {
        let Some(mappings) = by_library.get(source.library) else {
            continue;
        };
        let counts = local_counts(source, lens);
        for local in &source.vocabulary.tags {
            let Some(&(m, i)) = mappings.get(local.id.as_str()) else {
                continue;
            };
            if !counts.contains_key(local.id.as_str()) {
                continue;
            }
            let hit = &mut hits[i];
            if !hit.library_names.iter().any(|n| n == name) {
                hit.library_names.push(name.to_owned());
            }
            for original in &m.source_names {
                if !hit.source_names.contains(&original.name) {
                    hit.source_names.push(original.name.clone());
                }
            }
        }
    }
}
