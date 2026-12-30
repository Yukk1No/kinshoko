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
    let catalog = snapshot.query_catalog(safe);
    let sources = snapshot.local_view(safe).sources.get_or_init(|| {
        let seals = |sha: &str| snapshot.adult.contains(sha);
        let lens = Lens::new(safe, snapshot.scope, &seals);
        visible_sources(
            catalog,
            snapshot.mapping_slots(),
            &Source::all(snapshot),
            &lens,
        )
    });
    let names = snapshot
        .providers
        .iter()
        .map(|p| &p.registration.library)
        .map(|l| (l.id.as_str(), l.name.as_str()))
        .collect::<FastMap<_, _>>();
    describe_homonyms(hits, &wanted, catalog, sources, &names);
}

pub(super) type Sources = FastMap<String, Vec<usize>>;

/// Only mappings with live usage, in provider and local vocabulary order.
pub(super) fn visible_sources(
    catalog: &CatalogInspection,
    slots: &MappingSlots,
    sources: &[Source<'_>],
    lens: &Lens<'_>,
) -> Sources {
    let mut out = Sources::default();
    for source in sources {
        let Some(mappings) = slots.get(source.library) else {
            continue;
        };
        let counts = local_counts(source, lens);
        for local in &source.vocabulary.tags {
            if counts.contains_key(local.id.as_str())
                && let Some(&i) = mappings.get(&local.id)
            {
                out.entry(catalog.mappings[i].catalog_id.clone())
                    .or_default()
                    .push(i);
            }
        }
    }
    out
}

pub(super) fn describe_homonyms(
    hits: &mut [Candidate],
    wanted: &FastMap<String, usize>,
    catalog: &CatalogInspection,
    sources: &Sources,
    names: &FastMap<&str, &str>,
) {
    for (id, &i) in wanted {
        for &slot in sources.get(id).into_iter().flatten() {
            let m = &catalog.mappings[slot];
            let name = names[m.library_id.as_str()];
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
