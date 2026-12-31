//! Translate only structured clauses. No free-text fallback or model-selected IDs.
use super::*;
use crate::library::{ContentRating, TagNamespace};
use crate::search::{
    ConditionInput, ConditionTree, SearchInput, Term as LocalTerm, TermInput, fold,
};
use std::collections::{BTreeMap, BTreeSet};

/// Backend snapshot of the full candidate vocabulary in the current scope.
/// Supply displayed names and aliases only, with evidence from visible images.
pub struct ScopedTag<'a> {
    pub id: &'a str,
    pub names: Vec<&'a str>,
    pub namespace: TagNamespace,
    pub visible: bool,
    pub rating: Option<ContentRating>,
}

pub struct SearchDraft {
    /// Original editable clauses, including color, frame and unresolved quotes.
    pub intent: IntentV1,
    /// Exact additions only. Never replaces existing manual conditions.
    pub input: Option<SearchInput>,
    pub prefer: Vec<ConditionInput>,
    pub issues: Vec<BindingIssue>,
}

pub struct BindingIssue {
    pub group: usize,
    pub term: usize,
    /// Empty for absent or inaccessible names, multiple IDs for ambiguity.
    pub alternatives: Vec<String>,
}

impl Namespace {
    fn local(&self) -> TagNamespace {
        match self {
            Self::General => TagNamespace::General,
            Self::Artist => TagNamespace::Artist,
            Self::Character => TagNamespace::Character,
            Self::Work => TagNamespace::Work,
        }
    }
}

impl IntentV1 {
    pub(super) fn shape(&self) -> Option<Frame> {
        self.orientation
            .or_else(|| self.frame.as_ref().map(|f| f.value))
    }

    /// Revalidate even edited intents against the original query.
    pub fn draft(self, query: &str, tags: &[ScopedTag<'_>]) -> Result<SearchDraft, Error> {
        self.validate(query)?;
        let intent = self;
        // Only index requested names, even for very large catalogs.
        let mut index = BTreeMap::new();
        for term in intent.groups.iter().flat_map(|g| &g.any) {
            index.insert((term.ns.local(), fold(term.name.trim())), BTreeSet::new());
        }
        for tag in tags
            .iter()
            .filter(|t| t.visible && t.rating == Some(ContentRating::General) && !t.id.is_empty())
        {
            for name in &tag.names {
                if let Some(ids) = index.get_mut(&(tag.namespace, fold(name))) {
                    ids.insert(tag.id);
                }
            }
        }
        let mut input = SearchInput {
            exact: true,
            conditions: vec![],
        };
        let mut prefer: Vec<ConditionInput> = vec![];
        let mut issues = vec![];
        for (group, g) in intent.groups.iter().enumerate() {
            let mut any = vec![];
            for (term, t) in g.any.iter().enumerate() {
                let ids = index.get(&(t.ns.local(), fold(t.name.trim())));
                if let Some(ids) = ids.filter(|s| s.len() == 1) {
                    let tag = TermInput::Tag {
                        id: ids.first().unwrap().to_string(),
                        dismissed: vec![],
                    };
                    if !any.contains(&tag) {
                        any.push(tag)
                    }
                } else {
                    issues.push(BindingIssue {
                        group,
                        term,
                        alternatives: ids.into_iter().flatten().map(|s| s.to_string()).collect(),
                    });
                }
            }
            if issues.last().is_some_and(|i| i.group == group) {
                continue;
            }
            let condition = ConditionInput {
                any,
                negate: matches!(g.op, Operation::Exclude),
            };
            if matches!(g.op, Operation::Prefer) {
                // An OR group earns one vote regardless of alternative order.
                if !prefer.iter().any(|prior| {
                    prior.any.len() == condition.any.len()
                        && prior.any.iter().all(|term| condition.any.contains(term))
                }) {
                    prefer.push(condition)
                }
            } else {
                input.conditions.push(condition)
            }
        }
        let ready = issues.is_empty()
            && intent.unresolved.is_empty()
            && (!input.conditions.is_empty()
                || intent.colors.is_some()
                || intent.shape().is_some());
        Ok(SearchDraft {
            intent,
            input: ready.then_some(input),
            prefer,
            issues,
        })
    }
}

impl SearchDraft {
    /// Supply the current Workspace::resolve (or Search::resolve) result.
    /// A deleted identity must not turn an exclusion into a no-op.
    pub fn resolve(
        &self,
        resolve: impl FnOnce(&SearchInput) -> ConditionTree,
    ) -> Result<ConditionTree, Error> {
        let input = self.input.as_ref().ok_or(Error::InvalidReply)?;
        let tree = resolve(input);
        if tree.conditions.len() != input.conditions.len() {
            return Err(Error::Conflict);
        }
        for (actual, expected) in tree.conditions.iter().zip(&input.conditions) {
            if actual.negate != expected.negate || actual.any.len() != expected.any.len() {
                return Err(Error::Conflict);
            }
            for (resolved, requested) in actual.any.iter().zip(&expected.any) {
                match (resolved, requested) {
                    (LocalTerm::Tag { tag, similar }, TermInput::Tag { id, .. })
                        if tag.id == *id && similar.is_empty() => {}
                    _ => return Err(Error::Conflict),
                }
            }
        }
        Ok(tree)
    }
}

impl Colors {
    pub fn filter(&self) -> crate::workspace::ColorFilter {
        use crate::library::ColorTolerance;
        crate::workspace::ColorFilter {
            all: self.all.clone(),
            any: self.any.clone(),
            tolerance: match self.tolerance {
                Tolerance::Tight => ColorTolerance::Tight,
                Tolerance::Medium => ColorTolerance::Medium,
                Tolerance::Broad => ColorTolerance::Broad,
            },
        }
    }
}

impl Frame {
    // Orientation is internal to library. Decode its public filter envelope once
    // before scanning workspace cards, retaining the library's square tolerance.
    pub(super) fn filter(self) -> Result<impl Fn(u32, u32) -> bool, Error> {
        let input = json!({"conditions": [], "orientation": self});
        let shape = crate::library::Library::decode_filter_input(&input.to_string())
            .map_err(|_| Error::InvalidReply)?
            .orientation
            .ok_or(Error::InvalidReply)?;
        Ok(move |width, height| shape.matches(width, height))
    }

    pub fn matches(self, width: u32, height: u32) -> bool {
        self.filter().is_ok_and(|matches| matches(width, height))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reordered_alternatives_do_not_double_weight_a_preference() {
        let query = "clouds or rain";
        let group = |names: [&str; 2]| Group {
            op: Operation::Prefer,
            quote: query.into(),
            any: names
                .map(|name| Term {
                    ns: Namespace::General,
                    name: name.into(),
                })
                .into(),
        };
        let intent = IntentV1 {
            version: 1,
            groups: vec![group(["rain", "clouds"]), group(["clouds", "rain"])],
            colors: None,
            frame: None,
            orientation: None,
            unresolved: vec![],
        };
        let tags = ["rain", "clouds"].map(|name| ScopedTag {
            id: name,
            names: vec![name],
            namespace: TagNamespace::General,
            visible: true,
            rating: Some(ContentRating::General),
        });
        let draft = intent.draft(query, &tags).unwrap();
        assert_eq!(draft.intent.groups.len(), 2);
        assert_eq!(draft.prefer.len(), 1);
        assert_eq!(draft.prefer[0].any.len(), 2);
    }
}
