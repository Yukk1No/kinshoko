use super::*;

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum SelectionSeed {
    All,
    Ids { ids: Vec<String> },
    Range { anchor: usize, target: usize },
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum SelectionMutation {
    Sources {
        excluded: Vec<String>,
        included: Vec<WorkspaceSourceTarget>,
    },
    Range {
        revision: SelectionHandle,
        anchor: usize,
        target: usize,
        edit: RangeEdit,
    },
    Reproject,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SelectionPage {
    pub summary: SelectionSummary,
    pub ids: Vec<bool>,
    pub rows: Vec<bool>,
}

fn refs(ids: &[String]) -> Vec<&str> {
    ids.iter().map(String::as_str).collect()
}

impl FrozenSelection {
    pub(super) fn seed(&mut self, seed: SelectionSeed) -> Result<(), Error> {
        match seed {
            SelectionSeed::All => {}
            SelectionSeed::Ids { ids } => {
                self.selected.fill(false);
                self.counts = Counts::default();
                for library in &mut self.libraries {
                    library.count = 0;
                }
                self.view().apply_delta(&[], &refs(&ids));
            }
            SelectionSeed::Range { anchor, target } => {
                let revision = self.revision;
                self.view()
                    .range(revision, anchor, target, RangeEdit::Replace)?;
            }
        }
        Ok(())
    }
}

impl WorkspaceSession {
    pub fn mutate_selection(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        mutation: SelectionMutation,
    ) -> Result<SelectionSummary, WorkspaceLensError> {
        match mutation {
            SelectionMutation::Sources { excluded, included } => {
                self.edit_frozen_selection(grant, handle, &refs(&excluded), &included)
            }
            SelectionMutation::Range {
                revision,
                anchor,
                target,
                edit,
            } => self.with_frozen_selection(grant, handle, |view| {
                view.range(revision, anchor, target, edit)?;
                Ok(view.summary())
            }),
            SelectionMutation::Reproject => self.reproject_selection(grant, handle),
        }
    }

    pub fn selection_page(
        &self,
        grant: Grant,
        handle: SelectionHandle,
        ids: &[String],
        rows: &[usize],
    ) -> Result<SelectionPage, WorkspaceLensError> {
        self.with_frozen_selection(grant, handle, |view| {
            Ok(SelectionPage {
                summary: view.summary(),
                ids: view.contains_ids(&refs(ids)),
                rows: view.contains_rows(rows),
            })
        })
    }
}
