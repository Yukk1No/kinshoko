//! 执行 Search 给出的条件树（#54）：把条件树写成对 `image` 表的 SQL 筛选。
//!
//! - 标签项：有这个有效标签或任一相近标签（`effective_tag`，人工标签决定已算进去）；
//! - 文字项：有名称或别名含这段文字的任一标签、有效分级是名称含它的分级，或参考图自身的文字含它。参考图自身的文字
//!   是原文件名、本库备注、来源备注与非本地文件来源的位置（如网址）；
//! - 分级项：有效分级（`image.effective_rank`，人工分级优先）是其中任一档；还没有分级的图
//!   不满足，排除时留下；
//! - 自动标签未完成：有任一模型来源打不上标的记录（#475）；
//! - 安全模式（#60）等浏览视角的过滤在调用方另加条件，与条件树无关。
//!
//! A whole-library tree without free text is also answered as a bitmap over the
//! dense sequence index (`compact`), with the same members as the SQL above.

use std::collections::BTreeSet;

use rusqlite::Connection;
use rusqlite::functions::FunctionFlags;
use rusqlite::types::Value;

use super::provider::{ChangeCursor, change_cursor};
use super::{BrowseScope, Error, Library, store};
use crate::library::ContentRating;
use crate::search::{Condition, ConditionTree, Term, fold};
use std::sync::Arc;

pub(super) const COLLECTED_AT: &str = "coalesce(image.collected_at, image.imported_at)";

mod compact;
#[cfg(test)]
mod compact_tests;
mod nl_draft;
mod orientation;
mod rating_index;

pub(super) use rating_index::CachedRatings;
use rating_index::{RatingIndex, include_identity};

pub(crate) enum MatchIds {
    Listed(Arc<BTreeSet<String>>),
    Rated {
        index: Arc<RatingIndex>,
        mask: u8,
        cursor: Option<ChangeCursor>,
    },
    ExceptFailed {
        index: Arc<RatingIndex>,
        failed: std::collections::HashSet<i64>,
        cursor: Option<ChangeCursor>,
    },
    /// One bit per sequence slot of `index`; set bits are live members.
    SeqBits {
        index: Arc<RatingIndex>,
        words: Vec<u64>,
        count: usize,
        cursor: Option<ChangeCursor>,
    },
}

impl MatchIds {
    /// Counts prove coverage only for the inventory read at the same change-log position.
    pub(crate) fn covers_all_live(&self, inventory: ChangeCursor) -> Option<bool> {
        let (cursor, complete) = match self {
            Self::ExceptFailed { failed, cursor, .. } => (cursor, failed.is_empty()),
            Self::Rated { index, cursor, .. } | Self::SeqBits { index, cursor, .. } => {
                (cursor, self.len() == index.live_count())
            }
            Self::Listed(_) => return None,
        };
        (*cursor == Some(inventory)).then_some(complete)
    }

    pub(crate) fn contains(&self, id: &str) -> bool {
        match self {
            Self::Listed(ids) => ids.contains(id),
            Self::Rated { index, mask, .. } => index
                .live_seq(id)
                .is_some_and(|seq| index.contains(seq, *mask)),
            Self::ExceptFailed { index, failed, .. } => {
                index.live_seq(id).is_some_and(|seq| !failed.contains(&seq))
            }
            Self::SeqBits { index, words, .. } => index
                .live_seq(id)
                .is_some_and(|seq| compact::has(words, index, seq)),
        }
    }

    pub(crate) fn len(&self) -> usize {
        match self {
            Self::Listed(ids) => ids.len(),
            Self::Rated { index, mask, .. } => index.count(*mask),
            Self::ExceptFailed { index, failed, .. } => index.live_count() - failed.len(),
            Self::SeqBits { count, .. } => *count,
        }
    }

    pub(crate) fn includes_live_seq(&self, seq: i64) -> bool {
        match self {
            Self::Rated { index, mask, .. } => index.contains(seq, *mask),
            Self::ExceptFailed { failed, .. } => !failed.contains(&seq),
            Self::SeqBits { index, words, .. } => compact::has(words, index, seq),
            Self::Listed(_) => unreachable!("only compact filters use the sequence index"),
        }
    }

    /// Whether a whole-library browse of `tree` is answered from the sequence index.
    /// The workspace then tracks its membership so the wall takes the compact path.
    /// Only the kinds of terms decide it, so a library's local tree agrees.
    pub(crate) fn compactable(tree: &ConditionTree) -> bool {
        compact::plan(tree).is_some()
    }
}

pub(super) enum SingleFilter {
    Ratings(u8),
    ExcludingFailed,
}

pub(super) fn single_filter(
    scope: &super::BrowseScope,
    tree: &ConditionTree,
) -> Option<SingleFilter> {
    let [condition] = tree.conditions.as_slice() else {
        return None;
    };
    if *scope != super::BrowseScope::All {
        return None;
    }
    match (condition.any.as_slice(), condition.negate) {
        ([Term::Rating { rating }], false) => Some(SingleFilter::Ratings(
            rating
                .ratings
                .iter()
                .fold(0, |mask, r| mask | (1 << r.rank())),
        )),
        ([Term::TaggingUnfinished], true) => Some(SingleFilter::ExcludingFailed),
        _ => None,
    }
}

impl Library {
    fn current_ratings(
        &self,
        tx: &Connection,
        version: i64,
    ) -> Result<Option<Arc<RatingIndex>>, Error> {
        CachedRatings::current(
            &mut self
                .inner
                .readers
                .ratings
                .lock()
                .unwrap_or_else(|e| e.into_inner()),
            tx,
            version,
        )
    }

    pub(super) fn membership_in(
        &self,
        tx: &rusqlite::Connection,
        version: i64,
        scope: &BrowseScope,
        tree: &ConditionTree,
    ) -> Result<(MatchIds, [u8; 32]), Error> {
        use sha2::{Digest, Sha256};
        #[cfg(test)]
        super::MEMBERSHIP_READS.update(|n| n + 1);
        let filter = single_filter(scope, tree);
        let plans = if *scope == BrowseScope::All {
            compact::plan(tree)
        } else {
            None
        };
        let index = if filter.is_some() || plans.is_some() {
            self.current_ratings(tx, version)?
        } else {
            None
        };
        if let (Some(SingleFilter::Ratings(mask)), Some(index)) = (&filter, &index) {
            return Ok((
                MatchIds::Rated {
                    index: index.clone(),
                    mask: *mask,
                    cursor: change_cursor(tx)?,
                },
                index.proof(*mask),
            ));
        }
        let mut proof = [0; 32];
        if matches!(filter, Some(SingleFilter::ExcludingFailed)) {
            // Failures may change without a vocabulary or list revision. Probe the
            // partial index and fingerprint each currently live failed image once.
            let mut stmt = tx.prepare_cached(
                "SELECT DISTINCT s.image_id,i.seq FROM tagging_state s CROSS JOIN image i
                 ON i.id=s.image_id WHERE s.status='failed' AND i.deleted_at IS NULL",
            )?;
            let mut rows = stmt.query([])?;
            let mut failed = std::collections::HashSet::new();
            while let Some(row) = rows.next()? {
                let id = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
                include_identity(&mut proof, id);
                failed.insert(row.get(1)?);
            }
            if let Some(index) = index {
                return Ok((
                    MatchIds::ExceptFailed {
                        index,
                        failed,
                        cursor: change_cursor(tx)?,
                    },
                    proof,
                ));
            }
        } else if let (Some(plans), Some(index)) = (&plans, index) {
            return compact::evaluate(tx, index, plans);
        }
        let ids = Self::read_matches(tx, scope, tree, None)?;
        if matches!(filter, Some(SingleFilter::Ratings(_))) || (filter.is_none() && plans.is_some())
        {
            // The same members prove the same way with or without a dense index.
            for id in &ids {
                include_identity(&mut proof, id);
            }
        } else if filter.is_none() {
            let mut hash = Sha256::new();
            for id in &ids {
                hash.update((id.len() as u64).to_le_bytes());
                hash.update(id.as_bytes());
            }
            proof = hash.finalize().into();
        }
        Ok((MatchIds::Listed(Arc::new(ids)), proof))
    }
}

/// The SQL parameter already contains the folded needle. Most filenames and
/// URLs are ASCII; compare them without allocating a normalized string.
pub(super) fn register(conn: &Connection) -> rusqlite::Result<()> {
    conn.create_scalar_function(
        "kinshoko_contains",
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let text = ctx.get_raw(0).as_str()?;
            let needle = ctx.get_raw(1).as_str()?;
            Ok(if text.is_ascii() {
                if text.bytes().any(|c| c.is_ascii_uppercase()) {
                    text.to_ascii_lowercase().contains(needle)
                } else {
                    text.contains(needle)
                }
            } else {
                fold(text).contains(needle)
            })
        },
    )
}

/// 条件树对应的筛选表达式（引用 `image`）。参数追加到 `args` 末尾，按 `?N` 编号。
pub(super) fn sql(tree: &ConditionTree, args: &mut Vec<Value>) -> String {
    let parts: Vec<String> = tree.conditions.iter().map(|c| condition(c, args)).collect();
    if parts.is_empty() {
        "1".to_owned()
    } else {
        parts.join(" AND ")
    }
}

fn condition(condition: &Condition, args: &mut Vec<Value>) -> String {
    let mut tags = BTreeSet::new();
    let mut folders = BTreeSet::new();
    let mut terms = Vec::new();
    for term in &condition.any {
        match term {
            Term::Tag { tag, similar } => {
                tags.insert(tag.id.as_str());
                tags.extend(similar.iter().map(|s| s.tag.id.as_str()));
            }
            Term::Group { tags: members, .. } => tags.extend(members.iter().map(|t| t.id.as_str())),
            Term::Folder { id, .. } => {
                folders.insert(id.as_str());
            }
            _ => terms.extend(non_tag_term(term, args)),
        }
    }
    // One IN clause keeps large tag groups within SQLite's expression depth limit.
    terms.extend(has_any_tag(tags.into_iter(), args));
    if !folders.is_empty() {
        let members = folder_matches(&folders, args);
        terms.push(format!("image.id IN ({members})"));
    }
    let any = if terms.is_empty() {
        "0".to_owned()
    } else {
        terms.join(" OR ")
    };
    if condition.negate {
        format!("NOT ({any})")
    } else {
        format!("({any})")
    }
}

fn param(args: &mut Vec<Value>, value: Value) -> String {
    args.push(value);
    format!("?{}", args.len())
}

/// 有其中任一有效标签。
fn has_any_tag<'a>(ids: impl Iterator<Item = &'a str>, args: &mut Vec<Value>) -> Option<String> {
    let ids: Vec<_> = ids.collect();
    if ids.is_empty() {
        return None;
    }
    // Bound the SQL and parameter count even for a broad text expansion.
    let list = if ids.len() > 256 {
        json_ids(&ids, args)
    } else {
        ids.into_iter()
            .map(|id| param(args, Value::Text(id.to_owned())))
            .collect::<Vec<_>>()
            .join(", ")
    };
    Some(format!(
        "image.id IN (SELECT image_id FROM effective_tag_mat WHERE tag_id IN ({list}))"
    ))
}

fn json_ids(ids: &impl serde::Serialize, args: &mut Vec<Value>) -> String {
    let json = serde_json::to_string(ids).expect("string array");
    let parameter = param(args, Value::Text(json));
    format!("SELECT value FROM json_each({parameter})")
}

/// 有效分级是其中任一档。没有分级的图记作 -1，排除时也留下。
fn has_any_rating(ratings: &[ContentRating]) -> Option<String> {
    let ranks: Vec<String> = ratings.iter().map(|r| r.rank().to_string()).collect();
    (!ranks.is_empty()).then(|| {
        format!(
            "coalesce(image.effective_rank, -1) IN ({})",
            ranks.join(", ")
        )
    })
}

/// For an unrestricted image scan, collect matching source identities once.
/// A folder, a bounded refinement or a compound condition can instead probe
/// just the sources of each candidate image.
pub(super) fn whole_library_text(
    conn: &Connection,
    needle: String,
    args: &mut Vec<Value>,
) -> rusqlite::Result<String> {
    if let Some(token) = super::provider_text::bigram_token(&needle)
        && store::has_bigram_index(conn)?
        && selective_pair(conn, &token)?
    {
        let pair = param(args, Value::Text(token));
        let exact = candidate_text(needle, args);
        return Ok(format!(
            "(image.seq IN (SELECT rowid FROM image_bigram({pair})
                            UNION ALL SELECT seq FROM image_bigram_dirty) AND {exact})"
        ));
    }
    Ok(if store::has_search_index(conn)? {
        text_predicate(needle, args, true)
    } else {
        let needle = param(args, Value::Text(needle));
        image_text(&needle, true)
    })
}

// In search_pair_costs the index still wins clearly at 50% but is close to
// a scan at 75% and loses at 100%. Stop probing past half. The sequence
// high water mark estimates library size without counting the image table.
// Gaps can change the plan, never the set of images we check.
fn selective_pair(conn: &Connection, token: &str) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT NOT EXISTS (
            SELECT seq FROM image_bigram_dirty
            UNION ALL SELECT rowid FROM image_bigram(?1)
            LIMIT 1 OFFSET (SELECT max(0,coalesce(max(seq),0)/2) FROM image)
         )",
        [token],
        |row| row.get(0),
    )
}

fn text_predicate(needle: String, args: &mut Vec<Value>, scan_sources: bool) -> String {
    // FTS5 phrases are literal in double quotes (double an embedded quote).
    // Its parser treats NUL as a terminator. Short and NUL queries stay exact.
    if needle.chars().nth(2).is_none() || needle.contains('\0') {
        let needle = param(args, Value::Text(needle));
        return image_text(&needle, scan_sources);
    }
    let phrase = param(
        args,
        Value::Text(format!("\"{}\"", needle.replace('"', "\"\""))),
    );
    let needle = param(args, Value::Text(needle));
    let exact = image_text(&needle, false);
    format!(
        "(image.seq IN (SELECT rowid FROM image_fts({phrase})
                        UNION ALL SELECT seq FROM image_fts_dirty) AND {exact})"
    )
}

/// A refinement already has a bounded set of candidates from the broader literal.
pub(super) fn candidate_text(needle: String, args: &mut Vec<Value>) -> String {
    image_text(&param(args, Value::Text(needle)), false)
}

fn image_text(needle: &str, scan_sources: bool) -> String {
    let fields = format!(
        "((s.note IS NOT NULL AND kinshoko_contains(s.note, {needle})) \
          OR (s.url IS NOT NULL AND kinshoko_contains(s.url, {needle})) \
          OR (s.source <> 'file' AND kinshoko_contains(s.location, {needle})))"
    );
    let source = if scan_sources {
        format!("image.id IN (SELECT s.image_id FROM image_source s WHERE {fields})")
    } else {
        format!("EXISTS (SELECT 1 FROM image_source s WHERE s.image_id = image.id AND {fields})")
    };
    format!(
        "(kinshoko_contains(image.original_name, {needle}) \
          OR (image.note_manual IS NOT NULL AND kinshoko_contains(image.note_manual, {needle})) \
          OR {source})"
    )
}

// A disjunction needs one walk, even for overlapping subtrees. UNION
// visits each ID once and terminates on a corrupt cycle.
fn folder_matches(folders: &BTreeSet<&str>, args: &mut Vec<Value>) -> String {
    let roots = if folders.len() == 1 {
        param(args, Value::Text(folders.first().unwrap().to_string()))
    } else {
        json_ids(folders, args)
    };
    folder_tree_members(&roots)
}

pub(super) fn folder_tree_members(roots: &str) -> String {
    format!(
        "WITH RECURSIVE descendants(id) AS (
           SELECT id FROM folder WHERE id IN ({roots})
           UNION SELECT folder.id FROM folder JOIN descendants ON folder.parent_id=descendants.id
         ) SELECT image_id FROM folder_member WHERE folder_id IN (SELECT id FROM descendants)"
    )
}

fn non_tag_term(term: &Term, args: &mut Vec<Value>) -> Option<String> {
    Some(match term {
        Term::TaggingUnfinished => {
            "image.id IN (SELECT image_id FROM tagging_state WHERE status = 'failed')".to_owned()
        }
        Term::Rating { rating } => return has_any_rating(&rating.ratings),
        Term::Tag { .. } | Term::Group { .. } | Term::Folder { .. } => return None,
        Term::SourceLink { text } => {
            let needle = fold(text.trim());
            if needle.is_empty() {
                return None;
            }
            let needle = param(args, Value::Text(needle));
            format!(
                "EXISTS (SELECT 1 FROM image_source s WHERE s.image_id = image.id
                   AND s.url IS NOT NULL AND kinshoko_contains(s.url, {needle}))"
            )
        }
        Term::Collected { after, before } => {
            let bounds: Vec<_> = [(">=", after), ("<", before)]
                .into_iter()
                .filter_map(|(op, time)| {
                    time.map(|time| format!("{COLLECTED_AT} {op} {}", param(args, time.into())))
                })
                .collect();
            if bounds.is_empty() {
                "1".to_owned()
            } else {
                format!("({})", bounds.join(" AND "))
            }
        }
        Term::Text {
            text,
            tags,
            similar,
            ratings,
        } => {
            let mut any = vec![text_predicate(fold(text), args, false)];
            any.extend(has_any_tag(
                tags.iter()
                    .map(|t| t.id.as_str())
                    .chain(similar.iter().map(|s| s.tag.id.as_str())),
                args,
            ));
            let ratings: Vec<ContentRating> = ratings
                .iter()
                .flat_map(|r| r.ratings.iter().copied())
                .collect();
            any.extend(has_any_rating(&ratings));
            format!("({})", any.join(" OR "))
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_substrings_keep_unicode_folding_and_treat_wildcards_as_text() {
        let conn = Connection::open_in_memory().unwrap();
        register(&conn).unwrap();
        for (text, needle) in [
            ("ＲＥＦ％_猫", "f%_猫"),
            ("ÉTUDE", "ét"),
            ("x%z", "_"),
            ("a", ""),
            ("Ａ", "long"),
        ] {
            let found: bool = conn
                .query_row("SELECT kinshoko_contains(?1, ?2)", [text, needle], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(found, fold(text).contains(needle));
        }
    }
}

#[cfg(test)]
mod v14_orientation_and_nl_draft {
    use crate as kinshoko_core;
    include!("../../tests/v14_orientation_and_nl_draft.rs");
}
