//! Translate Eagle's rule groups to the condition model used by saved searches.

use super::{
    EagleSmartFolderRuleIssue, EagleSmartFolderRuleLoss as Loss,
    EagleSmartFolderRuleReason as Reason, rule_data,
};
use crate::library::eagle::folders::local_folder;
use crate::library::eagle_tags::{artist_name, resolve_artist};
use crate::library::rating::adult_mark::AdultMark;
use crate::library::{ContentRating, Error, TagNamespace, source_names, tags};
use crate::search::{ConditionInput, SearchInput, TermInput};
use jiff::{Timestamp, ToSpan as _, tz::TimeZone};
use rusqlite::Transaction;
use serde::Deserialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

#[derive(Deserialize)]
pub(super) struct Group {
    #[serde(rename = "match")]
    join: String,
    boolean: String,
    #[serde(default)]
    rules: Vec<Value>,
}

pub(super) fn source_hash(groups: &[Group]) -> Result<String, Error> {
    let groups: Vec<_> = groups
        .iter()
        .map(|group| {
            (
                &group.join,
                &group.boolean,
                group.rules.iter().map(rule_data).collect::<Vec<_>>(),
            )
        })
        .collect();
    let canonical = serde_json::to_vec(&groups).map_err(Error::SmartFolderQuery)?;
    Ok(format!("{:x}", Sha256::digest(canonical)))
}

#[derive(Clone, Copy)]
enum Join {
    All,
    Any,
}

impl Join {
    fn inverted(self, negate: bool) -> Self {
        match (self, negate) {
            (Self::All, false) | (Self::Any, true) => Self::All,
            (Self::Any, false) | (Self::All, true) => Self::Any,
        }
    }
}

#[derive(Clone, PartialEq, Eq)]
enum Atom {
    Input(TermInput),
    NewTag {
        namespace: TagNamespace,
        name: String,
    },
}

#[derive(Clone, PartialEq, Eq)]
struct Literal {
    atom: Atom,
    negate: bool,
}

struct Rule {
    terms: Vec<Atom>,
    join: Join,
    negate: bool,
    change: Option<Reason>,
}

impl Rule {
    fn one(term: TermInput, change: Option<Reason>) -> Self {
        Self {
            terms: vec![Atom::Input(term)],
            join: Join::Any,
            negate: false,
            change,
        }
    }

    fn clauses(self, invert: bool) -> Clauses {
        let negate = self.negate ^ invert;
        let literals = self.terms.into_iter().map(|atom| Literal { atom, negate });
        match self.join.inverted(negate) {
            Join::All => literals.map(|literal| vec![literal]).collect(),
            Join::Any => vec![literals.collect()],
        }
    }
}

type Clauses = Vec<Vec<Literal>>;

/// Converting ORs of ANDs can grow exponentially. Bound intermediate clauses
/// as well as the final search, so an imported rule cannot expand unboundedly.
const MAX_CLAUSES: usize = 256;
const MAX_LITERALS: usize = 4096;

fn bounded(clauses: &Clauses) -> bool {
    clauses.len() <= MAX_CLAUSES && clauses.iter().map(Vec::len).sum::<usize>() <= MAX_LITERALS
}

fn combine(mut left: Clauses, right: Clauses, join: Join) -> Option<Clauses> {
    if matches!(join, Join::All) {
        left.extend(right);
        return bounded(&left).then_some(left);
    }
    if left.len().saturating_mul(right.len()) > MAX_CLAUSES {
        return None;
    }
    let mut result = Vec::new();
    for lhs in &left {
        for rhs in &right {
            if lhs
                .iter()
                .any(|a| rhs.iter().any(|b| a.atom == b.atom && a.negate != b.negate))
            {
                continue;
            }
            let mut clause = lhs.clone();
            for term in rhs {
                if !clause.contains(term) {
                    clause.push(term.clone());
                }
            }
            result.push(clause);
            if !bounded(&result) {
                return None;
            }
        }
    }
    Some(result)
}

struct Resolver<'a, 'db> {
    tx: &'a Transaction<'db>,
    source: &'a str,
    zone: &'a TimeZone,
}

enum RuleError {
    Report(Reason),
    Storage(Error),
}

impl From<Error> for RuleError {
    fn from(error: Error) -> Self {
        match error {
            Error::AmbiguousTag(_) => Self::Report(Reason::AmbiguousTag),
            _ => Self::Storage(error),
        }
    }
}

impl From<Reason> for RuleError {
    fn from(reason: Reason) -> Self {
        Self::Report(reason)
    }
}

fn nonblank(value: &Value) -> Result<&str, RuleError> {
    required(value.as_str().filter(|text| !text.trim().is_empty()))
}

fn required<T>(value: Option<T>) -> Result<T, RuleError> {
    value.ok_or(Reason::InvalidValue.into())
}

impl Resolver<'_, '_> {
    fn tag(&self, raw: &str) -> Result<Atom, RuleError> {
        let raw = raw.trim();
        if AdultMark::of(raw) == Some(AdultMark::R18) {
            return Ok(Atom::Input(TermInput::Rating {
                ratings: vec![ContentRating::Explicit],
            }));
        }
        let (namespace, name) = artist_name(raw).map_or((TagNamespace::General, raw), |name| {
            (TagNamespace::Artist, name)
        });
        Ok(match tags::find_named(self.tx, namespace, name)? {
            Some(id) => Atom::Input(TermInput::Tag {
                id,
                dismissed: vec![],
            }),
            None => Atom::NewTag {
                namespace,
                name: name.into(),
            },
        })
    }

    fn folder(&self, raw: &str) -> Result<Atom, RuleError> {
        let id = local_folder(self.tx, self.source, raw)?.ok_or(Reason::MissingFolder)?;
        Ok(Atom::Input(TermInput::Folder { id }))
    }

    fn rule(&self, raw: &Value) -> Result<Rule, RuleError> {
        let property = raw["property"].as_str().unwrap_or_default();
        let method = raw["method"].as_str().unwrap_or_default();
        let value = &raw["value"];
        match (property, method) {
            ("tags" | "folders", "union" | "intersection" | "identity") => {
                let values = required(value.as_array().filter(|array| !array.is_empty()))?;
                if values.len() > MAX_LITERALS {
                    return Err(Reason::UnsupportedGroup.into());
                }
                let terms = values
                    .iter()
                    .map(|value| {
                        let value = nonblank(value)?;
                        if property == "tags" {
                            self.tag(value)
                        } else {
                            self.folder(value)
                        }
                    })
                    .collect::<Result<_, _>>()?;
                Ok(Rule {
                    terms,
                    join: if method == "intersection" {
                        Join::All
                    } else {
                        Join::Any
                    },
                    negate: method == "identity",
                    change: (property == "folders").then_some(Reason::IncludesDescendants),
                })
            }
            ("url", "contain" | "startWith") => {
                let text = nonblank(value)?;
                Ok(Rule::one(
                    TermInput::SourceLink { text: text.into() },
                    (method == "startWith").then_some(Reason::SubstringInsteadOfPrefix),
                ))
            }
            ("name", "contain") if value.as_str() == Some("") => Ok(Rule {
                terms: vec![],
                join: Join::Any,
                negate: false,
                change: None,
            }),
            ("annotation" | "name", "contain") => {
                let text = nonblank(value)?;
                Ok(Rule::one(
                    TermInput::Text {
                        text: text.into(),
                        dismissed: vec![],
                    },
                    Some(Reason::SearchesOtherFields),
                ))
            }
            ("btime" | "createTime", "before" | "after" | "between" | "within" | "on") => {
                let term = required(date(method, value, self.zone))?;
                Ok(Rule::one(
                    term,
                    (property == "createTime").then_some(Reason::UsesCreationTime),
                ))
            }
            _ => Err(Reason::UnsupportedRule.into()),
        }
    }

    fn materialize(&self, atom: Atom, tags_changed: &mut bool) -> Result<TermInput, Error> {
        match atom {
            Atom::Input(term) => Ok(term),
            Atom::NewTag { namespace, name } => {
                let id = if let Some(id) = tags::find_named(self.tx, namespace, &name)? {
                    id
                } else {
                    *tags_changed = true;
                    match namespace {
                        TagNamespace::Artist => resolve_artist(self.tx, &name, None)?,
                        _ => tags::resolve_source_named(
                            self.tx,
                            namespace,
                            &name,
                            source_names::EAGLE,
                        )?,
                    }
                };
                Ok(TermInput::Tag {
                    id,
                    dismissed: vec![],
                })
            }
        }
    }
}

fn date(method: &str, value: &Value, zone: &TimeZone) -> Option<TermInput> {
    let values = value.as_array()?;
    let read = |value: &Value| Timestamp::from_millisecond(value.as_i64()?).ok();
    let start = |at: Timestamp| Some(at.as_millisecond());
    let end = |at: Timestamp| {
        let local = at.to_zoned_datetime(zone.clone());
        if local.time() == jiff::civil::Time::MIN {
            return Some(
                local
                    .date()
                    .checked_add(1.days())
                    .ok()?
                    .to_zoned_datetime(zone.clone())
                    .ok()?
                    .timestamp()
                    .as_millisecond(),
            );
        }
        // Eagle stores the instant but no source zone. Keep that instant when
        // the rule was made in another zone and use a 24-hour day from it.
        let next = at.as_millisecond().checked_add(86_400_000)?;
        Some(Timestamp::from_millisecond(next).ok()?.as_millisecond())
    };
    let (after, before, within_days) = match (method, values.as_slice()) {
        ("within", [days]) => (
            None,
            None,
            Some(u32::try_from(days.as_u64()?).ok().filter(|d| *d > 0)?),
        ),
        ("before", [at]) => (None, Some(end(read(at)?)?), None),
        ("after", [at]) => (start(read(at)?), None, None),
        ("on", [at]) => {
            let at = read(at)?;
            (start(at), Some(end(at)?), None)
        }
        ("between", [first, last]) => {
            let first = read(first)?;
            let last = read(last)?;
            if first > last {
                return None;
            }
            (start(first), Some(end(last)?), None)
        }
        _ => return None,
    };
    Some(TermInput::Collected {
        after,
        before,
        within_days,
    })
}

pub(super) fn convert(
    tx: &Transaction,
    source: &str,
    groups: &[Group],
    zone: &TimeZone,
    tags_changed: &mut bool,
) -> Result<(SearchInput, Vec<EagleSmartFolderRuleIssue>), Error> {
    let resolver = Resolver { tx, source, zone };
    let mut conditions = Vec::new();
    let mut issues = Vec::new();
    for (group_index, group) in groups.iter().enumerate() {
        let settings = match (group.join.as_str(), group.boolean.as_str()) {
            ("AND", "TRUE") => Some((Join::All, false)),
            ("AND", "FALSE") => Some((Join::Any, true)),
            ("OR", "TRUE") => Some((Join::Any, false)),
            ("OR", "FALSE") => Some((Join::All, true)),
            _ => None,
        };
        let mut report = |index: usize, loss, reason| {
            issues.push(EagleSmartFolderRuleIssue::new(
                group_index,
                index,
                &group.rules[index],
                loss,
                reason,
            ));
        };
        let Some((join, negate)) = settings else {
            for index in 0..group.rules.len() {
                report(index, Loss::Unsupported, Reason::UnsupportedGroup);
            }
            continue;
        };
        let mut clauses = Some(match join {
            Join::All => vec![],
            Join::Any => vec![vec![]],
        });
        let mut converted = Vec::new();
        for (index, raw) in group.rules.iter().enumerate() {
            // After overflow keep parsing for individual losses and storage errors.
            match resolver.rule(raw) {
                Ok(rule) => {
                    converted.push((index, rule.change));
                    clauses = clauses.and_then(|left| combine(left, rule.clauses(negate), join));
                }
                Err(RuleError::Report(reason)) => report(index, Loss::Unsupported, reason),
                Err(RuleError::Storage(error)) => return Err(error),
            }
        }
        if converted.is_empty() {
            continue;
        }
        let clauses = clauses.filter(|clauses| {
            conditions.len() + clauses.len() <= MAX_CLAUSES
                && clauses.iter().all(|clause| {
                    // A negated condition means NONE, so negative literals must stand alone.
                    clause.len() <= 1 || clause.iter().all(|literal| !literal.negate)
                })
        });
        for (index, change) in converted {
            if clauses.is_none() {
                report(index, Loss::Unsupported, Reason::UnsupportedGroup);
            } else if let Some(reason) = change {
                report(index, Loss::ChangedScope, reason);
            }
        }
        let Some(clauses) = clauses else { continue };
        for clause in clauses {
            let negate = clause.first().is_some_and(|literal| literal.negate);
            let any = clause
                .into_iter()
                .map(|literal| resolver.materialize(literal.atom, tags_changed))
                .collect::<Result<_, _>>()?;
            conditions.push(ConditionInput { any, negate });
        }
    }
    issues.sort_by_key(|issue| (issue.group, issue.rule));
    Ok((
        SearchInput {
            conditions,
            exact: true,
        },
        issues,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn eagle_smart_folders_overflow_still_reports_later_rules_in_source_order() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        let tx = db.transaction().unwrap();
        let mut rules =
            vec![json!({"property":"url","method":"startWith","value":"x"}); MAX_CLAUSES + 1];
        rules.push(json!({"property":"future", "value":42}));
        let group = Group {
            join: "AND".into(),
            boolean: "TRUE".into(),
            rules,
        };
        let (query, issues) = convert(&tx, "source", &[group], &TimeZone::UTC, &mut false).unwrap();
        assert!(query.conditions.is_empty());
        assert_eq!(issues.len(), MAX_CLAUSES + 2);
        for (index, issue) in issues.iter().enumerate() {
            assert_eq!(
                (issue.group, issue.rule, issue.loss),
                (0, index, Loss::Unsupported)
            );
            assert_eq!(
                issue.reason,
                if index <= MAX_CLAUSES {
                    Reason::UnsupportedGroup
                } else {
                    Reason::UnsupportedRule
                }
            );
        }
    }

    #[test]
    fn an_eagle_day_includes_the_whole_local_date_across_a_dst_change() {
        let start: Timestamp = "2026-03-08T05:00:00Z".parse().unwrap();
        let end: Timestamp = "2026-03-09T04:00:00Z".parse().unwrap();
        let zone = TimeZone::get("America/New_York").unwrap();
        let value = json!([start.as_millisecond()]);
        assert_eq!(
            date("on", &value, &zone),
            Some(TermInput::Collected {
                after: Some(start.as_millisecond()),
                before: Some(end.as_millisecond()),
                within_days: None,
            })
        );
        assert_eq!(
            date("before", &value, &zone),
            Some(TermInput::Collected {
                after: None,
                before: Some(end.as_millisecond()),
                within_days: None,
            })
        );
    }
}
