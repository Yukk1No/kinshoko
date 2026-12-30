//! 工作区查找索引：候选与条件解析分别按安全视角和内置近似表缓存；没有未挂接预置标签时共享同一份构建。
use super::*;
use crate::search::TermInput;
use std::collections::HashMap;
use std::sync::Arc;

type ManagementIndex<'a> = std::cell::OnceCell<HashMap<&'a str, &'a VocabularyTag>>;

fn management_tag<'a>(
    tags: &'a [VocabularyTag],
    index: &ManagementIndex<'a>,
    id: &str,
) -> Option<&'a VocabularyTag> {
    if tags.len() < 64 {
        return tags.iter().find(|tag| tag.id == id);
    }
    index
        .get_or_init(|| {
            let mut first = HashMap::with_capacity(tags.len());
            for tag in tags {
                first.entry(tag.id.as_str()).or_insert(tag);
            }
            first
        })
        .get(id)
        .copied()
}

pub(super) struct Resolver<'a> {
    fallback: ManagementIndex<'a>,
    search: Arc<Search>,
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
                let tags = &management_vocabulary(self.snapshot, self.safe).tags;
                management_tag(tags, &self.fallback, id).map(|tag| {
                    display_label(id, tag.namespace, &tag.names, &tag.external, self.lang)
                })
            },
            &self.groups,
            now,
        )
    }
}

impl ConditionTree {
    // Free searches require a unique owner. Saved inputs have already been
    // validated against their own library in the read transaction.
    pub(super) fn with_folder_owners<'a>(
        mut self,
        owner: impl Fn(&str) -> Option<&'a str>,
    ) -> Self {
        for condition in &mut self.conditions {
            condition.any.retain_mut(|term| {
                if let Term::Folder { id, library_id } = term {
                    *library_id = owner(id).map(str::to_owned);
                    return library_id.is_some();
                }
                true
            });
        }
        self
    }
}

#[derive(Clone)]
pub(super) struct CachedSearch {
    builtin: BuiltinApproxTable,
    search: Arc<Search>,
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
        let tree = resolver.resolve(input, None);
        let terms = || input.conditions.iter().flat_map(|condition| &condition.any);
        let folder_ids: BTreeSet<_> = terms()
            .filter_map(|term| match term {
                TermInput::Folder { id } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        if let Some(&first) = folder_ids.first() {
            let ids = serde_json::to_string(&folder_ids).map_err(Error::SmartFolderQuery)?;
            let mut owners = BTreeMap::new();
            for provider in &snapshot.providers {
                if provider.registration.unavailable.is_some() {
                    continue;
                }
                let registered = &provider.registration.library;
                let library = self.provider(device, registered)?;
                let found = if folder_ids.len() == 1 {
                    library
                        .has_search_folder(first)?
                        .then(|| first.to_owned())
                        .into_iter()
                        .collect()
                } else {
                    library.search_folders(&ids)?
                };
                for id in found {
                    // A bare folder ID shared by copies of a library is ambiguous.
                    owners
                        .entry(id)
                        .and_modify(|owner| *owner = None)
                        .or_insert(Some(registered.id.as_str()));
                }
                if library.provider_revision()? != (provider.list, provider.revision) {
                    return Err(Error::CursorExpired.into());
                }
            }
            return Ok(tree.with_folder_owners(|id| owners.get(id).copied().flatten()));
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
            .search(
                SearchUse::Candidates,
                safe,
                builtin,
                &mut self.search_builds,
            )
            .candidates(text, lang, limit);
        describe_candidates(&snapshot, safe, &mut hits);
        Ok(hits)
    }
}

enum SearchUse {
    Candidates,
    Resolve,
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
            fallback: ManagementIndex::new(),
            search: self.search(SearchUse::Resolve, safe, builtin, builds),
            snapshot: self,
            lang,
            safe,
            groups,
        })
    }
    fn search(
        &self,
        purpose: SearchUse,
        safe: bool,
        builtin: &BuiltinApproxTable,
        builds: &mut usize,
    ) -> Arc<Search> {
        use SearchUse::*;
        let slot = match (&purpose, safe) {
            (Candidates, true) => &self.safe_search,
            (Candidates, false) => &self.full_search,
            (Resolve, true) => &self.safe_resolve_search,
            (Resolve, false) => &self.full_resolve_search,
        };
        // Release the lock before consulting the candidate cache on a miss.
        let cached = slot.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(entry) = cached
            && entry.builtin == *builtin
        {
            return entry.search;
        }
        let global = global_vocabulary(self, safe);
        let mut build = |vocabulary: &Vocabulary| {
            *builds += 1;
            Arc::new(Search::new(vocabulary, builtin))
        };
        let search = match purpose {
            Candidates => build(global),
            Resolve => {
                let mut extra = unattached_preset_tags(self);
                if !extra.is_empty() {
                    let present: BTreeSet<_> = global.tags.iter().map(|tag| &tag.id).collect();
                    extra.retain(|tag| !present.contains(&tag.id));
                }
                if extra.is_empty() {
                    self.search(Candidates, safe, builtin, builds)
                } else {
                    let mut vocabulary = global.clone();
                    vocabulary.tags.extend(extra);
                    build(&vocabulary)
                }
            }
        };
        *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(CachedSearch {
            builtin: builtin.clone(),
            search: search.clone(),
        });
        search
    }
}

#[test]
fn batch_folder_lookup_keeps_duplicates_but_drops_missing_and_ambiguous_ids() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let mut device = DeviceLibraries::open(root).unwrap();
    for i in 0..8 {
        let path = root.join(format!("library-{i}"));
        device.create(&path, &format!("Library {i}")).unwrap();
        Connection::open(path.join("library.sqlite")).unwrap().execute(
            "INSERT INTO folder(id,name,ord,created_at) VALUES (?1,'local',0,0),('8','shared',1,0)",
            [i.to_string()],
        ).unwrap();
    }
    let mut workspace = Workspace::open(root).unwrap();
    let mut catalog = TagCatalog::open(root).unwrap();
    let input = SearchInput {
        conditions: vec![crate::search::ConditionInput {
            any: (0..100)
                .chain([0, 8])
                .map(|i| TermInput::Folder { id: i.to_string() })
                .collect(),
            negate: true,
        }],
        exact: false,
    };
    let tree = workspace
        .resolve(
            &device,
            &mut catalog,
            &input,
            "en",
            false,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    let group = &tree.conditions[0];
    assert!(group.negate);
    assert_eq!(group.any.len(), 9);
    for (term, i) in group.any.iter().zip((0..8).chain([0])) {
        let Term::Folder {
            id,
            library_id: Some(owner),
        } = term
        else {
            panic!()
        };
        assert_eq!(id, &i.to_string());
        assert_eq!(
            device
                .libraries()
                .iter()
                .find(|l| l.id == *owner)
                .unwrap()
                .root,
            root.join(format!("library-{i}"))
        );
    }
    for registered in device.libraries() {
        let reader = workspace.provider(&device, registered).unwrap();
        assert_eq!(reader.folder_lookup_runs(), 1);
    }
}

#[test]
fn management_lookup_keeps_the_first_match_in_large_and_small_vocabularies() {
    let tag = |i: usize| VocabularyTag {
        id: i.to_string(),
        namespace: crate::library::TagNamespace::General,
        names: vec![],
        aliases: vec![],
        external: vec![],
        count: i as u32,
        source_names: vec![],
    };
    for size in [4, 1024] {
        let mut tags: Vec<_> = (0..size).map(tag).collect();
        let last = (size - 1).to_string();
        tags.push(VocabularyTag {
            id: last.clone(),
            ..tag(0)
        });
        let index = std::cell::OnceCell::new();
        assert_eq!(management_tag(&tags, &index, &last), Some(&tags[size - 1]));
        assert_eq!(management_tag(&tags, &index, "missing"), None);
        assert_eq!(index.get().is_some(), size == 1024);
    }
}
