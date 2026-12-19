use super::*;

fn key(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_whitespace() && *c != '_')
        .flat_map(char::to_lowercase)
        .collect()
}

pub(crate) type Owner = (TagNamespace, String);
pub(super) type Spellings = HashMap<String, Option<Owner>>;

impl TranslationIndex {
    pub(crate) fn bundled() -> &'static Self {
        static INDEX: std::sync::OnceLock<TranslationIndex> = std::sync::OnceLock::new();
        INDEX.get_or_init(|| TagTranslations::bundled().into_index())
    }

    // Prefer an exact general primary name only over secondary aliases in
    // other namespaces (e.g. red hair vs a character nickname). Two primary
    // names, or two aliases without a primary, remain ambiguous.
    pub(crate) fn owner(&self, text: &str) -> Option<&Owner> {
        self.1
            .get_or_init(|| {
                fn record(map: &mut Spellings, text: &str, owner: &Owner) {
                    map.entry(key(text))
                        .and_modify(|old| {
                            if old.as_ref() != Some(owner) {
                                *old = None;
                            }
                        })
                        .or_insert_with(|| Some(owner.clone()));
                }
                let mut primary = Spellings::new();
                let mut all = Spellings::new();
                for entries in self.0.values() {
                    for entry in entries.by_external.values() {
                        let owner = (entry.namespace, entry.external.clone());
                        for text in std::iter::once(&entry.external).chain(entry.names.values()) {
                            record(&mut primary, text, &owner);
                            record(&mut all, text, &owner);
                        }
                        for alias in &entry.aliases {
                            record(&mut all, &alias.name, &owner);
                        }
                    }
                }
                for (text, owner) in primary {
                    if let Some((TagNamespace::General, external)) = owner
                        && all.get(&text) == Some(&None)
                        && let Some(entry) = self.get(TagNamespace::General, &external)
                        && entry.names.values().any(|name| {
                            key(name) == text && self.named(TagNamespace::General, name).is_some()
                        })
                    {
                        all.insert(text, Some((TagNamespace::General, external)));
                    }
                }
                all
            })
            .get(&key(text))?
            .as_ref()
    }

    pub(crate) fn automatic_owner(
        &self,
        ns: TagNamespace,
        external: &[String],
        names: &[LocalizedName],
    ) -> Option<Owner> {
        if ns == TagNamespace::Artist {
            return None;
        }
        match external {
            [one] => Some((ns, one.clone())),
            [] => {
                let first = self.owner(&names.first()?.name)?;
                if ns != TagNamespace::General && ns != first.0 {
                    return None;
                }
                names
                    .iter()
                    .all(|n| self.owner(&n.name) == Some(first))
                    .then(|| first.clone())
            }
            _ => None,
        }
    }
}

// Keep a real local ID for edits. Prefer the explicit external correspondence,
// then a deterministic local ID. Manual decisions always remain addressable.
pub(super) fn collapse(
    tags: &mut Vec<ImageTag>,
    rows: &HashMap<String, read::TagRow>,
    index: &TranslationIndex,
) {
    tags.sort_by_key(|t| !t.tag.has_external);
    collapse_by(tags, |item| {
        let row = &rows[&item.tag.id];
        let names = if row.source_names.is_empty() {
            &row.names
        } else {
            &row.source_names
        };
        index.automatic_owner(row.namespace, &row.external, names)
    })
}

pub(crate) fn collapse_by<K: Eq + std::hash::Hash>(
    tags: &mut Vec<ImageTag>,
    key: impl Fn(&ImageTag) -> Option<K>,
) {
    let mut groups = HashMap::<K, usize>::new();
    let mut out: Vec<ImageTag> = Vec::with_capacity(tags.len());
    for item in tags.drain(..) {
        if item
            .origins
            .iter()
            .all(|o| matches!(o, TagOrigin::Source { .. }))
            && let Some(owner) = key(&item)
        {
            if let Some(&slot) = groups.get(&owner) {
                let origins = &mut out[slot].origins;
                for origin in item.origins {
                    if !origins.contains(&origin) {
                        origins.push(origin);
                    }
                }
                continue;
            }
            groups.insert(owner, out.len());
        }
        out.push(item);
    }
    *tags = out;
}
