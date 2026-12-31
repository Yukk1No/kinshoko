//! Whole-library conditions answered as a bitmap over the dense sequence index (#147 S22).
//!
//! Each term reads the same facts as its SQL in `filter.rs`, limited to live images:
//! a tag reads `effective_tag_mat`, automatic tagging reads its failed rows, and a
//! rating reads the index's rating bits. Image IDs from SQL map to slots through the
//! index, so no ID set is built. Free text keeps the SQL path.

use super::rating_index::{LIVE_BIT, combine};
use super::*;

/// One condition: any of these, or none of them when `negate`.
#[derive(Default)]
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
                ..Plan::default()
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
    let mut members = index.words_where(LIVE_BIT);
    intersect(conn, &index, plans, &mut members, &mut Masks::default())?;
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

fn mark_tag(
    conn: &Connection,
    index: &RatingIndex,
    tag: &str,
    words: &mut [u64],
) -> Result<(), Error> {
    #[cfg(test)]
    super::super::TAG_READS.update(|n| n + 1);
    mark(
        conn,
        "SELECT image_id FROM effective_tag_mat WHERE tag_id = ?1",
        [tag],
        index,
        words,
    )
}

/// Only sidebar batches allocate slots. Once full, evaluate directly into the scratch mask.
#[derive(Default)]
struct Masks<'a> {
    remaining: usize,
    tags: std::collections::HashMap<&'a str, Vec<u64>>,
    prefixes: std::collections::HashMap<&'a str, Vec<u64>>,
}

impl Masks<'_> {
    fn reserve(&mut self) -> bool {
        if self.remaining == 0 {
            return false;
        }
        self.remaining -= 1;
        true
    }
}

/// Members start live (and, for counts, visible). Negation can only remove bits.
fn intersect<'a>(
    conn: &Connection,
    index: &RatingIndex,
    plans: &[Plan<'a>],
    members: &mut [u64],
    cache: &mut Masks<'a>,
) -> Result<(), Error> {
    for plan in plans {
        // Even a negated disjunction can only remove candidates.
        if members.iter().all(|&word| word == 0) {
            break;
        }
        let mut any = if plan.ranks == 0 {
            vec![0; members.len()]
        } else {
            index.words_where(plan.ranks)
        };
        if plan.failed {
            mark(
                conn,
                "SELECT image_id FROM tagging_state WHERE status = 'failed'",
                rusqlite::params![],
                index,
                &mut any,
            )?;
        }
        for &tag in &plan.tags {
            let bits = if let Some(bits) = cache.tags.get(tag) {
                bits
            } else if cache.reserve() {
                let mut bits = vec![0; members.len()];
                mark_tag(conn, index, tag, &mut bits)?;
                cache.tags.entry(tag).or_insert(bits)
            } else {
                mark_tag(conn, index, tag, &mut any)?;
                continue;
            };
            for (word, mask) in any.iter_mut().zip(bits) {
                *word |= mask;
            }
        }
        if !plan.folders.is_empty() {
            let mut args = Vec::with_capacity(1);
            let sql = folder_matches(&plan.folders, &mut args);
            mark(
                conn,
                &sql,
                rusqlite::params_from_iter(args),
                index,
                &mut any,
            )?;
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
        for (word, any) in members.iter_mut().zip(&any) {
            *word &= if plan.negate { !any } else { *any };
        }
    }
    Ok(())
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

impl Library {
    /// Trees contain only each folder's own conditions, in sidebar order.
    /// Keep all membership reads on the independent count reader's transaction.
    pub(crate) fn smart_folder_totals(
        &self,
        trees: &[(&str, ConditionTree)],
        scopes: &crate::library::ScopePlans,
        sealed: &[&String],
        all: usize,
    ) -> Result<Vec<usize>, Error> {
        use std::collections::HashMap;
        let plans: HashMap<_, _> = trees
            .iter()
            .map(|(id, tree)| (*id, (tree, plan(tree))))
            .collect();
        #[cfg(test)]
        super::super::MATCH_TRANSACTIONS.update(|n| n + 1);
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let index = if plans.values().any(|(_, p)| p.is_some()) {
            let version = tx.query_row("PRAGMA data_version", [], |r| r.get(0))?;
            self.current_ratings(&tx, version)?
        } else {
            None
        };
        let mut cache = Masks::default();
        let visible = index.as_ref().map(|index| {
            let mut words = index.words_where(LIVE_BIT);
            for id in sealed {
                if let Some(seq) = index.live_seq(id) {
                    let n = index.slot(seq);
                    words[n / 64] &= !(1 << (n % 64));
                }
            }
            // Bound retained tag and ancestor bitmaps, including small-map overhead.
            cache.remaining = 16 * 1024 * 1024 / (size_of_val(words.as_slice()) + 128);
            words
        });
        let parents: BTreeSet<_> = trees
            .iter()
            .filter_map(|(id, _)| match scopes.scope(id) {
                crate::library::SmartFolderScope::SmartFolder { id } => Some(id.as_str()),
                _ => None,
            })
            .collect();
        trees
            .iter()
            .map(|(id, _)| {
                let chain = scopes.chain(id)?;
                if chain.iter().all(|key| plans[key].0.conditions.is_empty()) {
                    return Ok(all);
                }
                if let (Some(index), Some(visible)) = (&index, &visible)
                    && chain
                        .iter()
                        .all(|key| plans[key].1.is_some() || plans[key].0.conditions.is_empty())
                {
                    let (base, rest) = match chain
                        .iter()
                        .rposition(|key| cache.prefixes.contains_key(key))
                    {
                        Some(i) => (&cache.prefixes[chain[i]], &chain[i + 1..]),
                        None => (visible, chain.as_slice()),
                    };
                    let mut members = base.clone();
                    for &key in rest {
                        if let Some(plan) = &plans[key].1 {
                            #[cfg(test)]
                            super::super::COUNT_INTERSECTIONS.update(|n| n + 1);
                            intersect(&tx, index, plan, &mut members, &mut cache)?;
                        }
                        if parents.contains(key) && cache.reserve() {
                            cache.prefixes.insert(key, members.clone());
                        }
                    }
                    return Ok(members.iter().map(|w| w.count_ones() as usize).sum());
                }
                // Sparse sequences and mixed text chains keep the full SQL semantics.
                let conditions = chain
                    .into_iter()
                    .flat_map(|key| plans[key].0.conditions.iter().cloned())
                    .collect();
                let ids = Self::read_matches(
                    &tx,
                    &BrowseScope::All,
                    &ConditionTree { conditions },
                    None,
                )?;
                Ok(ids.len() - sealed.iter().filter(|id| ids.contains(**id)).count())
            })
            .collect()
    }
}
