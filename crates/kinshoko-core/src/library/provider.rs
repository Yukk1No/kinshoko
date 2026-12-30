//! Internal, transaction-consistent provider facts for the application workspace.
//! Queries use the same SQL condition interpreter as Library::browse.
use super::{BrowseScope, ContentRating, Error, Library, filter, rating};
use crate::search::ConditionTree;
use crate::search::fast_hash::FastMap;
use rusqlite::{OptionalExtension, params_from_iter};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::Arc;

pub(crate) use super::filter::MatchIds;

pub(crate) struct Membership {
    pub(crate) ids: Arc<MatchIds>,
    pub(crate) fingerprint: [u8; 32],
}

// Two slots, at most 16 MiB of keys and membership payloads per reader.
// The current rating index is already owned by the reader and shared by both.
const SLOT_BYTES: usize = 8 * 1024 * 1024;

impl MatchIds {
    fn cache_bytes(&self) -> usize {
        match self {
            Self::Rated { .. } => 0,
            Self::SeqBits { words, .. } => words.capacity() * size_of::<u64>(),
            // Allow for spare buckets, control bytes and underfilled B-tree nodes.
            Self::ExceptFailed { failed, .. } => failed.capacity() * 24,
            Self::Listed(ids) => ids.iter().map(|id| id.capacity() + 128).sum(),
        }
    }
}

pub(super) struct CachedMembership {
    data_version: i64,
    key: Box<[u8]>,
    value: Arc<Membership>,
}

mod facts;
mod rows;
mod tags;
pub(crate) use facts::{TagDelta, TagFacts, Usage};
use rows::read_images;
pub(crate) use tags::ProviderTags;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct ProviderImage {
    pub id: String,
    pub sha256: String,
    pub seq: i64,
    #[serde(default)]
    pub imported_at: i64,
    /// Only live inventory reads seed the condition index.
    #[serde(skip)]
    pub collected_at: i64,
    pub width: u32,
    pub height: u32,
    /// 有效分级（#223）：是否被封印由工作区按当前的安全模式范围判断，快照不随范围变。
    #[serde(default)]
    pub rating: Option<ContentRating>,
    /// 旧版本缓存的“含成人内容”（那时范围固定为敏感及以上），只在读旧缓存时用。
    /// 旧缓存分不出敏感和成人，按成人算，所以范围选“仅成人”时宁可多遮。
    #[serde(default, rename = "adult", skip_serializing)]
    pub legacy_adult: bool,
    pub deleted: bool,
    /// Only online trash views sort by deletion time. Keep the offline projection unchanged.
    #[serde(default, skip_serializing)]
    pub deleted_at: Option<i64>,
    #[serde(skip)]
    pub folders: Vec<String>,
    /// 所在的图集（#418）；旧缓存里没有，按不在图集里算。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<super::image_set::ImageSetPage>,
}
impl ProviderImage {
    /// 有效分级；旧缓存只知道是否含成人内容，按最严的一档（成人）算，任何范围下都遮蔽、不会漏出。
    pub(crate) fn effective_rating(&self) -> Option<ContentRating> {
        self.rating
            .or(self.legacy_adult.then_some(ContentRating::Explicit))
    }
}

pub(crate) struct ProviderSnapshot {
    pub list_revision: i64,
    pub vocabulary_revision: i64,
    pub images: Vec<ProviderImage>,
    /// Effective tags of `images`, mostly as `tag_usage` counts (#147 S24).
    pub tags: TagFacts,
    /// Where the change log stood when the inventory was read; `None` without a complete log.
    pub cursor: Option<ChangeCursor>,
}
/// The rating index of an inventory read, stored once the rows are at hand.
#[derive(Clone, Copy)]
pub(crate) struct RatingSeed<'a> {
    library: &'a Library,
    version: i64,
}

impl RatingSeed<'_> {
    pub(crate) fn store(self, snapshot: &ProviderSnapshot) {
        let ratings = filter::CachedRatings::from_inventory(self.version, snapshot);
        *self
            .library
            .inner
            .readers
            .ratings
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(ratings);
    }
}

impl Library {
    pub(crate) fn has_search_folder(&self, id: &str) -> Result<bool, Error> {
        Ok(self.inner.readers.get().query_row(
            "SELECT EXISTS (SELECT 1 FROM folder WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )?)
    }

    /// A detached legacy library stays read-only. If it has a registered Eagle
    /// source, old writers can move that source without advancing list_revision.
    pub(crate) fn has_untracked_eagle_source(&self) -> Result<bool, Error> {
        if self.inner.tracks_eagle_paths {
            return Ok(false);
        }
        Ok(self.inner.readers.get().query_row(
            "SELECT EXISTS (SELECT 1 FROM import_source)",
            [],
            |row| row.get(0),
        )?)
    }

    pub(crate) fn provider_revision(&self) -> Result<(i64, i64), Error> {
        Ok(self.inner.readers.get().query_row(
            "SELECT (SELECT value FROM list_revision),(SELECT value FROM vocabulary_revision)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?)
    }

    /// Connection-local version on the reader used for tracked membership.
    pub(crate) fn provider_data_version(&self) -> Result<i64, Error> {
        Ok(self
            .inner
            .readers
            .first()
            .query_row("PRAGMA main.data_version", [], |row| row.get(0))?)
    }
    pub(crate) fn provider_matches(
        &self,
        scope: &BrowseScope,
        tree: &ConditionTree,
    ) -> Result<std::collections::BTreeSet<String>, Error> {
        if let Some(needle) = super::provider_text::literal(tree) {
            return self.refine_text(scope, tree, needle);
        }
        Self::read_matches(&self.inner.readers.get(), scope, tree, None)
    }

    /// A special-condition cursor depends on the matching source IDs. Unrelated
    /// commits may cause another SQL read, but keep the same cursor and sorted rows.
    pub(crate) fn tracked_matches(
        &self,
        scope: &BrowseScope,
        tree: &ConditionTree,
    ) -> Result<Arc<Membership>, Error> {
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let version = tx.query_row("PRAGMA data_version", [], |r| r.get(0))?;
        let mut cache = self
            .inner
            .match_cache
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        // Discard both on a write so the second slot cannot pin an old rating index.
        if cache
            .front()
            .is_some_and(|entry| entry.data_version != version)
        {
            cache.clear();
        }
        // An exact, sized key. A serialization failure simply bypasses caching.
        let key = serde_json::to_vec(&(scope, tree)).ok();
        if let Some(key) = &key
            && let Some(i) = cache.iter().position(|entry| entry.key.as_ref() == key)
        {
            cache.swap(0, i);
            return Ok(cache[0].value.clone());
        }
        let (ids, fingerprint) = self.membership_in(&tx, version, scope, tree)?;
        let value = Arc::new(Membership {
            ids: Arc::new(ids),
            fingerprint,
        });
        if let Some(key) = key
            && key.len().saturating_add(value.ids.cache_bytes()) <= SLOT_BYTES
        {
            cache.truncate(1);
            cache.push_front(CachedMembership {
                data_version: version,
                key: key.into_boxed_slice(),
                value: value.clone(),
            });
        }
        Ok(value)
    }

    pub(super) fn read_matches(
        conn: &rusqlite::Connection,
        scope: &BrowseScope,
        tree: &ConditionTree,
        candidates: Option<&BTreeSet<String>>,
    ) -> Result<BTreeSet<String>, Error> {
        let mut args = Vec::new();
        let all_images = matches!(scope, BrowseScope::All) && candidates.is_none();
        let scope = super::types::scope_sql(conn, scope, &mut args)?;
        let conditions = if let Some(needle) = super::provider_text::literal(tree) {
            if all_images {
                filter::whole_library_text(conn, needle, &mut args)?
            } else if candidates.is_some() {
                filter::candidate_text(needle, &mut args)
            } else {
                filter::sql(tree, &mut args)
            }
        } else {
            filter::sql(tree, &mut args)
        };
        let select = if let Some(ids) = candidates {
            if ids.is_empty() {
                return Ok(BTreeSet::new());
            }
            let params: Vec<_> = ids
                .iter()
                .map(|id| {
                    args.push(rusqlite::types::Value::Text(id.clone()));
                    format!("(?{})", args.len())
                })
                .collect();
            // IN with dozens of IDs can make SQLite scan the entire live-image
            // index. Drive the join from the bounded previous matches instead.
            format!(
                "WITH picked(id) AS (VALUES {}) SELECT image.id FROM picked CROSS JOIN image ON image.id=picked.id",
                params.join(",")
            )
        } else {
            "SELECT image.id FROM image".to_owned()
        };
        let mut stmt = conn.prepare(&format!("{select} WHERE ({scope}) AND ({conditions})"))?;
        Ok(stmt
            .query_map(params_from_iter(&args), |r| r.get(0))?
            .collect::<Result<_, _>>()?)
    }

    /// 这些原图（按 SHA-256）已生成的占位图（#313），一条查询读出；还没有的不在结果里。
    pub(crate) fn placeholders(
        &self,
        shas: &[&str],
    ) -> Result<std::collections::HashMap<String, String>, Error> {
        super::thumbnail::placeholders(&self.inner.readers.get(), shas)
    }

    /// The whole inventory in one read transaction, with the change log position it covers.
    pub(crate) fn provider_snapshot(&self) -> Result<ProviderSnapshot, Error> {
        let (snapshot, seed) = self.provider_inventory()?;
        seed.store(&snapshot);
        Ok(snapshot)
    }

    /// [`Self::provider_snapshot`] before it seeds the rating index from the rows; the caller
    /// seeds it, beside other work on the same rows.
    pub(crate) fn provider_inventory(&self) -> Result<(ProviderSnapshot, RatingSeed<'_>), Error> {
        // 换位置发布期间（#149）等它做完再读，读的途中有移动开始或结束就重读。
        crate::capture_move::barrier::read(&self.inner.info.id, || self.inventory_now())
    }

    fn inventory_now(&self) -> Result<(ProviderSnapshot, RatingSeed<'_>), Error> {
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let version = tx.query_row("PRAGMA main.data_version", [], |r| r.get(0))?;
        let snapshot = std::thread::scope(|scope| {
            // The image sets are read on another connection, beside the rows.
            let sets = std::thread::Builder::new()
                .spawn_scoped(scope, || self.image_sets())
                .ok();
            full_snapshot(&tx, || {
                sets?
                    .join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
            })
        })?;
        tx.finish()?;
        Ok((
            snapshot,
            RatingSeed {
                library: self,
                version,
            },
        ))
    }

    /// [`rows::Sets`] with the revisions they were read at, from a connection other than the
    /// first; `None` when there is none to read them on, or the read failed.
    fn image_sets(&self) -> Option<((i64, i64), rows::Sets)> {
        let mut conn = self.inner.readers.beside()?;
        let tx = conn.transaction().ok()?;
        let at = revisions(&tx).ok()?;
        Some((at, rows::read_sets(&tx).ok()?))
    }

    /// Continue an inventory read at `since` (#147 S7-a). Only the images the change log names
    /// after `since` are read again; the whole inventory is read when the log cannot vouch for
    /// that: no log or a missing trigger, the `since` row trimmed or replaced (a restored file
    /// that took another branch), a gap, or a barrier row. `counted` tells whether the rows the
    /// log names include one the caller's tag histogram counted; then `tag_usage` is read again.
    pub(crate) fn provider_read(
        &self,
        since: ChangeCursor,
        counted: impl Fn(&BTreeSet<String>) -> bool,
    ) -> Result<ProviderRead, Error> {
        crate::capture_move::barrier::read(&self.inner.info.id, || self.read_since(since, &counted))
    }

    fn read_since(
        &self,
        since: ChangeCursor,
        counted: &impl Fn(&BTreeSet<String>) -> bool,
    ) -> Result<ProviderRead, Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let read = match delta(&tx, since, counted)? {
            Some(delta) => ProviderRead::Delta(delta),
            None => ProviderRead::Full(full_snapshot(&tx, || None)?),
        };
        tx.finish()?;
        Ok(read)
    }
}

/// Every trigger that feeds `provider_change`, and the table itself (1038).
const CHANGE_LOG: [&str; 17] = [
    "provider_change",
    "provider_change_trim",
    "provider_change_image_insert",
    "provider_change_image_delete",
    "provider_change_image_update",
    "provider_change_source_insert",
    "provider_change_source_delete",
    "provider_change_source_update",
    "provider_change_member_insert",
    "provider_change_member_delete",
    "provider_change_member_update",
    "provider_change_tag_fact_insert",
    "provider_change_tag_fact_delete",
    "provider_change_tag_fact_update",
    "provider_change_decision_insert",
    "provider_change_decision_delete",
    "provider_change_decision_update",
];

/// Whether this file logs every provider change. A library that predates the log, or lost one
/// of its triggers, is always read in full.
pub(super) fn tracks_changes(conn: &rusqlite::Connection) -> Result<bool, Error> {
    let names: Vec<_> = CHANGE_LOG.iter().map(|name| format!("'{name}'")).collect();
    Ok(conn.query_row(
        &format!(
            "SELECT count(*) = {} FROM sqlite_schema WHERE name IN ({})",
            CHANGE_LOG.len(),
            names.join(",")
        ),
        [],
        |row| row.get(0),
    )?)
}

/// The last change log row a read covers. `nonce` tells two files apart that reached the same
/// `seq` on different branches, such as two restored copies of one backup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ChangeCursor {
    seq: i64,
    nonce: i64,
}

pub(super) fn change_cursor(conn: &rusqlite::Connection) -> Result<Option<ChangeCursor>, Error> {
    if !tracks_changes(conn)? {
        return Ok(None);
    }
    Ok(conn
        .query_row(
            "SELECT seq, nonce FROM provider_change ORDER BY seq DESC LIMIT 1",
            [],
            |r| {
                Ok(ChangeCursor {
                    seq: r.get(0)?,
                    nonce: r.get(1)?,
                })
            },
        )
        .optional()?)
}

pub(crate) enum ProviderRead {
    Full(ProviderSnapshot),
    Delta(ProviderDelta),
}

/// What changed after a cursor, read in one transaction with the revisions it reaches.
pub(crate) struct ProviderDelta {
    pub list_revision: i64,
    pub vocabulary_revision: i64,
    pub cursor: ChangeCursor,
    /// Every image the log names after the cursor, whether it still exists or not.
    pub touched: BTreeSet<String>,
    /// The current rows of the touched images that still exist, newest first.
    pub changed: Vec<ProviderImage>,
    /// The tags of `changed`, and `tag_usage` if the caller asked for it.
    pub tags: TagDelta,
    /// How many images the library holds now; a patched inventory must hold as many.
    pub total: usize,
}

fn revisions(conn: &rusqlite::Connection) -> Result<(i64, i64), Error> {
    Ok(conn.query_row(
        "SELECT (SELECT value FROM list_revision),(SELECT value FROM vocabulary_revision)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?)
}

/// `beside`: the image sets read on another connection, used when read at the same revisions.
fn full_snapshot(
    conn: &rusqlite::Connection,
    beside: impl FnOnce() -> Option<((i64, i64), rows::Sets)>,
) -> Result<ProviderSnapshot, Error> {
    let (list_revision, vocabulary_revision) = revisions(conn)?;
    let cursor = change_cursor(conn)?;
    let mut images = read_images(conn, None)?;
    let sets = match beside() {
        Some((at, sets)) if at == (list_revision, vocabulary_revision) => sets,
        _ => rows::read_sets(conn)?,
    };
    rows::with_sets(&mut images, sets);
    let tags = facts::read_full(conn, &images)?;

    Ok(ProviderSnapshot {
        list_revision,
        vocabulary_revision,
        images,
        tags,
        cursor,
    })
}

pub(super) fn changes_since(
    conn: &rusqlite::Connection,
    since: ChangeCursor,
) -> Result<Option<(ChangeCursor, BTreeSet<String>)>, Error> {
    let Some(cursor) = change_cursor(conn)? else {
        return Ok(None);
    };
    let anchor: Option<i64> = conn
        .query_row(
            "SELECT nonce FROM provider_change WHERE seq=?1",
            [since.seq],
            |r| r.get(0),
        )
        .optional()?;
    if anchor != Some(since.nonce) || cursor.seq < since.seq {
        return Ok(None);
    }
    let (rows, named): (i64, i64) = conn.query_row(
        "SELECT count(*), count(image_id) FROM provider_change WHERE seq > ?1",
        [since.seq],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if rows != cursor.seq - since.seq || named != rows {
        return Ok(None);
    }
    let touched = {
        let mut stmt =
            conn.prepare("SELECT DISTINCT image_id FROM provider_change WHERE seq > ?1")?;
        stmt.query_map([since.seq], |r| r.get(0))?
            .collect::<Result<BTreeSet<String>, _>>()?
    };
    Ok(Some((cursor, touched)))
}

fn delta(
    conn: &rusqlite::Connection,
    since: ChangeCursor,
    counted: impl Fn(&BTreeSet<String>) -> bool,
) -> Result<Option<ProviderDelta>, Error> {
    let Some((cursor, touched)) = changes_since(conn, since)? else {
        return Ok(None);
    };
    let Some(tags) = facts::read_delta(conn, since.seq, counted(&touched))? else {
        return Ok(None);
    };
    let (list_revision, vocabulary_revision) = revisions(conn)?;
    let changed = read_images(conn, Some(since.seq))?;
    let total: i64 = conn.query_row("SELECT count(*) FROM image", [], |r| r.get(0))?;
    Ok(Some(ProviderDelta {
        list_revision,
        vocabulary_revision,
        cursor,
        touched,
        changed,
        tags,
        total: usize::try_from(total).unwrap_or(usize::MAX),
    }))
}

impl Library {
    /// A manual-only label must keep its own identity. Decisions on other
    /// images cannot disqualify an automatic spelling. Probe only the IDs
    /// carrying positive decisions, using the inverted membership index.
    pub(crate) fn protected_tags(&self, expected: (i64, i64)) -> Result<BTreeSet<String>, Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        if revisions(&tx)? != expected {
            return Err(Error::CursorExpired);
        }
        let mut stmt = tx.prepare(
            "WITH manual AS (SELECT DISTINCT tag_id FROM tag_decision WHERE decision IN ('add','conflict'))
             SELECT tag_id FROM manual m WHERE NOT EXISTS (
                 SELECT 1 FROM effective_tag_mat e JOIN image i ON i.id=e.image_id
                 WHERE e.tag_id=m.tag_id AND i.deleted_at IS NULL AND NOT EXISTS (
                     SELECT 1 FROM tag_decision d WHERE d.image_id=e.image_id AND d.tag_id=e.tag_id
                 )
             )"
        )?;
        Ok(stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::SafeModeScope;

    #[test]
    fn an_old_cache_entry_marked_adult_is_sealed_under_every_scope() {
        let image: ProviderImage = serde_json::from_str(
            r#"{"id":"i","sha256":"s","seq":1,"width":1,"height":1,"adult":true,"deleted":false}"#,
        )
        .unwrap();
        for scope in [
            SafeModeScope::Sensitive,
            SafeModeScope::Questionable,
            SafeModeScope::Explicit,
        ] {
            assert!(image.effective_rating().is_some_and(|r| scope.covers(r)));
        }
    }
}
