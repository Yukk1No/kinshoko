use super::*;

fn key(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_whitespace() && *c != '_')
        .flat_map(char::to_lowercase)
        .collect()
}

// Index only unambiguous work spellings. Even a collision with a different
// namespace makes a Pixiv tag unsafe to collapse (ADR-0024).
fn unique_names(index: &TranslationIndex) -> HashMap<String, String> {
    let mut names = HashMap::new();
    for (namespace, entries) in &index.0 {
        for entry in entries.by_external.values() {
            for text in std::iter::once(&entry.external)
                .chain(entry.names.values())
                .chain(entry.aliases.iter().map(|a| &a.name))
            {
                let owner = (*namespace == TagNamespace::Work).then_some(&entry.external);
                names
                    .entry(key(text))
                    .and_modify(|old| {
                        if *old != owner {
                            *old = None;
                        }
                    })
                    .or_insert(owner);
            }
        }
    }
    names
        .into_iter()
        .filter_map(|(name, owner)| Some((name, owner?.clone())))
        .collect()
}

// Presentation only. Keep the source facts and their searchable identities,
// including when the artist later rejects the work or replaces the model layer.
pub(super) fn collapse(
    tags: &mut Vec<ImageTag>,
    rows: &HashMap<String, read::TagRow>,
    index: &TranslationIndex,
) {
    let Some(works) = index.0.get(&TagNamespace::Work) else {
        return;
    };
    let recognized: Vec<_> = tags
        .iter()
        .filter(|t| t.tag.namespace == TagNamespace::Work)
        .flat_map(|t| &rows[&t.tag.id].external)
        .collect();
    if recognized.is_empty() {
        return;
    }
    tags.retain(|t| {
        if t.tag.namespace != TagNamespace::General
            || t.tag.has_external
            || !t.origins.iter().all(
                |o| matches!(o, TagOrigin::Source {source, ..} if source.starts_with("pixiv:")),
            )
        {
            return true;
        }
        let sources = &rows[&t.tag.id].source_names;
        if sources.is_empty() {
            return true;
        }
        let names = works.work_names.get_or_init(|| unique_names(index));
        let Some(owner) = names.get(&key(&sources[0].name)) else {
            return true;
        };
        !recognized.contains(&owner)
            || !sources
                .iter()
                .skip(1)
                .all(|s| names.get(&key(&s.name)) == Some(owner))
    });
}
