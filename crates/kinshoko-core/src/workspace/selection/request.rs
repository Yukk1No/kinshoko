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

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeleteImpact {
    pub group_id: String,
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FrozenDeleteLibrary {
    pub library_id: String,
    pub count: usize,
    pub groups: Vec<DeleteImpact>,
    pub token: Option<String>,
    pub error: Option<crate::error_projection::ErrorKind>,
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FrozenDeleteToken {
    pub library_id: String,
    pub token: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_tokens_round_trip_as_uuid_strings() {
        let handle = SelectionHandle::new();
        let cursor = SelectionCursor(handle);
        let wire = serde_json::to_value(handle).unwrap();
        assert_eq!(wire.as_str().unwrap().len(), 32);
        assert_eq!(
            serde_json::from_value::<SelectionHandle>(wire.clone()).unwrap(),
            handle
        );
        assert_eq!(serde_json::to_value(cursor).unwrap(), wire);
        assert_eq!(
            serde_json::from_value::<SelectionCursor>(wire).unwrap(),
            cursor
        );
        assert!(serde_json::from_str::<SelectionHandle>(r#""broken""#).is_err());
    }
}
