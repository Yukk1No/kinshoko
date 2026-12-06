//! 工作区的标签目录与词表：按安全模式与实际使用决定哪些定义可见，以及用它们的整理入口。
use super::*;

mod dense;

/// 一个资料库里各统一标签对应的本库标签，按映射顺序；每次展开条件树建一次，不再逐个标签扫全部映射。
struct LocalIds<'a> {
    by_catalog: crate::search::fast_hash::FastMap<&'a str, Vec<&'a str>>,
}

impl<'a> LocalIds<'a> {
    fn new(catalog: &'a CatalogInspection, library: &str) -> Self {
        let mut by_catalog = crate::search::fast_hash::FastMap::<&str, Vec<&str>>::default();
        for mapping in catalog.mappings.iter().filter(|m| m.library_id == library) {
            by_catalog
                .entry(mapping.catalog_id.as_str())
                .or_default()
                .push(mapping.local_tag_id.as_str());
        }
        LocalIds { by_catalog }
    }

    fn local_labels(&self, tag: &TagLabel) -> Vec<TagLabel> {
        self.by_catalog
            .get(tag.id.as_str())
            .into_iter()
            .flatten()
            .map(|local| TagLabel {
                id: (*local).to_owned(),
                ..tag.clone()
            })
            .collect()
    }
}

pub(super) fn local_tree(
    tree: &ConditionTree,
    catalog: &CatalogInspection,
    library: &str,
) -> ConditionTree {
    let uses_local_tags = tree
        .conditions
        .iter()
        .flat_map(|c| &c.any)
        .any(|term| match term {
            Term::Tag { .. } => true,
            Term::Text { tags, similar, .. } => !tags.is_empty() || !similar.is_empty(),
            _ => false,
        });
    if !uses_local_tags {
        return tree.clone();
    }
    let locals = LocalIds::new(catalog, library);
    ConditionTree {
        conditions: tree
            .conditions
            .iter()
            .map(|condition| Condition {
                negate: condition.negate,
                any: condition
                    .any
                    .iter()
                    .flat_map(|term| match term {
                        Term::Rating { .. } | Term::TaggingUnfinished => vec![term.clone()],
                        Term::Tag { tag, similar } => std::iter::once(tag)
                            .chain(similar.iter().map(|s| &s.tag))
                            .flat_map(|label| locals.local_labels(label))
                            .map(|tag| Term::Tag {
                                tag,
                                similar: vec![],
                            })
                            .collect(),
                        Term::Text {
                            text,
                            tags,
                            similar,
                            ratings,
                        } => vec![Term::Text {
                            ratings: ratings.clone(),
                            text: text.clone(),
                            tags: tags
                                .iter()
                                .chain(similar.iter().map(|s| &s.tag))
                                .flat_map(|label| locals.local_labels(label))
                                .collect(),
                            similar: vec![],
                        }],
                    })
                    .collect(),
            })
            .collect(),
    }
}
/// Preserve definitions with no effective usage. Hide only definitions whose usage is all vetoed.
/// Deleted images still establish usage, matching Library's sealed-only rule; counts exclude trash.
pub(super) fn visible_catalog(snapshot: &Snapshot, safe: bool) -> CatalogInspection {
    let mut visible = BTreeSet::new();
    for provider in &snapshot.providers {
        let Some(vocabulary) = &provider.vocabulary else {
            continue;
        };
        let mut sealed = BTreeSet::new();
        let mut unsealed = BTreeSet::new();
        if safe {
            for image in &provider.images {
                let target = if snapshot.adult.contains(&image.sha256) {
                    &mut sealed
                } else {
                    &mut unsealed
                };
                target.extend(image.tags.iter().map(String::as_str));
            }
        }
        visible.extend(
            vocabulary
                .tags
                .iter()
                .filter(|tag| {
                    !sealed.contains(tag.id.as_str()) || unsealed.contains(tag.id.as_str())
                })
                .map(|tag| (provider.registration.library.id.as_str(), tag.id.as_str())),
        );
    }
    let mut catalog = (*snapshot.catalog).clone();
    catalog.mappings.retain(|mapping| {
        visible.contains(&(mapping.library_id.as_str(), mapping.local_tag_id.as_str()))
    });
    let ids = catalog
        .mappings
        .iter()
        .map(|mapping| mapping.catalog_id.as_str())
        .collect::<BTreeSet<_>>();
    catalog.tags.retain(|tag| ids.contains(tag.id.as_str()));
    fill_visible_names(&mut catalog);
    catalog
}

/// 来源名称只取看得见的映射：不可用资料库或安全模式藏起的标签不能露出原文。
/// 映射顺序就是来源名称顺序（ADR-0012）；按统一标签身份分桶不改变桶内先后。
fn fill_visible_names(catalog: &mut CatalogInspection) {
    let mut sources = std::collections::HashMap::<&str, Vec<&crate::library::LocalizedName>>::new();
    for mapping in &catalog.mappings {
        sources
            .entry(mapping.catalog_id.as_str())
            .or_default()
            .extend(mapping.source_names.iter());
    }
    for tag in &mut catalog.tags {
        crate::tag_catalog::fill_names(
            tag,
            sources.get(tag.id.as_str()).into_iter().flatten().copied(),
        );
    }
}
/// 预置分组的成员还没有任何资料库带着它们时也要能选、能查（#484）；它们没有对应，不涉及安全模式。
pub(super) fn unattached_preset_tags(snapshot: &Snapshot) -> Vec<VocabularyTag> {
    let mapped = snapshot
        .catalog
        .mappings
        .iter()
        .map(|mapping| mapping.catalog_id.as_str())
        .collect::<BTreeSet<_>>();
    snapshot
        .catalog
        .tags
        .iter()
        .filter(|tag| {
            !mapped.contains(tag.id.as_str())
                && tag.namespace == crate::library::TagNamespace::General
                && tag.external.iter().any(|e| {
                    e.vocabulary == "danbooru" && crate::tag_catalog::is_preset_member(&e.name)
                })
        })
        .cloned()
        .map(|mut tag| {
            crate::tag_catalog::fill_names(&mut tag, std::iter::empty());
            VocabularyTag {
                id: tag.id,
                namespace: tag.namespace,
                names: tag.names,
                aliases: tag.aliases,
                external: tag
                    .external
                    .into_iter()
                    .filter(|entry| entry.vocabulary == "danbooru")
                    .map(|entry| entry.name)
                    .collect(),
                count: 0,
                source_names: Vec::new(),
            }
        })
        .collect()
}
/// Search candidates remain tied to live effective usage. Management also retains legitimate zero-use definitions.
pub(super) fn management_vocabulary(snapshot: &Snapshot, safe: bool) -> &Vocabulary {
    let cache = if safe {
        &snapshot.safe_management_vocabulary
    } else {
        &snapshot.full_management_vocabulary
    };
    cache.get_or_init(|| {
        let mut vocabulary = global_vocabulary(snapshot, safe).clone();
        let present = vocabulary
            .tags
            .iter()
            .map(|tag| tag.id.clone())
            .collect::<BTreeSet<_>>();
        for tag in visible_catalog(snapshot, safe).tags.into_iter() {
            if !present.contains(&tag.id) {
                vocabulary.tags.push(VocabularyTag {
                    id: tag.id,
                    namespace: tag.namespace,
                    names: tag.names,
                    aliases: tag.aliases,
                    external: tag
                        .external
                        .into_iter()
                        .filter(|entry| entry.vocabulary == "danbooru")
                        .map(|entry| entry.name)
                        .collect(),
                    count: 0,
                    source_names: Vec::new(),
                });
            }
        }
        for tag in unattached_preset_tags(snapshot) {
            if !present.contains(&tag.id) {
                vocabulary.tags.push(tag);
            }
        }
        vocabulary.tags.sort_by(|a, b| a.id.cmp(&b.id));
        vocabulary
    })
}
pub(super) fn global_vocabulary(snapshot: &Snapshot, safe: bool) -> &Vocabulary {
    let cache = if safe {
        &snapshot.safe_vocabulary
    } else {
        &snapshot.full_vocabulary
    };
    cache.get_or_init(|| build_vocabulary(snapshot, safe))
}
pub(super) fn build_vocabulary(snapshot: &Snapshot, safe: bool) -> Vocabulary {
    let sources = snapshot
        .providers
        .iter()
        .filter_map(|provider| {
            Some(Source {
                library: &provider.registration.library.id,
                vocabulary: provider.vocabulary.as_ref()?,
                images: &provider.images,
            })
        })
        .collect::<Vec<_>>();
    let hidden = if safe {
        snapshot.adult.all()
    } else {
        BTreeSet::new()
    };
    let tags = dense::aggregate(&snapshot.catalog, &sources, &hidden, safe)
        .unwrap_or_else(|| aggregate_by_sets(&snapshot.catalog, &sources, &hidden, safe));
    Vocabulary {
        revision: snapshot.catalog.revision,
        tags,
        personal_approx: snapshot.personal_approx.clone(),
        safe_mode: safe,
        safe_mode_scope: snapshot.scope,
    }
}

/// 词表聚合的输入：一个有词表的资料库。
struct Source<'a> {
    library: &'a str,
    /// 未投影的本库词表。
    vocabulary: &'a Vocabulary,
    images: &'a dyn VocabularyImages,
}

trait VocabularyImages {
    fn len(&self) -> usize;
    fn iter(&self) -> Box<dyn Iterator<Item = &ProviderImage> + '_>;
}

impl VocabularyImages for snapshot::Images {
    fn len(&self) -> usize {
        self.len()
    }
    fn iter(&self) -> Box<dyn Iterator<Item = &ProviderImage> + '_> {
        self.into_iter()
    }
}

#[cfg(test)]
impl VocabularyImages for Vec<ProviderImage> {
    fn len(&self) -> usize {
        self.len()
    }
    fn iter(&self) -> Box<dyn Iterator<Item = &ProviderImage> + '_> {
        Box::new(self.as_slice().iter())
    }
}

impl<'a> IntoIterator for &'a dyn VocabularyImages {
    type Item = &'a ProviderImage;
    type IntoIter = Box<dyn Iterator<Item = Self::Item> + 'a>;
    fn into_iter(self) -> Self::IntoIter {
        self.iter()
    }
}

/// 把本库标签 `local` 的别名、各语言名称与外部对应并进统一标签 `entry`，已有的不重复。
fn merge(entry: &mut VocabularyTag, local: &VocabularyTag) {
    for alias in local
        .aliases
        .iter()
        .cloned()
        .chain(local.names.iter().map(|n| TagAlias {
            name: n.name.clone(),
            lang: Some(n.lang.clone()),
        }))
    {
        if !entry.aliases.contains(&alias) {
            entry.aliases.push(alias);
        }
    }
    for external in &local.external {
        if !entry.external.contains(external) {
            entry.external.push(external.clone());
        }
    }
}

/// 逐个集合的聚合：每个标签收一份看得见的原图 SHA-256 集合再数。图或标签数超出 `u32`、
/// [`dense::aggregate`] 编不了号时用它；它也是那边的对照。
fn aggregate_by_sets(
    catalog: &CatalogInspection,
    sources: &[Source<'_>],
    hidden: &BTreeSet<String>,
    safe: bool,
) -> Vec<VocabularyTag> {
    let mut counts = BTreeMap::<String, BTreeSet<String>>::new();
    let mut tags = BTreeMap::<String, VocabularyTag>::new();
    let shared = catalog
        .tags
        .iter()
        .map(|tag| (tag.id.as_str(), tag))
        .collect::<BTreeMap<_, _>>();
    for source in sources {
        let vocabulary = catalog.search_vocabulary(source.library, source.vocabulary);
        let mappings = catalog
            .mappings
            .iter()
            .filter(|m| m.library_id == source.library)
            .map(|m| (m.local_tag_id.as_str(), m.catalog_id.as_str()))
            .collect::<BTreeMap<_, _>>();
        // One pass over effective memberships; no vocabulary × image scan.
        let mut visible = BTreeMap::<&str, BTreeSet<String>>::new();
        for image in source.images {
            if image.deleted || (safe && hidden.contains(&image.sha256)) {
                continue;
            }
            for local_id in &image.tags {
                visible
                    .entry(local_id.as_str())
                    .or_default()
                    .insert(image.sha256.clone());
            }
        }
        for local in &vocabulary.tags {
            let Some(catalog_id) = mappings.get(local.id.as_str()) else {
                continue;
            };
            let Some(hashes) = visible.remove(local.id.as_str()) else {
                continue;
            };
            if hashes.is_empty() {
                continue;
            }
            counts
                .entry((*catalog_id).to_owned())
                .or_default()
                .extend(hashes);
            let entry = tags
                .entry((*catalog_id).to_owned())
                .or_insert_with(|| VocabularyTag {
                    id: (*catalog_id).to_owned(),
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
        tag.count = counts.get(id).map_or(0, |c| c.len() as u32);
    }
    tags.into_values().collect()
}

impl Workspace {
    pub fn edit_group(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        edit: &crate::tag_catalog::CatalogGroupEdit,
        safe: bool,
    ) -> Result<(), CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        catalog.edit_group(edit, management_vocabulary(&snapshot, safe))
    }
}

impl Workspace {
    pub fn edit_approx(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        edit: &crate::tag_catalog::CatalogApproxEdit,
        safe: bool,
    ) -> Result<(), CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        catalog.edit_approx(edit, management_vocabulary(&snapshot, safe))
    }
}

impl Workspace {
    pub fn personal_approx(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        lang: &str,
        safe: bool,
    ) -> Result<crate::tag_catalog::CatalogApproxView, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        catalog.approx_view(management_vocabulary(&snapshot, safe), lang)
    }
}

impl Workspace {
    /// 给 `library_id` 里的图挑标签的候选（#425）：标签 id 是这个资料库的，计数不算回收站和封印的图。
    /// 封印按全部来源算：只用在被封印的图上的标签不列出，没有用过的定义照常列出，同 `visible_catalog`。
    #[allow(clippy::too_many_arguments)]
    pub fn library_candidates(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        text: &str,
        lang: &str,
        limit: usize,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<Vec<Candidate>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let provider = snapshot
            .providers
            .iter()
            .find(|p| p.registration.library.id == library_id)
            .ok_or(Error::SourceChanged)?;
        if let Some(reason) = &provider.registration.unavailable {
            return Err(CatalogError::Projected(Box::new(reason.clone())));
        }
        let raw = provider.vocabulary.as_ref().ok_or(Error::SourceChanged)?;
        let mut vocabulary = snapshot.catalog.search_vocabulary(library_id, raw);
        let mut counts = BTreeMap::<&str, u32>::new();
        let mut sealed = BTreeSet::<&str>::new();
        let mut unsealed = BTreeSet::<&str>::new();
        for image in &provider.images {
            let tags = image.tags.iter().map(String::as_str);
            if safe && snapshot.adult.contains(&image.sha256) {
                sealed.extend(tags);
                continue;
            }
            unsealed.extend(tags.clone());
            if !image.deleted {
                for tag in tags {
                    *counts.entry(tag).or_default() += 1;
                }
            }
        }
        vocabulary.tags.retain_mut(|tag| {
            tag.count = counts.get(tag.id.as_str()).copied().unwrap_or(0);
            !sealed.contains(tag.id.as_str()) || unsealed.contains(tag.id.as_str())
        });
        // 这份 Search 只查这一次，不建前置索引。
        Ok(Search::new(&vocabulary, builtin).scan_candidates(text, lang, limit))
    }
}

#[cfg(test)]
mod tests;
