//! 工作区查找索引：候选与条件解析分别按安全视角和内置近似表缓存；没有未挂接预置标签时共享同一份构建。
use super::*;
use crate::search::TermInput;
use std::collections::HashMap;

pub(super) struct Resolver<'a> {
    search: std::sync::Arc<Search>,
    snapshot: &'a Snapshot,
    lang: &'a str,
    safe: bool,
    groups: HashMap<String, Vec<TagLabel>>,
}

impl Resolver<'_> {
    pub(super) fn resolve(
        &self,
        input: &SearchInput,
        now: Option<&jiff::ZonedDateTime>,
    ) -> ConditionTree {
        self.search.resolve_with_groups(
            input,
            self.lang,
            |id| {
                management_vocabulary(self.snapshot, self.safe)
                    .tags
                    .iter()
                    .find(|tag| tag.id == id)
                    .map(|tag| {
                        display_label(id, tag.namespace, &tag.names, &tag.external, self.lang)
                    })
            },
            &self.groups,
            now,
        )
    }
}

#[derive(Clone)]
pub(super) struct CachedSearch {
    builtin: BuiltinApproxTable,
    search: std::sync::Arc<Search>,
}
impl Workspace {
    pub fn resolve(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        input: &SearchInput,
        lang: &str,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<ConditionTree, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let resolver = self.resolver(&snapshot, catalog, [input], lang, safe, builtin)?;
        let mut tree = resolver.resolve(input, None);
        let terms = || input.conditions.iter().flat_map(|condition| &condition.any);
        let folder_ids: BTreeSet<_> = terms()
            .filter_map(|term| match term {
                TermInput::Folder { id } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        if !folder_ids.is_empty() {
            let mut owners = BTreeMap::new();
            for provider in &snapshot.providers {
                if provider.registration.unavailable.is_some() {
                    continue;
                }
                let registered = &provider.registration.library;
                let library = self.provider(device, registered)?;
                for &id in &folder_ids {
                    if library.has_search_folder(id)? {
                        // A bare folder ID shared by copies of a library is ambiguous.
                        owners
                            .entry(id)
                            .and_modify(|owner| *owner = None)
                            .or_insert(Some(&registered.id));
                    }
                }
                if library.provider_revision()? != (provider.list, provider.revision) {
                    return Err(Error::CursorExpired.into());
                }
            }
            for condition in &mut tree.conditions {
                condition.any.retain_mut(|term| {
                    let Term::Folder { id, library_id } = term else {
                        return true;
                    };
                    *library_id = owners.get(id.as_str()).copied().flatten().cloned();
                    library_id.is_some()
                });
            }
        }
        Ok(tree)
    }

    pub(super) fn resolver<'a, 'input>(
        &mut self,
        snapshot: &'a Snapshot,
        catalog: &TagCatalog,
        inputs: impl IntoIterator<Item = &'input SearchInput>,
        lang: &'a str,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<Resolver<'a>, CatalogError> {
        snapshot.resolver(
            inputs,
            lang,
            safe,
            builtin,
            &mut self.search_builds,
            |vocabulary| snapshot.groups(catalog, vocabulary, lang),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn candidates(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        text: &str,
        lang: &str,
        limit: usize,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<Vec<Candidate>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let mut hits = snapshot
            .candidate_search(safe, builtin, &mut self.search_builds)
            .candidates(text, lang, limit);
        describe_candidates(&snapshot, safe, &mut hits);
        Ok(hits)
    }
}

impl Snapshot {
    pub(super) fn groups(
        &self,
        catalog: &TagCatalog,
        vocabulary: &Vocabulary,
        lang: &str,
    ) -> Result<Vec<crate::library::TagGroupView>, CatalogError> {
        let groups = catalog.groups(vocabulary, lang)?;
        if catalog.revision()? != self.catalog.revision {
            return Err(Error::CursorExpired.into());
        }
        Ok(groups)
    }

    pub(super) fn resolver<'a, 'input>(
        &'a self,
        inputs: impl IntoIterator<Item = &'input SearchInput>,
        lang: &'a str,
        safe: bool,
        builtin: &BuiltinApproxTable,
        builds: &mut usize,
        load_groups: impl FnOnce(&Vocabulary) -> Result<Vec<crate::library::TagGroupView>, CatalogError>,
    ) -> Result<Resolver<'a>, CatalogError> {
        let group_ids: BTreeSet<_> = inputs
            .into_iter()
            .flat_map(|input| &input.conditions)
            .flat_map(|condition| &condition.any)
            .filter_map(|term| match term {
                TermInput::Group { id } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        let mut groups = HashMap::new();
        if !group_ids.is_empty() {
            groups.extend(
                load_groups(management_vocabulary(self, safe))?
                    .into_iter()
                    .filter(|group| group_ids.contains(group.id.as_str()))
                    .map(|group| {
                        (
                            group.id,
                            group.tags.into_iter().map(|tag| tag.tag).collect(),
                        )
                    }),
            );
        }
        // An unused preset tag can still be resolved (#484), with the same safety view.
        Ok(Resolver {
            search: self.resolve_search(safe, builtin, builds),
            snapshot: self,
            lang,
            safe,
            groups,
        })
    }
    fn candidate_search(
        &self,
        safe: bool,
        builtin: &BuiltinApproxTable,
        builds: &mut usize,
    ) -> std::sync::Arc<Search> {
        let slot = if safe {
            &self.safe_search
        } else {
            &self.full_search
        };
        if let Some(search) = cached_search(slot, builtin) {
            return search;
        }
        let search = std::sync::Arc::new(Search::new(global_vocabulary(self, safe), builtin));
        *builds += 1;
        cache_search(slot, builtin, &search);
        search
    }
    fn resolve_search(
        &self,
        safe: bool,
        builtin: &BuiltinApproxTable,
        builds: &mut usize,
    ) -> std::sync::Arc<Search> {
        let slot = if safe {
            &self.safe_resolve_search
        } else {
            &self.full_resolve_search
        };
        if let Some(search) = cached_search(slot, builtin) {
            return search;
        }
        let global = global_vocabulary(self, safe);
        let present = global
            .tags
            .iter()
            .map(|tag| tag.id.as_str())
            .collect::<BTreeSet<_>>();
        let extra = unattached_preset_tags(self)
            .into_iter()
            .filter(|tag| !present.contains(tag.id.as_str()))
            .collect::<Vec<_>>();
        let search = if extra.is_empty() {
            self.candidate_search(safe, builtin, builds)
        } else {
            let mut vocabulary = global.clone();
            vocabulary.tags.extend(extra);
            let search = std::sync::Arc::new(Search::new(&vocabulary, builtin));
            *builds += 1;
            search
        };
        cache_search(slot, builtin, &search);
        search
    }
}
fn cached_search(
    slot: &std::sync::Mutex<Option<CachedSearch>>,
    builtin: &BuiltinApproxTable,
) -> Option<std::sync::Arc<Search>> {
    let entry = slot.lock().unwrap_or_else(|e| e.into_inner()).clone()?;
    (entry.builtin == *builtin).then_some(entry.search)
}
fn cache_search(
    slot: &std::sync::Mutex<Option<CachedSearch>>,
    builtin: &BuiltinApproxTable,
    search: &std::sync::Arc<Search>,
) {
    *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(CachedSearch {
        builtin: builtin.clone(),
        search: search.clone(),
    });
}
