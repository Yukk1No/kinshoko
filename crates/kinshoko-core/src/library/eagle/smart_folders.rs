//! Convert saved Eagle metadata at the explicit, feature-gated command boundary.

mod rules;
mod storage;

use crate::library::{Error, Library};
use jiff::tz::TimeZone;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EagleSmartFolderReport {
    pub source_id: String,
    pub external_id: String,
    pub smart_folder_id: String,
    pub name: String,
    pub source_deleted: bool,
    pub issues: Vec<EagleSmartFolderRuleIssue>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EagleSmartFolderRuleIssue {
    /// Position in Eagle's conditions and rules arrays, before removing anything.
    pub group: usize,
    pub rule: usize,
    pub loss: EagleSmartFolderRuleLoss,
    pub reason: EagleSmartFolderRuleReason,
    /// Original rule fields, including values on rules that cannot be converted.
    #[ts(type = "unknown")]
    pub raw: Value,
}

impl EagleSmartFolderRuleIssue {
    fn new(
        group: usize,
        rule: usize,
        raw: &Value,
        loss: EagleSmartFolderRuleLoss,
        reason: EagleSmartFolderRuleReason,
    ) -> Self {
        Self {
            group,
            rule,
            loss,
            reason,
            raw: rule_data(raw),
        }
    }
}

fn rule_data(raw: &Value) -> Value {
    let mut raw = raw.clone();
    if let Some(fields) = raw.as_object_mut() {
        fields.remove("$$hashKey");
        fields.remove("import");
    }
    raw
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum EagleSmartFolderRuleLoss {
    ChangedScope,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum EagleSmartFolderRuleReason {
    IncludesDescendants,
    SubstringInsteadOfPrefix,
    SearchesOtherFields,
    UsesCreationTime,
    InvalidValue,
    AmbiguousTag,
    MissingFolder,
    UnsupportedGroup,
    UnsupportedRule,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Metadata {
    smart_folders: Option<Vec<Node>>,
}

#[derive(Deserialize)]
struct Node {
    id: String,
    name: String,
    #[serde(default)]
    children: Vec<Node>,
    #[serde(default)]
    conditions: Vec<rules::Group>,
}

impl Library {
    /// Reconcile the latest registered Eagle metadata. The shell calls this on
    /// startup and after an Eagle import only from the enabled feature path.
    pub fn convert_eagle_smart_folders(
        &self,
        enabled: bool,
    ) -> Result<Vec<EagleSmartFolderReport>, Error> {
        if !enabled {
            return Ok(Vec::new());
        }
        let zone = TimeZone::system();
        self.inner.commit(move |tx, effects| {
            let before = tx.total_changes();
            let mut tags_changed = false;
            storage::reconcile(tx, &zone, &mut tags_changed)?;
            if tags_changed {
                effects.vocabulary();
            }
            if tx.total_changes() != before {
                effects.list_stale();
            }
            storage::reports(tx)
        })
    }
}
