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
                self.materialize();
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
    pub sample_ids: Vec<String>,
    pub groups: Vec<DeleteImpact>,
    pub token: Option<String>,
    #[ts(as = "Option<crate::error_projection::ErrorKind>")]
    pub error: Option<crate::error_projection::Failure>,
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

    use super::super::tests::Fixture;

    #[test]
    fn seeded_selections_keep_the_handle_across_edits_and_report_page_membership() {
        let f = Fixture::new();
        let library = f.library("a");
        for red in 1..=4 {
            f.import(&library, red);
        }
        let s = &f.session;
        let grant = s.grant();
        let query = Fixture::query();
        let range = s
            .freeze_selection_from(
                grant,
                &query,
                SelectionSeed::Range {
                    anchor: 2,
                    target: 1,
                },
            )
            .unwrap();
        assert_eq!(range.count, 2);
        let id = s
            .resolve_for_action(grant, range.handle, None, 1, |c| {
                c.targets[0].content_id.clone()
            })
            .unwrap();
        let one = s
            .freeze_selection_from(
                grant,
                &query,
                SelectionSeed::Ids {
                    ids: vec![id.clone()],
                },
            )
            .unwrap();
        assert_eq!(one.count, 1);
        let replaced = s
            .mutate_selection(
                grant,
                one.handle,
                SelectionMutation::Range {
                    revision: one.revision,
                    anchor: 0,
                    target: 3,
                    edit: RangeEdit::Replace,
                },
            )
            .unwrap();
        assert_eq!((replaced.handle, replaced.count), (one.handle, 4));
        let removed = s
            .mutate_selection(
                grant,
                one.handle,
                SelectionMutation::Sources {
                    excluded: vec![id.clone()],
                    included: vec![],
                },
            )
            .unwrap();
        let page = s.selection_page(grant, one.handle, &[id], &[0, 3]).unwrap();
        assert_eq!(page.summary, removed);
        assert_eq!(page.ids, [false]);
        assert_eq!(page.rows, [true, true]);
        let kept = s
            .mutate_selection(grant, one.handle, SelectionMutation::Reproject)
            .unwrap();
        assert_ne!(kept.handle, one.handle);
        assert_eq!(kept.count, 3);
        assert!(matches!(
            s.selection_page(grant, one.handle, &[], &[]),
            Err(WorkspaceLensError::CursorExpired)
        ));
    }

    #[test]
    fn select_all_and_first_action_borrow_the_confirmed_browse_order() {
        let f = Fixture::new();
        let lib = f.library("photos");
        f.import(&lib, 1);
        f.import(&lib, 2);
        let grant = f.session.grant();
        let selection = f
            .session
            .freeze_selection(grant, &Fixture::query())
            .unwrap();
        let page = f
            .session
            .resolve_for_action(grant, selection, None, 1, |c| c)
            .unwrap();
        assert_eq!(page.targets.len(), 1);
        assert!(page.next.is_some());
        f.session
            .with_frozen_selection(grant, selection, |v| {
                assert_eq!(v.summary().count, 2);
                assert_eq!(v.contains_ids(&[&page.targets[0].content_id]), [true]);
                assert!(v.0.browse.is_some());
                assert!(v.0.leaves.is_empty());
                assert!(v.0.selected.is_empty());
                Ok(())
            })
            .unwrap();
    }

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
