//! 工作区的标签目录与词表：按安全模式与实际使用决定哪些定义可见，以及用它们的整理入口。
use super::*;

mod projection;
pub(super) use projection::project_catalog;
mod count;
mod dense;
pub(super) use count::merged_tags;
use count::{Lens, Source, aggregate_by_sets, local_counts, presence};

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
    projected: &CatalogInspection,
    library: &str,
) -> ConditionTree {
    let terms = || tree.conditions.iter().flat_map(|c| &c.any);
    let uses_local_tags = terms().any(|term| match term {
        Term::Tag { .. } => true,
        Term::Group { tags, .. } => !tags.is_empty(),
        Term::Text { tags, similar, .. } => !tags.is_empty() || !similar.is_empty(),
        _ => false,
    });
    if !uses_local_tags
        && !terms().any(|term| {
            matches!(
                term,
                Term::Folder {
                    library_id: Some(_),
                    ..
                }
            )
        })
    {
        return tree.clone();
    }
    let locals = if uses_local_tags {
        let mut locals = LocalIds::new(catalog, library);
        if !std::ptr::eq(catalog, projected) {
            for (m, raw) in projected.mappings.iter().zip(&catalog.mappings) {
                if m.library_id == library && m.catalog_id != raw.catalog_id {
                    locals
                        .by_catalog
                        .entry(&m.catalog_id)
                        .or_default()
                        .push(&m.local_tag_id);
                }
            }
        }
        locals
    } else {
        LocalIds {
            by_catalog: Default::default(),
        }
    };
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
                        Term::Rating { .. }
                        | Term::TaggingUnfinished
                        | Term::Collected { .. }
                        | Term::SourceLink { .. } => {
                            vec![term.clone()]
                        }
                        Term::Folder { id, library_id } => library_id
                            .as_deref()
                            .is_none_or(|owner| owner == library)
                            .then(|| Term::Folder {
                                id: id.clone(),
                                library_id: None,
                            })
                            .into_iter()
                            .collect(),
                        Term::Group { id, tags } => vec![Term::Group {
                            id: id.clone(),
                            tags: tags
                                .iter()
                                .flat_map(|tag| locals.local_labels(tag))
                                .collect(),
                        }],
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
/// Live images the lens shows per local tag of one library, from the snapshot alone.
pub(super) fn library_tag_counts(
    snapshot: &Snapshot,
    library: &str,
    safe: bool,
) -> BTreeMap<String, u32> {
    let seals = |sha: &str| snapshot.adult.contains(sha);
    let lens = Lens::new(safe, snapshot.scope, &seals);
    Source::all(snapshot)
        .iter()
        .filter(|source| source.library == library)
        .flat_map(|source| local_counts(source, &lens))
        .map(|(tag, count)| (tag.to_owned(), count))
        .collect()
}

/// Preserve definitions with no effective usage. Hide only definitions whose usage is all vetoed.
/// Deleted images still establish usage, matching Library's sealed-only rule; counts exclude trash.
fn visible_mappings(snapshot: &Snapshot, safe: bool) -> BTreeSet<(&str, &str)> {
    let seals = |sha: &str| snapshot.adult.contains(sha);
    let lens = Lens::new(safe, snapshot.scope, &seals);
    let mut visible = BTreeSet::new();
    for source in Source::all(snapshot) {
        let (sealed, unsealed) = if safe {
            presence(&source, &lens)
        } else {
            Default::default()
        };
        visible.extend(
            source
                .vocabulary
                .tags
                .iter()
                .filter(|tag| {
                    !sealed.contains(tag.id.as_str()) || unsealed.contains(tag.id.as_str())
                })
                .map(|tag| (source.library, tag.id.as_str())),
        );
    }
    visible
}

pub(super) fn visible_catalog(snapshot: &Snapshot, safe: bool) -> CatalogInspection {
    catalog_view(snapshot, safe, snapshot.query_catalog(safe))
}
pub(super) fn catalog_view(
    snapshot: &Snapshot,
    safe: bool,
    base: &CatalogInspection,
) -> CatalogInspection {
    let visible = visible_mappings(snapshot, safe);
    let mut catalog = base.clone();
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
        vocabulary
            .personal_approx
            .clone_from(&snapshot.personal_approx);
        let present = vocabulary
            .tags
            .iter()
            .map(|tag| tag.id.clone())
            .collect::<BTreeSet<_>>();
        // Explicit groups and saved conditions store the original identity.
        for tag in catalog_view(snapshot, safe, &snapshot.catalog)
            .tags
            .into_iter()
        {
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
    let sources = Source::all(snapshot);
    let seals = |sha: &str| snapshot.adult.contains(sha);
    let lens = Lens::new(safe, snapshot.scope, &seals);
    let projected = snapshot.query_catalog(safe);
    let mut tags = dense::aggregate(projected, &sources, &lens)
        .unwrap_or_else(|| aggregate_by_sets(projected, &sources, &lens));
    if !std::ptr::eq(projected, snapshot.catalog.as_ref()) {
        let ns = projected
            .tags
            .iter()
            .map(|t| (&t.id, t.namespace))
            .collect::<FastMap<_, _>>();
        for tag in &mut tags {
            if let Some(namespace) = ns.get(&tag.id) {
                tag.namespace = *namespace;
            }
        }
    }
    let mut personal_approx = snapshot.personal_approx.clone();
    if !personal_approx.is_empty() && !std::ptr::eq(projected, snapshot.catalog.as_ref()) {
        let active = tags.iter().map(|t| &t.id).collect::<BTreeSet<_>>();
        let redirected = snapshot
            .catalog
            .mappings
            .iter()
            .zip(&projected.mappings)
            .filter(|(raw, m)| !active.contains(&raw.catalog_id) && active.contains(&m.catalog_id))
            .map(|(raw, m)| (&raw.catalog_id, &m.catalog_id))
            .collect::<FastMap<_, _>>();
        for rule in &mut personal_approx {
            for endpoint in [&mut rule.a, &mut rule.b] {
                if let Some(target) = redirected.get(endpoint) {
                    endpoint.clone_from(target);
                }
            }
        }
    }
    Vocabulary {
        revision: snapshot.catalog.revision,
        tags,
        personal_approx,
        safe_mode: safe,
        safe_mode_scope: snapshot.scope,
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
        let source = Source {
            library: library_id,
            vocabulary: raw,
            images: &provider.images,
            tags: provider.images.tags(),
        };
        let seals = |sha: &str| snapshot.adult.contains(sha);
        let lens = Lens::new(safe, snapshot.scope, &seals);
        let counts = local_counts(&source, &lens);
        let (sealed, unsealed) = if safe {
            presence(&source, &lens)
        } else {
            Default::default()
        };
        vocabulary.tags.retain_mut(|tag| {
            tag.count = counts.get(tag.id.as_str()).copied().unwrap_or(0);
            !sealed.contains(tag.id.as_str()) || unsealed.contains(tag.id.as_str())
        });
        let projected = snapshot.query_catalog(safe);
        if !std::ptr::eq(projected, snapshot.catalog.as_ref()) {
            // Reuse the aggregate for its union counts, keeping the real local
            // ID of the representative for edits. Never offer a sealed alias.
            let mut changed = BTreeSet::new();
            let available = vocabulary
                .tags
                .iter()
                .map(|tag| &tag.id)
                .collect::<BTreeSet<_>>();
            // The global representative can belong to another library.
            // Prefer its local mapping, then a stable visible local alias.
            let mut representatives = FastMap::default();
            let mut mappings = FastMap::default();
            for (m, raw) in projected.mappings.iter().zip(&snapshot.catalog.mappings) {
                if m.library_id != library_id || !available.contains(&m.local_tag_id) {
                    continue;
                }
                let redirected = m.catalog_id != raw.catalog_id;
                if redirected {
                    changed.insert(&m.catalog_id);
                }
                let candidate = (redirected, &m.local_tag_id);
                let best = representatives.entry(&m.catalog_id).or_insert(candidate);
                *best = candidate.min(*best);
                mappings.insert(&m.local_tag_id, &m.catalog_id);
            }
            let merged = count::aggregate_by_sets(projected, &[source], &lens)
                .into_iter()
                .map(|t| (t.id.clone(), t))
                .collect::<FastMap<_, _>>();
            vocabulary.tags.retain_mut(|t| {
                if let Some(&owner) = mappings.get(&t.id)
                    && changed.contains(owner)
                    && let Some(group) = merged.get(owner)
                {
                    if representatives[owner].1 != &t.id {
                        return false;
                    }
                    t.count = group.count;
                    merge(t, group);
                }
                true
            });
        }
        // 这份 Search 只查这一次，不建前置索引。
        Ok(Search::new(&vocabulary, builtin).scan_candidates(text, lang, limit))
    }
}

#[cfg(test)]
mod tests;
