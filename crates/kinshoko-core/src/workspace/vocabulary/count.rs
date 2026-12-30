//! What the vocabulary counts from a provider's tag facts (#147 S24): listed rows one by one,
//! every other row from the `tag_usage` histogram by rating and trash. A counted row's original
//! is held by no other row of the snapshot (`snapshot::tag_facts`), so it is one original of its
//! own and safe mode seals it exactly when its own rating is covered.
use super::*;
use crate::library::provider::{ProviderTags, TagFacts, Usage};
use crate::library::{ContentRating, SafeModeScope};
use crate::search::fast_hash::FastMap;

/// What safe mode hides: a listed row by its original, a counted row by its own rating.
#[derive(Clone, Copy)]
pub(super) struct Lens<'a> {
    /// `None` with safe mode off.
    scope: Option<SafeModeScope>,
    sealed: &'a dyn Fn(&str) -> bool,
}

impl<'a> Lens<'a> {
    pub(super) fn new(safe: bool, scope: SafeModeScope, sealed: &'a dyn Fn(&str) -> bool) -> Self {
        Self {
            scope: safe.then_some(scope),
            sealed,
        }
    }

    pub(super) fn hides(&self, sha: &str) -> bool {
        self.scope.is_some() && (self.sealed)(sha)
    }

    /// The rule of `Veto` and `Seals` for an original only this row holds.
    fn hides_rating(&self, rating: Option<ContentRating>) -> bool {
        self.scope.zip(rating).is_some_and(|(scope, rating)| {
            SafeModeScope::Sensitive.covers(rating) && scope.covers(rating)
        })
    }

    /// Counted rows outside the trash that the lens shows.
    pub(super) fn visible(&self, usage: Usage) -> u32 {
        usage.count(|rating, live| live && !self.hides_rating(rating))
    }
}

/// 词表聚合的输入：一个有词表的资料库。
pub(super) struct Source<'a> {
    pub(super) library: &'a str,
    /// 未投影的本库词表。
    pub(super) vocabulary: &'a Vocabulary,
    pub(super) images: &'a dyn VocabularyImages,
    pub(super) tags: &'a TagFacts,
}

pub(super) trait VocabularyImages {
    fn by_id(&self, id: &str) -> Option<&ProviderImage>;
}

impl VocabularyImages for snapshot::Images {
    fn by_id(&self, id: &str) -> Option<&ProviderImage> {
        snapshot::Images::by_id(self, id)
    }
}

#[cfg(test)]
impl VocabularyImages for Vec<ProviderImage> {
    fn by_id(&self, id: &str) -> Option<&ProviderImage> {
        self.iter().find(|image| image.id == id)
    }
}

impl<'a> Source<'a> {
    /// Every provider with a vocabulary.
    pub(super) fn all(snapshot: &'a Snapshot) -> Vec<Self> {
        snapshot
            .providers
            .iter()
            .filter_map(|provider| {
                Some(Source {
                    library: &provider.registration.library.id,
                    vocabulary: provider.vocabulary.as_ref()?,
                    images: &provider.images,
                    tags: provider.images.tags(),
                })
            })
            .collect()
    }

    /// Listed rows with their tags.
    pub(super) fn listed(
        &self,
    ) -> impl Iterator<Item = (&'a ProviderImage, &'a ProviderTags)> + use<'a> {
        let images = self.images;
        self.tags
            .listed()
            .filter_map(move |(id, tags)| Some((images.by_id(id)?, tags)))
    }
}

/// Local tags on rows the lens hides and on rows it shows, the trash included.
pub(super) fn presence<'a>(
    source: &Source<'a>,
    lens: &Lens<'_>,
) -> (BTreeSet<&'a str>, BTreeSet<&'a str>) {
    let mut sealed = BTreeSet::new();
    let mut shown = BTreeSet::new();
    for (tag, usage) in source.tags.counted_tags() {
        if usage.count(|rating, _| lens.hides_rating(rating)) > 0 {
            sealed.insert(tag);
        }
        if usage.count(|rating, _| !lens.hides_rating(rating)) > 0 {
            shown.insert(tag);
        }
    }
    for (image, tags) in source.listed() {
        let target = if lens.hides(&image.sha256) {
            &mut sealed
        } else {
            &mut shown
        };
        target.extend(tags.iter().map(String::as_str));
    }
    (sealed, shown)
}

/// Rows outside the trash that the lens shows, per local tag.
pub(super) fn local_counts<'a>(source: &Source<'a>, lens: &Lens<'_>) -> FastMap<&'a str, u32> {
    let mut counts = FastMap::default();
    for (tag, usage) in source.tags.counted_tags() {
        let n = lens.visible(usage);
        if n > 0 {
            counts.insert(tag, n);
        }
    }
    for (image, tags) in source.listed() {
        if image.deleted || lens.hides(&image.sha256) {
            continue;
        }
        for tag in tags {
            *counts.entry(tag.as_str()).or_default() += 1;
        }
    }
    counts
}

/// 参与计数的本库标签：词表里第一次出现、且有映射的那些，按词表顺序（词表下标，统一标签 id）。
pub(super) fn slots<'c>(
    catalog: &'c CatalogInspection,
    library: &str,
    vocabulary: &Vocabulary,
) -> Vec<(usize, &'c str)> {
    let mappings = catalog
        .mappings
        .iter()
        .filter(|m| m.library_id == library)
        .map(|m| (m.local_tag_id.as_str(), m.catalog_id.as_str()))
        .collect::<FastMap<_, _>>();
    let mut seen = FastMap::<&str, ()>::default();
    let mut slots = Vec::new();
    for (position, local) in vocabulary.tags.iter().enumerate() {
        let Some(&catalog_id) = mappings.get(local.id.as_str()) else {
            continue;
        };
        if seen.insert(local.id.as_str(), ()).is_none() {
            slots.push((position, catalog_id));
        }
    }
    slots
}

/// Local tags of one library mapped to the same shared tag, each group sorted; groups of two or
/// more only. A row counts once per shared tag, so the histogram cannot add their counts up.
pub(in crate::workspace) fn merged_tags(
    catalog: &CatalogInspection,
    library: &str,
    vocabulary: &Vocabulary,
) -> Vec<Vec<String>> {
    let mut groups = BTreeMap::<&str, Vec<String>>::new();
    for (position, catalog_id) in slots(catalog, library, vocabulary) {
        groups
            .entry(catalog_id)
            .or_default()
            .push(vocabulary.tags[position].id.clone());
    }
    groups
        .into_values()
        .filter(|group| group.len() > 1)
        .map(|mut group| {
            group.sort_unstable();
            group
        })
        .collect()
}

/// Counted rows the lens shows, per shared tag of `slots`.
pub(super) fn counted<'c>(
    source: &Source<'_>,
    slots: &[(usize, &'c str)],
    lens: &Lens<'_>,
) -> BTreeMap<&'c str, u32> {
    let mut members = BTreeMap::<&'c str, Vec<&str>>::new();
    for &(position, catalog_id) in slots {
        members
            .entry(catalog_id)
            .or_default()
            .push(source.vocabulary.tags[position].id.as_str());
    }
    members
        .into_iter()
        .map(|(catalog_id, locals)| {
            let usage = match locals.as_slice() {
                [local] => source.tags.counted(local),
                _ => {
                    let mut group: Vec<String> = locals.iter().map(|&l| l.to_owned()).collect();
                    group.sort_unstable();
                    let found = source.tags.group(&group);
                    // The snapshot counts every merged group before it publishes.
                    debug_assert!(found.is_some(), "merged tags were not counted: {group:?}");
                    found.unwrap_or_else(|| {
                        let mut usage = Usage::default();
                        for local in &locals {
                            usage = usage.plus(&source.tags.counted(local));
                        }
                        usage
                    })
                }
            };
            (catalog_id, lens.visible(usage))
        })
        .filter(|(_, n)| *n > 0)
        .collect()
}

/// The shared tag of each local tag of one library.
pub(in crate::workspace) fn shared_ids<'c>(
    catalog: &'c CatalogInspection,
    library: &str,
) -> FastMap<&'c str, &'c str> {
    catalog
        .mappings
        .iter()
        .filter(|m| m.library_id == library)
        .map(|m| (m.local_tag_id.as_str(), m.catalog_id.as_str()))
        .collect()
}

/// Live images the lens shows per shared tag of one library, from the snapshot alone. An image
/// carrying several local tags of one shared tag counts once.
pub(in crate::workspace) fn library_shared_counts<'c>(
    snapshot: &'c Snapshot,
    library: &str,
    safe: bool,
) -> BTreeMap<&'c str, u32> {
    let seals = |sha: &str| snapshot.adult.contains(sha);
    let lens = Lens::new(safe, snapshot.scope, &seals);
    let catalog = snapshot.query_catalog(safe);
    let Some(source) = Source::all(snapshot)
        .into_iter()
        .find(|source| source.library == library)
    else {
        return BTreeMap::new();
    };
    let slots = slots(catalog, library, source.vocabulary);
    let mut counts = counted(&source, &slots, &lens);
    let shared = shared_ids(catalog, library);
    for (image, tags) in source.listed() {
        if image.deleted || lens.hides(&image.sha256) {
            continue;
        }
        let own: BTreeSet<&str> = tags
            .iter()
            .filter_map(|tag| shared.get(tag.as_str()).copied())
            .collect();
        for id in own {
            *counts.entry(id).or_default() += 1;
        }
    }
    counts
}

/// 逐个集合的聚合：每个标签收一份看得见的列出图的原图 SHA-256 集合再数，加上直方图里计数的图。
/// `dense::aggregate` 编不了号时用它；它也是那边的对照。
pub(super) fn aggregate_by_sets(
    catalog: &CatalogInspection,
    sources: &[Source<'_>],
    lens: &Lens<'_>,
) -> Vec<VocabularyTag> {
    let mut hashes = BTreeMap::<String, BTreeSet<String>>::new();
    let mut plain = BTreeMap::<String, u32>::new();
    let mut tags = BTreeMap::<String, VocabularyTag>::new();
    let shared = catalog
        .tags
        .iter()
        .map(|tag| (tag.id.as_str(), tag))
        .collect::<BTreeMap<_, _>>();
    for source in sources {
        let vocabulary = catalog.search_vocabulary(source.library, source.vocabulary);
        let slots = slots(catalog, source.library, source.vocabulary);
        for (catalog_id, n) in counted(source, &slots, lens) {
            *plain.entry(catalog_id.to_owned()).or_default() += n;
        }
        let mut visible = BTreeMap::<&str, BTreeSet<String>>::new();
        for (image, local_ids) in source.listed() {
            if image.deleted || lens.hides(&image.sha256) {
                continue;
            }
            for local_id in local_ids {
                visible
                    .entry(local_id.as_str())
                    .or_default()
                    .insert(image.sha256.clone());
            }
        }
        for &(position, catalog_id) in &slots {
            let local = &vocabulary.tags[position];
            let seen = visible.remove(local.id.as_str()).unwrap_or_default();
            if seen.is_empty() && lens.visible(source.tags.counted(&local.id)) == 0 {
                continue;
            }
            hashes
                .entry(catalog_id.to_owned())
                .or_default()
                .extend(seen);
            let entry = tags
                .entry(catalog_id.to_owned())
                .or_insert_with(|| VocabularyTag {
                    id: catalog_id.to_owned(),
                    count: 0,
                    // 跨库显示：名称偏好 > 默认名称 > 按资料库顺序的第一个来源名称（ADR-0012）。
                    names: shared
                        .get(catalog_id)
                        .map_or_else(|| local.names.clone(), |tag| tag.names.clone()),
                    source_names: Vec::new(),
                    ..local.clone()
                });
            merge(entry, local);
        }
    }
    for (id, tag) in &mut tags {
        tag.count =
            hashes.get(id).map_or(0, |c| c.len() as u32) + plain.get(id).copied().unwrap_or(0);
    }
    tags.into_values().collect()
}
