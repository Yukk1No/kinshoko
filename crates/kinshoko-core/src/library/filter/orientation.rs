use super::{BrowseScope, ConditionTree, Error, Library, sql};
use crate::search::SearchInput;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Display dimensions already account for EXIF rotation. Within 2% of the
/// longer side, square takes precedence over either direction.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Orientation {
    Landscape,
    Portrait,
    Square,
}

const SQUARE_PERCENT: u64 = 98;

impl Orientation {
    pub fn matches(self, width: u32, height: u32) -> bool {
        let (w, h) = (u64::from(width), u64::from(height));
        if w == 0 || h == 0 {
            return false;
        }
        match self {
            Self::Landscape => h * 100 < w * SQUARE_PERCENT,
            Self::Portrait => w * 100 < h * SQUARE_PERCENT,
            Self::Square => w.min(h) * 100 >= w.max(h) * SQUARE_PERCENT,
        }
    }

    fn predicate(self) -> String {
        let ratio = match self {
            Self::Landscape => format!("image.height * 100 < image.width * {SQUARE_PERCENT}"),
            Self::Portrait => format!("image.width * 100 < image.height * {SQUARE_PERCENT}"),
            Self::Square => format!(
                "min(image.width,image.height) * 100 >= max(image.width,image.height) * {SQUARE_PERCENT}"
            ),
        };
        format!(
            "image.width BETWEEN 1 AND {0} AND image.height BETWEEN 1 AND {0} AND {ratio}",
            u32::MAX
        )
    }
}

/// Opt-in envelope for smart-folder input. Resolve the original search through
/// the catalog as usual, keeping orientation outside the exported search types.
#[derive(Debug, Serialize, Deserialize)]
pub struct FilterInput {
    #[serde(flatten)]
    pub search: SearchInput,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orientation: Option<Orientation>,
}

impl Library {
    pub fn decode_filter_input(json: &str) -> serde_json::Result<FilterInput> {
        serde_json::from_str(json)
    }

    /// Visible local candidates before workspace color scoring and pagination.
    /// Use a single read snapshot and keep the legacy membership cache untouched.
    pub fn filter_image_ids(
        &self,
        scope: &BrowseScope,
        tree: &ConditionTree,
        orientation: Option<Orientation>,
    ) -> Result<BTreeSet<String>, Error> {
        let lens = self.inner.lens_filter();
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let mut args = Vec::new();
        let scope = super::super::types::scope_sql(&tx, scope, &mut args)?;
        let conditions = sql(tree, &mut args);
        let shape = orientation.map_or_else(|| "1".to_owned(), Orientation::predicate);
        let mut stmt = tx.prepare(&format!(
            "SELECT image.id FROM image WHERE ({scope}) AND ({lens}) AND ({conditions}) AND ({shape})"
        ))?;
        Ok(stmt
            .query_map(rusqlite::params_from_iter(&args), |row| row.get(0))?
            .collect::<Result<_, _>>()?)
    }
}
