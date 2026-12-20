//! Saved conditions are resolved against the same snapshot as ordinary search.

use super::*;
use crate::library::{Library, SmartFolder, SmartFolderReferenceKind};
use crate::search::TermInput;
use jiff::ZonedDateTime;
use std::collections::VecDeque;
use std::sync::{Arc, OnceLock, Weak};

pub(super) struct SmartFolderState {
    builtin: Option<BuiltinApproxTable>,
    now: fn() -> ZonedDateTime,
    counts: VecDeque<Counts>,
}

impl Default for SmartFolderState {
    fn default() -> Self {
        Self {
            builtin: None,
            now: ZonedDateTime::now,
            counts: VecDeque::new(),
        }
    }
}

impl SmartFolderState {
    fn builtin(&self) -> BuiltinApproxTable {
        static BUNDLED: OnceLock<BuiltinApproxTable> = OnceLock::new();
        self.builtin
            .as_ref()
            .unwrap_or_else(|| BUNDLED.get_or_init(BuiltinApproxTable::bundled))
            .clone()
    }
}

#[derive(PartialEq, Eq, Serialize)]
pub(super) struct SearchDay {
    date: String,
    zone: String,
    lang: &'static str,
}

impl SearchDay {
    fn current(now: &ZonedDateTime) -> Self {
        Self {
            date: now.date().to_string(),
            zone: now
                .time_zone()
                .iana_name()
                .map_or_else(|| now.offset().to_string(), str::to_owned),
            lang: crate::interface_lang::current(),
        }
    }
}

pub(super) struct SmartFolderRead {
    library: Arc<Library>,
    version: i64,
}

impl SmartFolderRead {
    pub(super) fn confirm(&self) -> Result<(), CatalogError> {
        if self.library.provider_data_version()? != self.version {
            return Err(Error::CursorExpired.into());
        }
        Ok(())
    }
}

#[derive(PartialEq, Eq)]
struct CountsKey {
    // Covers registered providers, catalog (including groups and personal
    // approximation), safety range and the live inventories used for sealing.
    workspace: String,
    // Covers the saved queries, folder edits and membership facts even when
    // they do not advance the ordinary wall's list or vocabulary revision.
    content: i64,
    safe: bool,
    day: SearchDay,
}

struct Counts {
    reader: Weak<Library>,
    key: CountsKey,
    values: Vec<SmartFolderCount>,
}

impl Workspace {
    pub(crate) fn use_smart_folder_approx(&mut self, builtin: BuiltinApproxTable) {
        self.smart_folders.builtin = Some(builtin);
        self.smart_folders.counts.clear();
    }

    pub(super) fn smart_folder_query(
        &mut self,
        snapshot: &Snapshot,
        catalog: &TagCatalog,
        library: Arc<Library>,
        id: &str,
        query: &WorkspaceQuery,
        safe: bool,
    ) -> Result<(WorkspaceQuery, SmartFolderRead, SearchDay), CatalogError> {
        let version = library.provider_data_version()?;
        let folders = library.smart_folders_in_catalog(&snapshot.catalog)?;
        let by_id = folders_by_id(&folders);
        let saved = lineage(&by_id, id)?;
        let inputs: Vec<_> = saved.into_iter().map(live_input).collect();
        let now = (self.smart_folders.now)();
        let day = SearchDay::current(&now);
        let builtin = self.smart_folders.builtin();
        let resolver = self.resolver(snapshot, catalog, &inputs, day.lang, safe, &builtin)?;
        let library_id = &library.info().id;
        let mut effective = query.clone();
        let mut conditions = Vec::new();
        for input in &inputs {
            conditions
                .extend(local_folders(resolver.resolve(input, Some(&now)), library_id).conditions);
        }
        conditions.append(&mut effective.conditions.conditions);
        effective.conditions = ConditionTree { conditions };
        Ok((effective, SmartFolderRead { library, version }, day))
    }

    /// Independently fetch counts for one expanded library. A count is of live,
    /// visible images in the saved query, before collapsing image sets.
    pub fn smart_folder_counts(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        safe: bool,
    ) -> Result<Vec<SmartFolderCount>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let provider = snapshot.addressed_provider(library_id)?;
        let library = self.provider(device, &provider.registration.library)?;
        let proof = SmartFolderRead {
            version: library.provider_data_version()?,
            library,
        };
        let now = (self.smart_folders.now)();
        let key = CountsKey {
            workspace: snapshot.status.revision.clone(),
            content: proof.version,
            safe,
            day: SearchDay::current(&now),
        };
        let reader = Arc::downgrade(&proof.library);
        let cached = self
            .smart_folders
            .counts
            .iter()
            .find(|entry| reader.ptr_eq(&entry.reader) && entry.key == key);
        let hit = cached.is_some();
        let values = if let Some(entry) = cached {
            entry.values.clone()
        } else {
            self.count_smart_folders(&snapshot, provider, catalog, &proof.library, &now, &key)?
        };
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        proof.confirm()?;
        if !hit {
            self.smart_folders
                .counts
                .retain(|entry| !reader.ptr_eq(&entry.reader));
            self.smart_folders.counts.push_front(Counts {
                reader,
                key,
                values: values.clone(),
            });
            self.smart_folders.counts.truncate(8);
        }
        Ok(values)
    }

    fn count_smart_folders(
        &mut self,
        snapshot: &Snapshot,
        provider: &Provider,
        catalog: &TagCatalog,
        library: &Library,
        now: &ZonedDateTime,
        key: &CountsKey,
    ) -> Result<Vec<SmartFolderCount>, CatalogError> {
        let folders = library.smart_folders_in_catalog(&snapshot.catalog)?;
        if folders.is_empty() {
            return Ok(Vec::new());
        }
        let inputs: Vec<_> = folders.iter().map(live_input).collect();
        let builtin = self.smart_folders.builtin();
        let resolver =
            self.resolver(snapshot, catalog, &inputs, key.day.lang, key.safe, &builtin)?;
        let library_id = &library.info().id;
        let trees: BTreeMap<_, _> = folders
            .iter()
            .zip(&inputs)
            .map(|(folder, input)| {
                (
                    folder.id.as_str(),
                    local_folders(resolver.resolve(input, Some(now)), library_id),
                )
            })
            .collect();
        let mut sealed = Vec::new();
        let mut all = 0;
        for image in provider.images.iter().filter(|image| !image.deleted) {
            if key.safe && snapshot.adult.contains(&image.sha256) {
                sealed.push(&image.id);
            } else {
                all += 1;
            }
        }
        let by_id = folders_by_id(&folders);
        folders
            .iter()
            .map(|folder| {
                let conditions = lineage(&by_id, &folder.id)?
                    .into_iter()
                    .flat_map(|ancestor| trees[ancestor.id.as_str()].conditions.iter().cloned())
                    .collect();
                let tree = ConditionTree { conditions };
                let count = if tree.conditions.is_empty() {
                    all
                } else {
                    let local = snapshot.conditions_for(&tree, library_id, key.safe);
                    let matches = library.tracked_matches(&BrowseScope::All, &local)?;
                    matches.ids.len() - sealed.iter().filter(|id| matches.ids.contains(id)).count()
                };
                Ok(SmartFolderCount {
                    id: folder.id.clone(),
                    count: count as u32,
                })
            })
            .collect()
    }
}

fn folders_by_id(folders: &[SmartFolder]) -> BTreeMap<&str, &SmartFolder> {
    folders
        .iter()
        .map(|folder| (folder.id.as_str(), folder))
        .collect()
}

fn lineage<'a>(
    folders: &BTreeMap<&str, &'a SmartFolder>,
    id: &str,
) -> Result<Vec<&'a SmartFolder>, Error> {
    let mut path = Vec::new();
    let mut at = Some(id);
    while let Some(id) = at {
        if path.len() == folders.len() && !path.is_empty() {
            return Err(Error::SmartFolderCycle);
        }
        let folder = *folders.get(id).ok_or(Error::UnknownSmartFolder)?;
        path.push(folder);
        at = folder.parent_id.as_deref();
    }
    path.reverse();
    Ok(path)
}

fn live_input(folder: &SmartFolder) -> SearchInput {
    let mut input = folder.query.clone();
    for (condition, group) in input.conditions.iter_mut().enumerate() {
        let mut term = 0;
        group.any.retain_mut(|item| {
            let missing = || {
                folder
                    .invalid_references
                    .iter()
                    .filter(|r| r.condition == condition && r.term == term)
            };
            let lost_term = missing().any(|r| r.kind != SmartFolderReferenceKind::DismissedTag);
            if let TermInput::Tag { dismissed, .. } | TermInput::Text { dismissed, .. } = item {
                dismissed.retain(|id| {
                    !missing()
                        .any(|r| r.kind == SmartFolderReferenceKind::DismissedTag && r.id == *id)
                });
            }
            term += 1;
            !lost_term
        });
    }
    // Prepend only after removing invalid terms, whose indices refer to the saved input.
    if let Some(id) = &folder.folder_id {
        input.conditions.insert(
            0,
            crate::search::ConditionInput {
                any: vec![TermInput::Folder { id: id.clone() }],
                negate: false,
            },
        );
    }
    input
}

/// Saved folder references were validated against this library in their read transaction.
fn local_folders(mut tree: ConditionTree, library: &str) -> ConditionTree {
    for term in tree
        .conditions
        .iter_mut()
        .flat_map(|condition| &mut condition.any)
    {
        if let Term::Folder { library_id, .. } = term {
            *library_id = Some(library.to_owned());
        }
    }
    tree
}

#[cfg(test)]
mod tests;
