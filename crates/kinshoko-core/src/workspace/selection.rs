//! A wall selection retains its ordered image identities and their explicit display sources.
//! Session entry points acquire the visibility permit before workspace resources. Only a
//! confirmed view can expose membership, aggregates or targets.
use super::*;
use crate::session::{Grant, VisibilityPermit, WorkspaceLensError, WorkspaceSession};
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

mod deferred;
mod projection;
pub use projection::SelectionView;
mod request;
pub use request::{
    DeleteImpact, FrozenDeleteLibrary, FrozenDeleteToken, SelectionMutation, SelectionPage,
    SelectionSeed,
};
#[cfg(test)]
mod tests;

/// Opaque process-independent identity. UUIDv7 allocates time-ordered, unique handles.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(try_from = "String", into = "String")]
#[ts(export, type = "string")]
pub struct SelectionHandle(uuid::Uuid);

impl SelectionHandle {
    fn new() -> Self {
        Self(uuid::Uuid::now_v7())
    }
}

impl From<SelectionHandle> for String {
    fn from(handle: SelectionHandle) -> Self {
        handle.0.simple().to_string()
    }
}

impl TryFrom<String> for SelectionHandle {
    type Error = uuid::Error;

    fn try_from(value: String) -> Result<Self, uuid::Error> {
        uuid::Uuid::parse_str(&value).map(Self)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SelectionLibrary {
    pub library_id: String,
    /// Selected display sources, as used by the permanent-delete preview.
    pub count: usize,
    pub unavailable: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SelectionSummary {
    pub handle: SelectionHandle,
    pub revision: SelectionHandle,
    pub count: usize,
    pub libraries: Vec<SelectionLibrary>,
    /// In the all-libraries scope, every image must have exactly one source in this library.
    /// The inspector can use its explicit scope directly when browsing a particular library.
    pub sole_library: Option<String>,
    /// Selected pages that would be sealed if safe mode were enabled. Always zero in safe mode.
    pub hidden_by_safe_mode: usize,
    /// Selected individual pages belonging to multi-page wall cells, including their covers.
    pub stacked_pages: usize,
    pub multi_source_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SelectionCursor(SelectionHandle);

#[derive(Clone)]
struct Continuation {
    cursor: SelectionCursor,
    offset: u32,
    skipped: usize,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ActionChunk {
    pub targets: Vec<WorkspaceSourceTarget>,
    /// Offline display sources in this chunk, plus unprocessed selections that disappeared
    /// since the previous chunk when safe mode is off. Sealed images never contribute.
    pub skipped: usize,
    pub next: Option<SelectionCursor>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum RangeEdit {
    Replace,
    Include,
    Exclude,
}

#[derive(Clone)]
struct Leaf {
    id: Arc<str>,
    image_id: String,
    library: usize,
    deleted: bool,
    adult: bool,
    multi: bool,
    stacked: bool,
}

/// Row ends index the flat array of individual images. An image has one membership bit
/// and one byte identity shared with the lookup table, regardless of its number of copies.
#[derive(Clone)]
pub(super) struct FrozenSelection {
    browse: Option<Arc<browse::BrowseResult>>,
    handle: SelectionHandle,
    revision: SelectionHandle,
    leaves: Arc<Vec<Leaf>>,
    selected: Vec<bool>,
    row_ends: Arc<Vec<u32>>,
    by_id: Arc<HashMap<Arc<str>, u32>>,
    libraries: Vec<SelectionLibrary>,
    library_slots: HashMap<String, usize>,
    counts: Counts,
    disappeared: usize,
    continuations: VecDeque<Continuation>,
}

#[derive(Clone, Default)]
struct Counts {
    selected: usize,
    adult: usize,
    multi: usize,
    stacked: usize,
}

impl Default for FrozenSelection {
    fn default() -> Self {
        let handle = SelectionHandle::new();
        Self {
            browse: None,
            handle,
            revision: handle,
            leaves: Default::default(),
            selected: Vec::new(),
            row_ends: Default::default(),
            by_id: Default::default(),
            libraries: Vec::new(),
            library_slots: HashMap::new(),
            counts: Counts::default(),
            disappeared: 0,
            continuations: VecDeque::new(),
        }
    }
}

struct Entry {
    query: WorkspaceQuery,
    grant: Grant,
    generation: Generation,
    frozen: FrozenSelection,
}

/// WorkspaceSession serializes edits and LRU promotion with the workspace lock.
#[derive(Default)]
pub(super) struct SelectionStore(VecDeque<Entry>);

impl SelectionStore {
    const CAPACITY: usize = 16;

    fn take(&mut self, handle: SelectionHandle) -> Result<Entry, Error> {
        let position = self
            .0
            .iter()
            .position(|e| e.frozen.handle == handle)
            .ok_or(Error::CursorExpired)?;
        Ok(self
            .0
            .remove(position)
            .expect("position in selection store"))
    }

    /// 冻结时的墙带着颜色条件时，它的查找。
    fn colored(&self, handle: SelectionHandle) -> Option<WorkspaceQuery> {
        let entry = self.0.iter().find(|e| e.frozen.handle == handle)?;
        entry.query.colors.is_some().then(|| entry.query.clone())
    }

    fn put(&mut self, entry: Entry) {
        self.0.push_front(entry);
        self.0.truncate(Self::CAPACITY);
    }
}

impl WorkspaceSession {
    pub fn freeze_selection(
        &self,
        grant: Grant,
        query: &WorkspaceQuery,
    ) -> Result<SelectionHandle, WorkspaceLensError> {
        self.freeze_selection_from(grant, query, SelectionSeed::All)
            .map(|summary| summary.handle)
    }

    pub fn freeze_selection_from(
        &self,
        grant: Grant,
        query: &WorkspaceQuery,
        seed: SelectionSeed,
    ) -> Result<SelectionSummary, WorkspaceLensError> {
        self.prepare_colors(grant.on(), query)?;
        VisibilityPermit::commit_with(
            self,
            grant,
            || {
                let (mut frozen, generation, version) =
                    self.with_workspace_resources(|ws, device, catalog| {
                        let snapshot = ws.snapshot(device, catalog)?;
                        ws.freeze_rows(device, catalog, query, grant.on(), &snapshot)
                    })?;
                frozen.seed(seed).map_err(CatalogError::from)?;
                Ok((frozen, generation, version))
            },
            |_, (mut frozen, generation, version)| {
                self.with_workspace_resources(|ws, device, catalog| {
                    let snapshot = ws.snapshot(device, catalog)?;
                    if self.safe_mode().current().scope != snapshot.scope {
                        return Err(Error::LensChanged.into());
                    }
                    if snapshot.generation != generation {
                        return Err(Error::CursorExpired.into());
                    }
                    let summary = frozen.view().summary();
                    ws.selections.put(Entry {
                        query: WorkspaceQuery {
                            cursor: None,
                            known_placeholders: vec![],
                            palette_version: version,
                            ..query.clone()
                        },
                        grant,
                        generation,
                        frozen,
                    });
                    Ok(summary)
                })
            },
        )
    }

    /// Read or edit under the current grant. A stale grant fails even after an off/on/off cycle.
    pub fn with_frozen_selection<T>(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        f: impl FnOnce(&mut SelectionView<'_>) -> Result<T, Error>,
    ) -> Result<T, WorkspaceLensError> {
        let permit = self.visibility();
        self.with_permitted_selection(&permit, grant, handle, |view, _| f(view))
    }

    /// Apply explicit source inclusions from a later wall read, including images outside
    /// the frozen query. New leaves follow the original rows in inclusion order.
    pub fn edit_frozen_selection(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        excluded: &[&str],
        included: &[WorkspaceSourceTarget],
    ) -> Result<SelectionSummary, WorkspaceLensError> {
        let permit = self.visibility();
        self.with_permitted_selection(&permit, grant, handle, |view, snapshot| {
            view.edit_sources(snapshot, grant.on(), excluded, included)?;
            Ok(view.summary())
        })
    }

    fn with_permitted_selection<T>(
        &self,
        permit: &VisibilityPermit<'_>,
        grant: Grant,
        handle: SelectionHandle,
        f: impl FnOnce(&mut SelectionView<'_>, &Snapshot) -> Result<T, Error>,
    ) -> Result<T, WorkspaceLensError> {
        permit.confirm(&grant)?;
        self.with_workspace_resources(|ws, device, catalog| {
            let snapshot = ws.snapshot(device, catalog)?;
            if self.safe_mode().current().scope != snapshot.scope {
                return Err(Error::LensChanged.into());
            }
            let mut entry = ws.selections.take(handle)?;
            let result = if permit.confirm(&entry.grant).is_err() {
                Err(Error::LensChanged)
            } else {
                if snapshot.generation != entry.generation {
                    entry.frozen.refresh(&snapshot, grant.on());
                    entry.generation = snapshot.generation.clone();
                }
                f(&mut entry.frozen.view(), &snapshot)
            };
            ws.selections.put(entry);
            Ok(result?)
        })
    }

    /// Consume the old handle. Keeping issues a fresh handle containing only surviving pages.
    /// A delayed request carrying the old handle cannot undo the transition.
    pub fn reproject_on_safe_mode(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        keep: bool,
    ) -> Result<Option<SelectionHandle>, WorkspaceLensError> {
        if keep {
            self.reproject_selection(grant, handle)
                .map(|s| Some(s.handle))
        } else {
            self.release_selection(grant, handle).map(|()| None)
        }
    }

    pub fn release_selection(
        &self,
        grant: Grant,
        handle: SelectionHandle,
    ) -> Result<(), WorkspaceLensError> {
        let permit = self.visibility();
        permit.confirm(&grant)?;
        self.with_workspace_resources(|ws, _, _| {
            ws.selections.take(handle)?;
            Ok(())
        })
    }

    fn reproject_selection(
        &self,
        grant: Grant,
        handle: SelectionHandle,
    ) -> Result<SelectionSummary, WorkspaceLensError> {
        // 换了安全模式，这面墙上会有没查过色卡的图；读缓存要在进门之前。
        let colored =
            self.with_workspace_resources(|ws, _, _| Ok(ws.selections.colored(handle)))?;
        if let Some(query) = colored {
            self.prepare_colors(grant.on(), &query)?;
        }
        let permit = self.visibility();
        permit.confirm(&grant)?;
        self.with_workspace_resources(|ws, device, catalog| {
            let snapshot = ws.snapshot(device, catalog)?;
            if self.safe_mode().current().scope != snapshot.scope {
                return Err(Error::LensChanged.into());
            }
            let mut entry = ws.selections.take(handle)?;
            let (matched, ..) =
                match ws.freeze_rows(device, catalog, &entry.query, grant.on(), &snapshot) {
                    Ok(rows) => rows,
                    Err(e) => {
                        ws.selections.put(entry);
                        return Err(e);
                    }
                };
            entry.frozen.refresh(&snapshot, grant.on());
            for i in 0..entry.frozen.leaves.len() {
                if entry.frozen.selected[i] && !matched.contains(&entry.frozen.leaves[i].id) {
                    entry.frozen.set(i, false);
                }
            }
            let next = SelectionHandle::new();
            entry.frozen.revision = next;
            entry.frozen.continuations.clear();
            entry.frozen.handle = next;
            entry.grant = grant;
            entry.generation = snapshot.generation.clone();
            let summary = entry.frozen.view().summary();
            ws.selections.put(entry);
            Ok(summary)
        })
    }

    /// Recheck generation, byte identity, availability and the all-source veto, then deliver
    /// one chunk under the same permit, after releasing registry/catalog/workspace locks.
    pub fn resolve_for_action<T>(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        cursor: Option<SelectionCursor>,
        limit: usize,
        apply: impl FnOnce(ActionChunk) -> T,
    ) -> Result<T, WorkspaceLensError> {
        self.resolve_action_in(grant, handle, cursor, limit, None, apply)
    }

    pub fn resolve_action_in<T>(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        cursor: Option<SelectionCursor>,
        limit: usize,
        library_id: Option<&str>,
        apply: impl FnOnce(ActionChunk) -> T,
    ) -> Result<T, WorkspaceLensError> {
        let permit = self.visibility();
        let chunk =
            self.with_permitted_selection(
                &permit,
                grant,
                handle,
                |view, snapshot| match library_id {
                    Some(id) => view.project_chunk(cursor, limit, Some((snapshot, id))),
                    None => view.chunk(cursor, limit),
                },
            )?;
        Ok(apply(chunk))
    }
}
