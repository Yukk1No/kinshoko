//! Whole-library conditions answered as a bitmap over the dense sequence index (#147 S22).
//!
//! Each term reads the same facts as its SQL in `filter.rs`, limited to live images:
//! a tag reads `effective_tag_mat`, automatic tagging reads its failed rows, and a
//! rating reads the index's rating bits. Image IDs from SQL map to slots through the
//! index, so no ID set is built. Free text keeps the SQL path.

use super::rating_index::{LIVE_BIT, combine};
use super::*;

/// One condition: any of these, or none of them when `negate`.
pub(super) struct Plan<'a> {
    negate: bool,
    tags: BTreeSet<&'a str>,
    ranks: u8,
    failed: bool,
    collected: Vec<(Option<i64>, Option<i64>)>,
    folders: BTreeSet<&'a str>,
}

/// The conditions of a tree that has no free text, or `None`.
pub(super) fn plan(tree: &ConditionTree) -> Option<Vec<Plan<'_>>> {
    if tree.conditions.is_empty() {
        return None;
    }
    tree.conditions
        .iter()
        .map(|condition| {
            let mut plan = Plan {
                negate: condition.negate,
                tags: BTreeSet::new(),
                ranks: 0,
                failed: false,
                collected: Vec::new(),
                folders: BTreeSet::new(),
            };
            for term in &condition.any {
                match term {
                    Term::Tag { tag, similar } => {
                        plan.tags.insert(tag.id.as_str());
                        plan.tags.extend(similar.iter().map(|s| s.tag.id.as_str()));
                    }
                    Term::Group { tags, .. } => {
                        plan.tags.extend(tags.iter().map(|t| t.id.as_str()))
                    }
                    Term::Folder { id, .. } => {
                        plan.folders.insert(id.as_str());
                    }
                    Term::Rating { rating } => {
                        for r in &rating.ratings {
                            plan.ranks |= 1_u8 << r.rank();
                        }
                    }
                    Term::TaggingUnfinished => plan.failed = true,
                    Term::Collected { after, before } => plan.collected.push((*after, *before)),
                    Term::Text { .. } | Term::SourceLink { .. } => return None,
                }
            }
            Some(plan)
        })
        .collect()
}

pub(super) fn evaluate(
    conn: &Connection,
    index: Arc<RatingIndex>,
    plans: &[Plan<'_>],
) -> Result<(MatchIds, [u8; 32]), Error> {
    let live = index.words_where(LIVE_BIT);
    let mut members = live.clone();
    for plan in plans {
        let mut any = if plan.ranks == 0 {
            vec![0; live.len()]
        } else {
            index.words_where(plan.ranks)
        };
        if plan.failed {
            mark(
                conn,
                "SELECT image_id FROM tagging_state WHERE status = 'failed'",
                rusqlite::params![],
                &index,
                &mut any,
            )?;
        }
        for tag in &plan.tags {
            mark(
                conn,
                "SELECT image_id FROM effective_tag_mat WHERE tag_id = ?1",
                rusqlite::params![tag],
                &index,
                &mut any,
            )?;
        }
        if !plan.folders.is_empty() {
            let members = folder_tree_members("?1");
            for folder in &plan.folders {
                mark(conn, &members, [folder], &index, &mut any)?;
            }
        }
        if !plan.collected.is_empty() {
            for (slot, (&mask, &time)) in index
                .masks
                .iter()
                .zip(index.collected_at.iter())
                .enumerate()
            {
                if mask & LIVE_BIT != 0
                    && plan.collected.iter().any(|(after, before)| {
                        after.is_none_or(|start| time >= start)
                            && before.is_none_or(|end| time < end)
                    })
                {
                    any[slot / 64] |= 1 << (slot % 64);
                }
            }
        }
        for ((word, any), live) in members.iter_mut().zip(&any).zip(&live) {
            *word &= if plan.negate { live & !any } else { *any };
        }
    }
    let count = members.iter().map(|w| w.count_ones() as usize).sum();
    let proof = index.proof_of(&members);
    Ok((
        MatchIds::SeqBits {
            index,
            words: members,
            count,
            cursor: change_cursor(conn)?,
        },
        proof,
    ))
}

/// Set the slot of every live image the query names. An image named twice
/// (several matching tags or failed sources) keeps one bit.
fn mark(
    conn: &Connection,
    sql: &str,
    params: impl rusqlite::Params,
    index: &RatingIndex,
    words: &mut [u64],
) -> Result<(), Error> {
    let mut stmt = conn.prepare_cached(sql)?;
    let mut rows = stmt.query(params)?;
    while let Some(row) = rows.next()? {
        if let Ok(id) = row.get_ref(0)?.as_str()
            && let Some(seq) = index.live_seq(id)
        {
            let n = index.slot(seq);
            words[n / 64] |= 1 << (n % 64);
        }
    }
    Ok(())
}

pub(super) fn has(words: &[u64], index: &RatingIndex, seq: i64) -> bool {
    index.offset(seq).is_some_and(|n| {
        words
            .get(n / 64)
            .is_some_and(|word| (word >> (n % 64)) & 1 != 0)
    })
}

impl RatingIndex {
    /// One bit per slot whose mask shares a bit with `bits`.
    fn words_where(&self, bits: u8) -> Vec<u64> {
        let mut words = vec![0; self.masks.len().div_ceil(64)];
        for (n, mask) in self.masks.iter().enumerate() {
            if mask & bits != 0 {
                words[n / 64] |= 1 << (n % 64);
            }
        }
        words
    }

    /// The XOR of the members' ID digests: equal to `include_identity` over their IDs.
    fn proof_of(&self, words: &[u64]) -> [u8; 32] {
        let mut proof = [0; 32];
        for (w, word) in words.iter().enumerate() {
            let mut rest = *word;
            while rest != 0 {
                combine(
                    &mut proof,
                    &self.digests[w * 64 + rest.trailing_zeros() as usize],
                );
                rest &= rest - 1;
            }
        }
        proof
    }
}
