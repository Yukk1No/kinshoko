use super::{BrowseScope, Error, Library};
use crate::search::{ConditionTree, Term, fold};
use std::collections::BTreeSet;

// A narrower literal cannot add images to the previous result. Bound the
// number of SQL variables and the amount of state retained per library.
const MAX_CANDIDATES: usize = 512;

pub(super) struct TextMatches {
    data_version: i64,
    scope: BrowseScope,
    needle: String,
    ids: BTreeSet<String>,
}

pub(super) fn literal(tree: &ConditionTree) -> Option<String> {
    let [condition] = tree.conditions.as_slice() else {
        return None;
    };
    let [
        Term::Text {
            text,
            tags,
            similar,
            ratings,
        },
    ] = condition.any.as_slice()
    else {
        return None;
    };
    (!condition.negate
        && tags.is_empty()
        && similar.is_empty()
        && ratings.is_empty()
        && !text.is_empty())
    .then(|| fold(text))
}

impl Library {
    pub(super) fn refine_text(
        &self,
        scope: &BrowseScope,
        tree: &ConditionTree,
        needle: String,
    ) -> Result<BTreeSet<String>, Error> {
        // SQLite's data_version belongs to a single reader. Read the version,
        // candidate IDs and their updated fields in the same transaction.
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let version = tx.query_row("PRAGMA data_version", [], |row| row.get(0))?;
        let mut saved = self
            .inner
            .text_matches
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let candidates = saved
            .as_ref()
            .filter(|last| {
                last.data_version == version
                    && last.scope == *scope
                    && needle.contains(&last.needle)
            })
            .map(|last| &last.ids);
        let ids = Self::read_matches(&tx, scope, tree, candidates)?;
        *saved = (ids.len() <= MAX_CANDIDATES).then(|| TextMatches {
            data_version: version,
            scope: scope.clone(),
            needle,
            ids: ids.clone(),
        });
        Ok(ids)
    }
}
