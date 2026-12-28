//! Saved conditions are resolved against the same snapshot as ordinary search.

use super::*;
use crate::library::{Library, ScopePlans, SmartFolder, SmartFolderReferenceKind};
use crate::search::TermInput;
use crate::session::{WorkspaceLensError, WorkspaceSession};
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

struct PendingCounts {
    snapshot: Arc<Snapshot>,
    proof: SmartFolderRead,
    key: CountsKey,
    now: ZonedDateTime,
    cached: Option<Vec<SmartFolderCount>>,
    builtin: BuiltinApproxTable,
    builds: usize,
}

impl WorkspaceSession {
    /// Keep the original visibility generation across both resource visits.
    /// Neither the folder reads nor the membership scans use the wall's reader.
    pub fn smart_folder_counts(
        &self,
        library_id: &str,
        safe: bool,
    ) -> Result<Vec<SmartFolderCount>, WorkspaceLensError> {
        let lens = self.safe_mode().lens_expecting(safe)?;
        let mut pending =
            self.with_workspace_resources(|w, d, c| w.prepare_counts(d, c, library_id, safe))?;
        let values = pending.compute(|snapshot, vocabulary, lang| {
            self.with_catalog(|c| snapshot.groups(c, vocabulary, lang))
        })?;
        let result = self.with_workspace_resources(|w, d, c| pending.finish(w, d, c, values))?;
        lens.confirm(self.safe_mode())?;
        Ok(result)
    }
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
        let (folders, plans) = library.smart_folders_in_catalog(&snapshot.catalog, Some(id))?;
        let by_id = folders_by_id(&folders);
        let saved = plans.chain(id)?;
        let inputs: Vec<_> = saved
            .into_iter()
            .map(|id| live_input(by_id[id], &plans))
            .collect();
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
        let mut pending = self.prepare_counts(device, catalog, library_id, safe)?;
        let values = pending
            .compute(|snapshot, vocabulary, lang| snapshot.groups(catalog, vocabulary, lang))?;
        pending.finish(self, device, catalog, values)
    }

    fn prepare_counts(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        safe: bool,
    ) -> Result<PendingCounts, CatalogError> {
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
            .find(|entry| reader.ptr_eq(&entry.reader) && entry.key == key)
            .map(|entry| entry.values.clone());
        Ok(PendingCounts {
            snapshot,
            proof,
            key,
            now,
            cached,
            builtin: self.smart_folders.builtin(),
            builds: 0,
        })
    }
}

impl PendingCounts {
    fn finish(
        self,
        workspace: &mut Workspace,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        values: Vec<SmartFolderCount>,
    ) -> Result<Vec<SmartFolderCount>, CatalogError> {
        workspace.search_builds += self.builds;
        let snapshot = workspace.snapshot(device, catalog)?;
        let id = self.proof.library.info().id;
        if snapshot.status.revision != self.key.workspace {
            return Err(Error::CursorExpired.into());
        }
        // data_version is local to a connection. A reconnect can preserve the
        // workspace revision while replacing the provider behind this ID.
        let registration = &snapshot.addressed_provider(&id)?.registration.library;
        if !workspace
            .gate
            .held(registration)
            .is_some_and(|current| Arc::ptr_eq(&current, &self.proof.library))
        {
            return Err(Error::CursorExpired.into());
        }
        self.proof.confirm()?;
        if self.cached.is_none() {
            let reader = Arc::downgrade(&self.proof.library);
            let counts = &mut workspace.smart_folders.counts;
            counts.retain(|entry| !reader.ptr_eq(&entry.reader));
            counts.push_front(Counts {
                reader,
                key: self.key,
                values: values.clone(),
            });
            counts.truncate(8);
        }
        Ok(values)
    }

    fn compute(
        &mut self,
        groups: impl FnOnce(
            &Snapshot,
            &Vocabulary,
            &str,
        ) -> Result<Vec<crate::library::TagGroupView>, CatalogError>,
    ) -> Result<Vec<SmartFolderCount>, CatalogError> {
        if let Some(values) = &mut self.cached {
            return Ok(std::mem::take(values));
        }
        let snapshot = &self.snapshot;
        let key = &self.key;
        let library_id = &self.proof.library.info().id;
        let provider = snapshot.addressed_provider(library_id)?;
        let library = DeviceLibraries::read_registered(&provider.registration.library)?;
        let (folders, plans) = library.smart_folders_in_catalog(&snapshot.catalog, None)?;
        if folders.is_empty() {
            return Ok(Vec::new());
        }
        let inputs: Vec<_> = folders
            .iter()
            .map(|folder| live_input(folder, &plans))
            .collect();
        let resolver = snapshot.resolver(
            &inputs,
            key.day.lang,
            key.safe,
            &self.builtin,
            &mut self.builds,
            |vocabulary| groups(snapshot, vocabulary, key.day.lang),
        )?;
        let now = &self.now;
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
        folders
            .iter()
            .map(|folder| {
                let conditions = plans
                    .chain(&folder.id)?
                    .into_iter()
                    .flat_map(|ancestor| trees[ancestor].conditions.iter().cloned())
                    .collect();
                let tree = ConditionTree { conditions };
                let count = if tree.conditions.is_empty() {
                    all
                } else {
                    let local = snapshot.conditions_for(&tree, library_id, key.safe);
                    #[cfg(test)]
                    tests::before_match();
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

fn live_input(folder: &SmartFolder, plans: &ScopePlans) -> SearchInput {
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
    if let Some(condition) = plans.restriction(&folder.id) {
        input.conditions.insert(0, condition);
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
