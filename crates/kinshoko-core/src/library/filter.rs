//! 执行 Search 给出的条件树（#54）：把条件树写成对 `image` 表的 SQL 筛选。
//!
//! - 标签项：有这个有效标签或任一相近标签（`effective_tag`，人工标签决定已算进去）；
//! - 文字项：有名称或别名含这段文字的任一标签、有效分级是名称含它的分级，或参考图自身的文字含它。参考图自身的文字
//!   是原文件名、本库备注、来源备注与非本地文件来源的位置（如网址）；
//! - 分级项：有效分级（`image.effective_rank`，人工分级优先）是其中任一档；还没有分级的图
//!   不满足，排除时留下；
//! - 自动标签未完成：有任一模型来源打不上标的记录（#475）；
//! - 安全模式（#60）等浏览视角的过滤在调用方另加条件，与条件树无关。

use std::collections::BTreeSet;

use rusqlite::functions::FunctionFlags;
use rusqlite::types::Value;
use rusqlite::{Connection, OptionalExtension};

use super::{BrowseScope, Error, Library, store};
use crate::library::ContentRating;
use crate::search::{Condition, ConditionTree, Term, fold};
use std::sync::Arc;

pub(crate) enum MatchIds {
    Listed(Arc<BTreeSet<String>>),
    Rated {
        index: Arc<RatingIndex>,
        mask: u8,
    },
    ExceptFailed {
        index: Arc<RatingIndex>,
        failed: std::collections::HashSet<i64>,
    },
}

impl MatchIds {
    pub(crate) fn contains(&self, id: &str) -> bool {
        match self {
            Self::Listed(ids) => ids.contains(id),
            Self::Rated { index, mask } => index
                .live_seq(id)
                .is_some_and(|seq| index.contains(seq, *mask)),
            Self::ExceptFailed { index, failed } => {
                index.live_seq(id).is_some_and(|seq| !failed.contains(&seq))
            }
        }
    }

    pub(crate) fn len(&self) -> usize {
        match self {
            Self::Listed(ids) => ids.len(),
            Self::Rated { index, mask } => index.count(*mask),
            Self::ExceptFailed { index, failed } => index.live_count() - failed.len(),
        }
    }

    pub(crate) fn includes_live_seq(&self, seq: i64) -> bool {
        match self {
            Self::Rated { index, mask } => index.contains(seq, *mask),
            Self::ExceptFailed { failed, .. } => !failed.contains(&seq),
            Self::Listed(_) => unreachable!("only compact filters use the sequence index"),
        }
    }
}

/// Dense library sequences need one byte per image for all four rating masks.
#[derive(Clone)]
pub(crate) struct RatingIndex {
    first: i64,
    masks: Vec<u8>,
    live: Arc<crate::search::fast_hash::FastMap<String, i64>>,
    counts: [usize; 4],
    // Fingerprints compose for a union of disjoint grades. Moving a source
    // between two selected grades keeps the same query membership.
    proofs: [[u8; 32]; 4],
}

pub(super) fn include_identity(proof: &mut [u8; 32], id: &str) {
    use sha2::{Digest, Sha256};
    combine(proof, &Sha256::digest(id.as_bytes()).into());
}

fn combine(proof: &mut [u8; 32], other: &[u8; 32]) {
    for (byte, rhs) in proof.iter_mut().zip(other) {
        *byte ^= rhs;
    }
}

impl RatingIndex {
    fn empty(first: i64, last: i64, len: usize) -> Option<Self> {
        // Older files with far apart sequences keep the exact ID-set path.
        let span = usize::try_from(last.checked_sub(first)?.checked_add(1)?).ok()?;
        if span > len.saturating_mul(4).max(64) {
            return None;
        }
        Some(Self {
            first,
            masks: vec![0; span],
            live: Default::default(),
            counts: [0; 4],
            proofs: [[0; 32]; 4],
        })
    }

    fn from_inventory(images: &[super::provider::ProviderImage]) -> Option<Self> {
        let mut index = Self::empty(
            images.last().map_or(0, |i| i.seq),
            images.first().map_or(0, |i| i.seq),
            images.len(),
        )?;
        for image in images {
            if image.deleted {
                continue;
            }
            index.insert(image.id.clone(), image.seq, image.effective_rating());
        }
        Some(index)
    }

    fn read(conn: &Connection) -> Result<Option<Self>, Error> {
        let (first, last, len) = conn.query_row(
            "SELECT coalesce(min(seq),0),coalesce(max(seq),0),count(*) FROM image",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)?)),
        )?;
        let Some(mut index) = Self::empty(first, last, usize::try_from(len).unwrap_or(usize::MAX))
        else {
            return Ok(None);
        };
        let mut stmt =
            conn.prepare("SELECT id,seq,effective_rank FROM image WHERE deleted_at IS NULL")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            index.insert(
                row.get(0)?,
                row.get(1)?,
                row.get::<_, Option<i64>>(2)?
                    .and_then(ContentRating::from_rank),
            );
        }
        Ok(Some(index))
    }

    fn insert(&mut self, id: String, seq: i64, rank: Option<ContentRating>) {
        self.set_mask(seq, &id, rank);
        Arc::make_mut(&mut self.live).insert(id, seq);
    }

    fn set_mask(&mut self, seq: i64, id: &str, rank: Option<ContentRating>) {
        let slot = &mut self.masks[(seq - self.first) as usize];
        let new = rank.map_or(0, |r| 1_u8 << r.rank());
        if *slot == new {
            return;
        }
        if *slot != 0 {
            let old = slot.trailing_zeros() as usize;
            self.counts[old] -= 1;
            include_identity(&mut self.proofs[old], id);
        }
        if let Some(rank) = rank {
            let r = rank.rank() as usize;
            self.counts[r] += 1;
            include_identity(&mut self.proofs[r], id);
        }
        *slot = new;
    }

    pub(crate) fn contains(&self, seq: i64, mask: u8) -> bool {
        seq.checked_sub(self.first)
            .and_then(|n| usize::try_from(n).ok())
            .and_then(|n| self.masks.get(n))
            .is_some_and(|bits| bits & mask != 0)
    }

    pub(crate) fn live_seq(&self, id: &str) -> Option<i64> {
        self.live.get(id).copied()
    }

    pub(super) fn live_count(&self) -> usize {
        self.live.len()
    }

    pub(super) fn count(&self, mask: u8) -> usize {
        self.counts
            .iter()
            .enumerate()
            .filter(|(rank, _)| mask & (1 << rank) != 0)
            .map(|(_, n)| *n)
            .sum()
    }

    pub(super) fn proof(&self, mask: u8) -> [u8; 32] {
        let mut proof = [0; 32];
        for (rank, part) in self.proofs.iter().enumerate() {
            if mask & (1 << rank) != 0 {
                combine(&mut proof, part);
            }
        }
        proof
    }
}

pub(super) struct CachedRatings {
    version: i64,
    cursor: Option<super::provider::ChangeCursor>,
    index: Option<Arc<RatingIndex>>,
}

impl CachedRatings {
    pub(super) fn from_inventory(
        version: i64,
        snapshot: &super::provider::ProviderSnapshot,
    ) -> Self {
        Self {
            version,
            cursor: snapshot.cursor,
            index: RatingIndex::from_inventory(&snapshot.images).map(Arc::new),
        }
    }

    fn current(
        slot: &mut Option<Self>,
        conn: &Connection,
        version: i64,
    ) -> Result<Option<Arc<RatingIndex>>, Error> {
        if let Some(saved) = slot {
            if saved.version == version {
                return Ok(saved.index.clone());
            }
            if let (Some(previous), Some(prev)) = (&saved.index, saved.cursor)
                && let Some((cursor, ids)) = super::provider::changes_since(conn, prev)?
            {
                let mut index = previous.clone();
                let mut structural = false;
                let mut stmt = conn.prepare_cached(
                    "SELECT seq,effective_rank FROM image WHERE id=?1 AND deleted_at IS NULL",
                )?;
                for id in ids {
                    let row = stmt
                        .query_row([&id], |r| {
                            Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?))
                        })
                        .optional()?;
                    if index.live_seq(&id) != row.map(|(seq, _)| seq) {
                        structural = true;
                        break;
                    }
                    if let Some((seq, rank)) = row {
                        let rank = rank.and_then(ContentRating::from_rank);
                        let mask = rank.map_or(0, |r| 1_u8 << r.rank());
                        if index.masks[(seq - index.first) as usize] != mask {
                            Arc::make_mut(&mut index).set_mask(seq, &id, rank);
                        }
                    }
                }
                if !structural {
                    saved.index = Some(index);
                    saved.cursor = Some(cursor);
                    saved.version = version;
                    return Ok(saved.index.clone());
                }
            }
        }
        let index = RatingIndex::read(conn)?.map(Arc::new);
        *slot = Some(Self {
            version,
            cursor: super::provider::change_cursor(conn)?,
            index: index.clone(),
        });
        Ok(index)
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
    pub(super) fn membership_in(
        &self,
        tx: &rusqlite::Connection,
        version: i64,
        scope: &BrowseScope,
        tree: &ConditionTree,
    ) -> Result<(MatchIds, [u8; 32]), Error> {
        use sha2::{Digest, Sha256};
        let filter = single_filter(scope, tree);
        let index = if filter.is_some() {
            CachedRatings::current(
                &mut self
                    .inner
                    .readers
                    .ratings
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()),
                tx,
                version,
            )?
        } else {
            None
        };
        if let (Some(SingleFilter::Ratings(mask)), Some(index)) = (&filter, &index) {
            return Ok((
                MatchIds::Rated {
                    index: index.clone(),
                    mask: *mask,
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
                return Ok((MatchIds::ExceptFailed { index, failed }, proof));
            }
        }
        let ids = Self::read_matches(tx, scope, tree, None)?;
        if matches!(filter, Some(SingleFilter::Ratings(_))) {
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
    let mut terms = Vec::new();
    for term in &condition.any {
        if let Term::Tag { tag, similar } = term {
            tags.insert(tag.id.as_str());
            tags.extend(similar.iter().map(|s| s.tag.id.as_str()));
        } else {
            terms.extend(non_tag_term(term, args));
        }
    }
    // One IN clause keeps large tag groups within SQLite's expression depth limit.
    terms.extend(has_any_tag(tags.into_iter(), args));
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
    let list: Vec<String> = ids
        .map(|id| param(args, Value::Text(id.to_owned())))
        .collect();
    (!list.is_empty()).then(|| {
        format!(
            "image.id IN (SELECT image_id FROM effective_tag_mat WHERE tag_id IN ({}))",
            list.join(", ")
        )
    })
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
    Ok(if store::has_search_index(conn)? {
        text_predicate(needle, args, true)
    } else {
        let needle = param(args, Value::Text(needle));
        image_text(&needle, true)
    })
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

fn non_tag_term(term: &Term, args: &mut Vec<Value>) -> Option<String> {
    Some(match term {
        Term::TaggingUnfinished => {
            "image.id IN (SELECT image_id FROM tagging_state WHERE status = 'failed')".to_owned()
        }
        Term::Rating { rating } => return has_any_rating(&rating.ratings),
        Term::Tag { .. } => return None,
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
