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
    pub(crate) fn bundled() -> &'static Arc<Self> {
        static INDEX: std::sync::OnceLock<Arc<TranslationIndex>> = std::sync::OnceLock::new();
        INDEX.get_or_init(|| index(TagTranslations::bundled()))
    }

    // Prefer an exact general primary name only over secondary aliases in
    // other namespaces (e.g. red hair vs a character nickname). Two primary
    // names, or two aliases without a primary, remain ambiguous.
    pub(crate) fn owner(&self, text: &str) -> Option<&Owner> {
        self.1
            .get_or_init(|| {
                let mut primary = Spellings::new();
                let mut all = Spellings::new();
                for entries in self.0.values() {
                    for entry in entries.by_external.values() {
                        let owner = (entry.namespace, entry.external.clone());
                        for text in std::iter::once(&entry.external).chain(entry.names.values()) {
                            record(&mut primary, key(text), &owner);
                            record(&mut all, key(text), &owner);
                        }
                        for alias in &entry.aliases {
                            record(&mut all, key(&alias.name), &owner);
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

pub(crate) struct EffectiveImage {
    pub(crate) image: ImageTags,
    pub(crate) owners: HashMap<String, Owner>,
}

impl EffectiveImage {
    pub(crate) fn collapse(mut self) -> ImageTags {
        self.image.tags.sort_by_key(|t| !t.tag.has_external);
        collapse_by(&mut self.image.tags, |item| self.owners.get(&item.tag.id));
        self.image.tags.sort_by(|a, b| {
            (a.tag.namespace, &a.tag.name, &a.tag.id).cmp(&(
                b.tag.namespace,
                &b.tag.name,
                &b.tag.id,
            ))
        });
        self.image
    }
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

#[test]
fn ambiguous_punctuation_requires_an_explicit_external() {
    let index = TranslationIndex::bundled();
    let ns = TagNamespace::General;
    assert!(index.named(ns, "!?").is_none());
    assert!(index.owner("!?").is_none());
    assert!(index.owner(" ! _ ? ").is_none());
    assert_eq!(
        index.automatic_owner(ns, &["!?".into()], &[]),
        Some((ns, "!?".into()))
    );
    assert!(
        index
            .automatic_owner(TagNamespace::Artist, &["!?".into()], &[])
            .is_none()
    );
}
