//! Internal, transaction-consistent provider facts for the application workspace.
//! Queries use the same SQL condition interpreter as Library::browse.
use super::{BrowseScope, ContentRating, Error, Library, filter, rating};
use crate::search::ConditionTree;
use rusqlite::{OptionalExtension, params_from_iter};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::sync::Arc;

pub(crate) use super::filter::MatchIds;

pub(crate) struct Membership {
    pub(crate) ids: Arc<MatchIds>,
    pub(crate) fingerprint: [u8; 32],
}

pub(super) struct CachedMembership {
    data_version: i64,
    scope: BrowseScope,
    tree: ConditionTree,
    value: Arc<Membership>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct ProviderImage {
    pub id: String,
    pub sha256: String,
    pub seq: i64,
    #[serde(default)]
    pub imported_at: i64,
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
    #[serde(skip)]
    pub tags: Vec<String>,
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
    /// Where the change log stood when the inventory was read; `None` without a complete log.
    pub cursor: Option<ChangeCursor>,
}
impl Library {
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
        if let Some(hit) = cache.as_ref()
            && hit.data_version == version
            && hit.scope == *scope
            && hit.tree == *tree
        {
            return Ok(hit.value.clone());
        }
        let (ids, fingerprint) = self.membership_in(&tx, version, scope, tree)?;
        let value = Arc::new(Membership {
            ids: Arc::new(ids),
            fingerprint,
        });
        *cache = Some(CachedMembership {
            data_version: version,
            scope: scope.clone(),
            tree: tree.clone(),
            value: value.clone(),
        });
        Ok(value)
    }

    fn membership_in(
        &self,
        tx: &rusqlite::Connection,
        version: i64,
        scope: &BrowseScope,
        tree: &ConditionTree,
    ) -> Result<(MatchIds, [u8; 32]), Error> {
        use filter::SingleFilter;
        use sha2::{Digest, Sha256};
        let filter = filter::single_filter(scope, tree);
        let index = self
            .inner
            .readers
            .ratings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .filter(|(at, _)| *at == version)
            .map(|(_, index)| index.clone());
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
                filter::include_identity(&mut proof, id);
                failed.insert(row.get(1)?);
            }
            if let Some(index) = index {
                return Ok((MatchIds::ExceptFailed { index, failed }, proof));
            }
        }
        let ids = Self::read_matches(tx, scope, tree, None)?;
        if matches!(filter, Some(SingleFilter::Ratings(_))) {
            for id in &ids {
                filter::include_identity(&mut proof, id);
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
        let mut conn = self.inner.readers.first();
        let tx = conn.transaction()?;
        let version = tx.query_row("PRAGMA main.data_version", [], |r| r.get(0))?;
        let snapshot = full_snapshot(&tx)?;
        tx.finish()?;
        *self
            .inner
            .readers
            .ratings
            .lock()
            .unwrap_or_else(|e| e.into_inner()) =
            filter::RatingIndex::new(&snapshot.images).map(|index| (version, Arc::new(index)));
        Ok(snapshot)
    }

    /// Continue an inventory read at `since` (#147 S7-a). Only the images the change log names
    /// after `since` are read again; the whole inventory is read when the log cannot vouch for
    /// that: no log or a missing trigger, the `since` row trimmed or replaced (a restored file
    /// that took another branch), a gap, or a barrier row.
    pub(crate) fn provider_read(&self, since: ChangeCursor) -> Result<ProviderRead, Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let read = match delta(&tx, since)? {
            Some(delta) => ProviderRead::Delta(delta),
            None => ProviderRead::Full(full_snapshot(&tx)?),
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

fn change_cursor(conn: &rusqlite::Connection) -> Result<Option<ChangeCursor>, Error> {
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

fn full_snapshot(conn: &rusqlite::Connection) -> Result<ProviderSnapshot, Error> {
    let (list_revision, vocabulary_revision) = revisions(conn)?;
    let cursor = change_cursor(conn)?;
    let images = read_images(conn, None)?;
    Ok(ProviderSnapshot {
        list_revision,
        vocabulary_revision,
        images,
        cursor,
    })
}

fn delta(conn: &rusqlite::Connection, since: ChangeCursor) -> Result<Option<ProviderDelta>, Error> {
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
    let (list_revision, vocabulary_revision) = revisions(conn)?;
    let touched = {
        let mut stmt =
            conn.prepare("SELECT DISTINCT image_id FROM provider_change WHERE seq > ?1")?;
        stmt.query_map([since.seq], |r| r.get(0))?
            .collect::<Result<BTreeSet<String>, _>>()?
    };
    let changed = read_images(conn, Some(since.seq))?;
    let total: i64 = conn.query_row("SELECT count(*) FROM image", [], |r| r.get(0))?;
    Ok(Some(ProviderDelta {
        list_revision,
        vocabulary_revision,
        cursor,
        touched,
        changed,
        total: usize::try_from(total).unwrap_or(usize::MAX),
    }))
}

/// Inventory rows, newest first: every image, or only those the change log names after `since`.
/// Sources keep their insertion order either way, since a set is recognized from the first match.
fn read_images(
    conn: &rusqlite::Connection,
    since: Option<i64>,
) -> Result<Vec<ProviderImage>, Error> {
    let only = |column: &str| {
        since.map_or_else(String::new, |_| {
            format!(" WHERE {column} IN (SELECT image_id FROM provider_change WHERE seq > ?1)")
        })
    };
    let args: Vec<i64> = since.into_iter().collect();
    let mut tags = std::collections::HashMap::<String, Vec<String>>::new();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,tag_id FROM effective_tag_mat{}",
            only("image_id")
        ))?;
        let mut rows = stmt.query(params_from_iter(&args))?;
        while let Some(row) = rows.next()? {
            let image = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
            let tag = row.get(1)?;
            if let Some(existing) = tags.get_mut(image) {
                existing.push(tag);
            } else {
                tags.insert(image.to_owned(), vec![tag]);
            }
        }
    }
    let mut folders = std::collections::HashMap::<String, Vec<String>>::new();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,folder_id FROM folder_member{}",
            only("image_id")
        ))?;
        for row in stmt.query_map(params_from_iter(&args), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (image, folder) = row?;
            folders.entry(image).or_default().push(folder);
        }
    }
    let mut sources =
        std::collections::HashMap::<String, Vec<(String, String, Option<String>)>>::new();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,source,location,url FROM image_source{} ORDER BY rowid",
            only("image_id")
        ))?;
        for row in stmt.query_map(params_from_iter(&args), |r| {
            Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))
        })? {
            let (image, record) = row?;
            sources.entry(image).or_default().push(record);
        }
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT id,sha256,seq,width,height,{},deleted_at IS NOT NULL,original_name,imported_at FROM image{} ORDER BY seq DESC",
        rating::effective_image_rank_sql(),
        only("id")
    ))?;
    let images = stmt
        .query_map(params_from_iter(&args), |r| {
            let id: String = r.get(0)?;
            let name = r.get_ref(7)?.as_str()?;
            let records = sources.remove(&id).unwrap_or_default();
            let records: Vec<_> = records
                .iter()
                .map(|(source, location, url)| super::image_set::SourceRecord {
                    source,
                    location,
                    url: url.as_deref(),
                })
                .collect();
            Ok(ProviderImage {
                tags: tags.remove(&id).unwrap_or_default(),
                folders: folders.remove(&id).unwrap_or_default(),
                set: super::image_set::recognize(&records, name),
                id,
                sha256: r.get(1)?,
                seq: r.get(2)?,
                imported_at: r.get(8)?,
                width: r.get(3)?,
                height: r.get(4)?,
                rating: r
                    .get::<_, Option<i64>>(5)?
                    .and_then(ContentRating::from_rank),
                legacy_adult: false,
                deleted: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(images)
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
