use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

mod store;
pub use store::{GuideError, GuideLoad, GuideStore};

#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum GuideStep {
    AddFirstLibrary,
    BrowseOrFilterImages,
    CreateSmartFolder,
    TryColorOrVisualSearch,
    PinReferenceImage,
}

impl GuideStep {
    pub const ALL: [Self; 5] = [
        Self::AddFirstLibrary,
        Self::BrowseOrFilterImages,
        Self::CreateSmartFolder,
        Self::TryColorOrVisualSearch,
        Self::PinReferenceImage,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum StepStatus {
    Pending,
    Completed,
    Skipped,
}

// Retain newer IDs and payloads across a read-modify-write cycle.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(untagged)]
enum StoredId {
    Known(GuideStep),
    Unknown(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
enum StoredStatus {
    Known(StepStatus),
    Unknown(Value),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[must_use]
pub struct GuideState {
    pub guide_version: u64,
    dismissed: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    first_run_offer: bool,
    steps: BTreeMap<StoredId, StoredStatus>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

impl Default for GuideState {
    fn default() -> Self {
        Self {
            guide_version: 1,
            dismissed: false,
            first_run_offer: false,
            steps: BTreeMap::new(),
            extra: BTreeMap::new(),
        }
    }
}

impl GuideState {
    pub fn status(&self, step: GuideStep) -> StepStatus {
        match self.steps.get(&StoredId::Known(step)) {
            Some(StoredStatus::Known(status)) => *status,
            _ => StepStatus::Pending,
        }
    }

    pub fn complete(mut self, step: GuideStep) -> Self {
        self.steps.insert(
            StoredId::Known(step),
            StoredStatus::Known(StepStatus::Completed),
        );
        self
    }

    pub fn skip(mut self, step: GuideStep) -> Self {
        if self.status(step) == StepStatus::Pending {
            self.steps.insert(
                StoredId::Known(step),
                StoredStatus::Known(StepStatus::Skipped),
            );
        }
        self
    }

    pub fn with_existing_library(self) -> Self {
        // Automatic migration must not replace a status written by a newer guide.
        if matches!(
            self.steps.get(&StoredId::Known(GuideStep::AddFirstLibrary)),
            Some(StoredStatus::Unknown(_))
        ) {
            return self;
        }
        self.skip(GuideStep::AddFirstLibrary)
    }

    pub fn dismiss(mut self) -> Self {
        self.dismissed = true;
        self
    }

    pub fn is_dismissed(&self) -> bool {
        self.dismissed
    }

    pub fn reopen(mut self) -> Self {
        self.dismissed = false;
        self
    }

    pub fn next_step(&self) -> Option<GuideStep> {
        if self.dismissed {
            return None;
        }
        GuideStep::ALL
            .into_iter()
            .find(|&step| self.status(step) == StepStatus::Pending)
    }

    pub fn completed_count(&self) -> usize {
        GuideStep::ALL
            .into_iter()
            .filter(|&step| self.status(step) == StepStatus::Completed)
            .count()
    }
}

#[derive(Debug, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum GuideAction {
    Complete { step: GuideStep },
    Skip { step: GuideStep },
    Close,
    Reopen,
}

#[derive(Debug, Serialize, TS)]
#[ts(export)]
pub struct GuideItem {
    pub step: GuideStep,
    pub status: StepStatus,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GuideView {
    pub should_open: bool,
    pub dismissed: bool,
    pub steps: Vec<GuideItem>,
}

impl GuideState {
    fn view(&self, manually_opened: bool) -> GuideView {
        GuideView {
            should_open: (self.first_run_offer || manually_opened) && self.next_step().is_some(),
            dismissed: self.is_dismissed(),
            steps: GuideStep::ALL
                .into_iter()
                .map(|step| GuideItem {
                    step,
                    status: self.status(step),
                })
                .collect(),
        }
    }
}
