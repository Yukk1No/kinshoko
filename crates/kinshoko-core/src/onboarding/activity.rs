//! Session facts survive the loss of either WebView. No image identities,
//! queries or paths cross the guide IPC boundary.
use serde::{Deserialize, Serialize};
use ts_rs::TS;
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GuideWorkspace {
    pub search: GuideSearch,
    pub selected: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum GuideSearch {
    #[default]
    Clear,
    Pending,
    Empty,
    Matched,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GuideActivity {
    pub importing: bool,
    pub added: bool,
    pub imports_finished: u32,
    pub workspace: GuideWorkspace,
    pub picked: bool,
    pub found: bool,
    pub pinned: bool,
    /// New references shown so far, so that practising the step again can tell a new pin from an old one.
    pub pins: u32,
    pub moved: bool,
    pub moves: u32,
    pub captures_finished: u32,
    pub capture: Option<CaptureResult>,
    pub shot: bool,
    pub closed: bool,
    pub reopened: bool,
}

#[derive(Default)]
pub struct Activity {
    imports: std::collections::HashSet<String>,
    references: std::collections::HashMap<String, bool>,
    view: GuideActivity,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum CaptureResult {
    Pinned,
    Copied,
    Cancelled,
}

pub enum Action<'a> {
    ImportStarted(String),
    ImportFinished(&'a str, bool),
    Workspace(GuideWorkspace),
    ReferenceCreated(String),
    Shown(&'a str),
    Dragged(&'a str),
    Removed(&'a str),
    Capture(CaptureResult),
    MainClosed,
    MainShown,
}

impl Activity {
    pub fn view(&self) -> GuideActivity {
        self.view
    }

    pub fn awaits_import(&self, id: &str) -> bool {
        self.imports.contains(id)
    }

    pub fn record(&mut self, action: Action<'_>) -> bool {
        let before = self.view;
        match action {
            Action::ImportStarted(id) => {
                self.imports.insert(id);
                self.view.importing = true;
            }
            Action::ImportFinished(id, visible) => {
                if self.imports.remove(id) {
                    self.view.importing = !self.imports.is_empty();
                    self.view.added |= visible;
                    self.view.imports_finished = self.view.imports_finished.saturating_add(1);
                }
            }
            Action::ReferenceCreated(id) => {
                self.references.insert(id, false);
            }
            Action::Shown(id) => {
                if let Some(shown) = self.references.get_mut(id) {
                    if !*shown {
                        self.view.pins = self.view.pins.saturating_add(1);
                    }
                    *shown = true;
                    self.view.pinned = true;
                }
            }
            Action::Dragged(id) => {
                if self.references.get(id) == Some(&true) {
                    self.view.moved = true;
                    self.view.moves = self.view.moves.saturating_add(1);
                }
            }
            Action::Removed(id) => {
                self.references.remove(id);
                self.view.pinned = self.references.values().any(|v| *v);
            }
            Action::Capture(result) => {
                self.view.captures_finished = self.view.captures_finished.saturating_add(1);
                self.view.capture = Some(result);
                self.view.shot |= result == CaptureResult::Pinned;
            }
            Action::Workspace(workspace) => {
                self.view.workspace = workspace;
                self.view.found |= workspace.search == GuideSearch::Matched;
                self.view.picked |= workspace.selected;
            }
            Action::MainClosed => {
                self.view.closed = true;
                self.view.workspace = GuideWorkspace::default();
            }
            Action::MainShown => {
                self.view.reopened |= self.view.closed;
                self.view.closed = false;
            }
        }
        before != self.view
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_real_close_followed_by_a_show_counts() {
        let mut session = Activity::default();
        session.record(Action::MainShown);
        session.record(Action::MainShown);
        assert!(!session.view().reopened);
        session.record(Action::MainClosed);
        assert!(session.view().closed);
        assert!(!session.view().reopened);
        session.record(Action::MainShown);
        assert!(session.view().reopened);
        assert!(!session.view().closed);
        session.record(Action::MainClosed);
        assert!(session.view().reopened);
    }
    #[test]
    fn early_capture_is_retained_across_cancel_and_copy() {
        let mut a = Activity::default();
        a.record(Action::Capture(CaptureResult::Cancelled));
        assert!(!a.view().shot);
        a.record(Action::Capture(CaptureResult::Pinned));
        a.record(Action::Capture(CaptureResult::Copied));
        assert_eq!(a.view().capture, Some(CaptureResult::Copied));
        assert!(a.view().shot);
    }
    #[test]
    fn pin_drag_must_match_a_new_reference_and_survives_later_pins() {
        let mut a = Activity::default();
        a.record(Action::ReferenceCreated("a".into()));
        a.record(Action::ReferenceCreated("b".into()));
        a.record(Action::Shown("old"));
        assert!(!a.view().pinned);
        a.record(Action::Shown("a"));
        assert!(a.view().pinned);
        a.record(Action::Dragged("other"));
        assert!(!a.view().moved);
        a.record(Action::Dragged("a"));
        a.record(Action::Removed("a"));
        assert!(!a.view().pinned);
        a.record(Action::Shown("b"));
        assert!(a.view().moved);
    }
    #[test]
    fn a_second_pin_and_drag_are_told_apart_from_the_first() {
        let mut a = Activity::default();
        a.record(Action::ReferenceCreated("a".into()));
        a.record(Action::Shown("a"));
        assert!(
            !a.record(Action::Shown("a")),
            "showing it again is not a new pin"
        );
        a.record(Action::Dragged("a"));
        a.record(Action::ReferenceCreated("b".into()));
        a.record(Action::Shown("b"));
        a.record(Action::Dragged("b"));
        a.record(Action::Dragged("old"));
        assert_eq!((a.view().pins, a.view().moves), (2, 2));
    }
    #[test]
    fn a_pick_before_search_and_a_match_before_clear_are_remembered() {
        let mut a = Activity::default();
        let input = |search, selected| Action::Workspace(GuideWorkspace { search, selected });
        a.record(input(GuideSearch::Empty, true));
        assert!(!a.view().found);
        a.record(input(GuideSearch::Matched, false));
        a.record(Action::MainClosed);
        assert!(a.view().found && a.view().picked);
        assert_eq!(a.view().workspace, GuideWorkspace::default());
    }
    #[test]
    fn unfinished_jobs_win_over_late_or_failed_receipts() {
        let mut a = Activity::default();
        a.record(Action::ImportStarted("one".into()));
        a.record(Action::ImportStarted("two".into()));
        a.record(Action::ImportFinished("one", false));
        assert!(!a.awaits_import("one") && a.awaits_import("two"));
        a.record(Action::ImportFinished("one", true));
        assert!(a.view().importing && !a.view().added);
        a.record(Action::ImportFinished("two", true));
        assert!(a.view().added && !a.view().importing);
        a.record(Action::ImportStarted("three".into()));
        a.record(Action::ImportFinished("three", false));
        assert!(a.view().added);
        assert_eq!(a.view().imports_finished, 3);
    }
    #[test]
    fn repeated_attempts_are_observable_without_sending_content() {
        let mut a = Activity::default();
        a.record(Action::Capture(CaptureResult::Cancelled));
        assert!(a.record(Action::Capture(CaptureResult::Cancelled)));
        assert_eq!(a.view().captures_finished, 2);
    }
}
