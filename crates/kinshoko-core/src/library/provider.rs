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

pub(super) struct CachedMembership {
    data_version: i64,
    scope: BrowseScope,
    tree: ConditionTree,
    value: Arc<Membership>,
}

/// Memberships from one read share a dictionary and a contiguous array of slots.
/// A delta owns its own table, so prior snapshots retain the facts they observed.
#[derive(Debug, Default)]
struct TagTable {
    names: Vec<String>,
    slots: Vec<usize>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct ProviderTags {
    table: Option<Arc<TagTable>>,
    range: std::ops::Range<usize>,
}

impl ProviderTags {
    pub(crate) fn iter(&self) -> TagIter<'_> {
        self.into_iter()
    }
}

#[derive(Clone)]
pub(crate) struct TagIter<'a> {
    slots: std::slice::Iter<'a, usize>,
    names: &'a [String],
}

impl<'a> Iterator for TagIter<'a> {
    type Item = &'a String;

    fn next(&mut self) -> Option<Self::Item> {
        self.slots.next().map(|&slot| &self.names[slot])
    }
}

impl<'a> IntoIterator for &'a ProviderTags {
    type Item = &'a String;
    type IntoIter = TagIter<'a>;

    fn into_iter(self) -> Self::IntoIter {
        match &self.table {
            Some(table) => TagIter {
                slots: table.slots[self.range.clone()].iter(),
                names: &table.names,
            },
            None => TagIter {
                slots: [].iter(),
                names: &[],
            },
        }
    }
}

#[cfg(test)]
impl FromIterator<String> for ProviderTags {
    fn from_iter<I: IntoIterator<Item = String>>(iter: I) -> Self {
        let names: Vec<_> = iter.into_iter().collect();
        let range = 0..names.len();
        Self {
            table: Some(Arc::new(TagTable {
                slots: range.clone().collect(),
                names,
            })),
            range,
        }
    }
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
    pub tags: ProviderTags,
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
            Some(filter::CachedRatings::from_inventory(version, &snapshot));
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

fn delta(conn: &rusqlite::Connection, since: ChangeCursor) -> Result<Option<ProviderDelta>, Error> {
    let Some((cursor, touched)) = changes_since(conn, since)? else {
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
        total: usize::try_from(total).unwrap_or(usize::MAX),
    }))
}

type TagRanges = FastMap<String, std::ops::Range<usize>>;

impl TagTable {
    fn push(&mut self, tag: &str, dictionary: &mut FastMap<String, usize>) {
        let slot = match dictionary.get(tag) {
            Some(&slot) => slot,
            None => {
                let slot = self.names.len();
                self.names.push(tag.to_owned());
                dictionary.insert(tag.to_owned(), slot);
                slot
            }
        };
        self.slots.push(slot);
    }
}

fn tag_ranges(
    conn: &rusqlite::Connection,
    filter: &str,
    args: &[i64],
) -> Result<(TagTable, TagRanges), Error> {
    #[derive(Deserialize)]
    struct TagId<'a>(#[serde(borrow)] std::borrow::Cow<'a, str>);

    let mut table = TagTable::default();
    let mut ranges = TagRanges::default();
    let mut dictionary = FastMap::default();
    let mut stmt = conn.prepare(&format!(
        "SELECT image_id,json_group_array(tag_id) FROM effective_tag_mat{filter} GROUP BY image_id"
    ))?;
    let mut rows = stmt.query(params_from_iter(args))?;
    // Pages of one work can have the same memberships. Bound the temporary
    // keys used to share complete ranges, even when every image is different.
    let mut groups = FastMap::<Box<str>, std::ops::Range<usize>>::default();
    let mut key_bytes = 0;
    loop {
        let row = match rows.next() {
            Ok(Some(row)) => row,
            Ok(None) => return Ok((table, ranges)),
            Err(e) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::TooBig) => break,
            Err(e) => return Err(e.into()),
        };
        let packed = row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?;
        let range = if let Some(range) = groups.get(packed) {
            range.clone()
        } else {
            let start = table.slots.len();
            let tags: Vec<TagId<'_>> =
                serde_json::from_str(packed).map_err(std::io::Error::from)?;
            for tag in tags {
                table.push(&tag.0, &mut dictionary);
            }
            let range = start..table.slots.len();
            if key_bytes + packed.len() <= 4 << 20 && groups.len() < 8192 {
                key_bytes += packed.len();
                groups.insert(packed.into(), range.clone());
            }
            range
        };
        ranges.insert(row.get(0)?, range);
    }
    // A group can exceed SQLite's limit for one value even when every tag is
    // readable. Stream those memberships using the same canonical dictionary.
    table.slots.clear();
    ranges.clear();
    let mut stmt = conn.prepare(&format!(
        "SELECT image_id,tag_id FROM effective_tag_mat{filter} ORDER BY image_id,tag_id"
    ))?;
    let mut rows = stmt.query(params_from_iter(args))?;
    while let Some(row) = rows.next()? {
        let image: String = row.get(0)?;
        let start = table.slots.len();
        table.push(
            row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?,
            &mut dictionary,
        );
        ranges.entry(image).or_insert(start..start).end = start + 1;
    }
    Ok((table, ranges))
}

/// Inventory rows, newest first: every image, or only those the change log names after `since`.
/// Sources keep their insertion order either way, since a set is recognized from the first match.
fn read_images(
    conn: &rusqlite::Connection,
    since: Option<i64>,
) -> Result<Vec<ProviderImage>, Error> {
    let only = |prefix: &str, column: &str| {
        since.map_or_else(String::new, |_| {
            format!(" {prefix} {column} IN (SELECT image_id FROM provider_change WHERE seq > ?1)")
        })
    };
    let args: Vec<i64> = since.into_iter().collect();
    let (table, mut ranges) = tag_ranges(conn, &only("WHERE", "image_id"), &args)?;
    let table = Arc::new(table);
    let mut folders = FastMap::<String, Vec<String>>::default();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,folder_id FROM folder_member{}",
            only("WHERE", "image_id")
        ))?;
        for row in stmt.query_map(params_from_iter(&args), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (image, folder) = row?;
            folders.entry(image).or_default().push(folder);
        }
    }
    let mut sources = FastMap::<String, Vec<(String, String, Option<String>)>>::default();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,source,location,url FROM image_source WHERE (source GLOB 'pixiv:*' OR url IS NOT NULL){} ORDER BY rowid",
            only("AND", "image_id")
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
        only("WHERE", "id")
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
                tags: ranges
                    .remove(&id)
                    .map_or_else(ProviderTags::default, |range| ProviderTags {
                        table: Some(table.clone()),
                        range,
                    }),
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
    fn grouped_memberships_round_trip_arbitrary_text_and_share_equal_groups() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE effective_tag_mat(image_id TEXT,tag_id TEXT,PRIMARY KEY(image_id,tag_id)) WITHOUT ROWID").unwrap();
        let tags = ["", "a\0b", "quote\"slash\\", "é"];
        for image in ["one", "two"] {
            for tag in tags {
                db.execute("INSERT INTO effective_tag_mat VALUES(?1,?2)", [image, tag])
                    .unwrap();
            }
        }
        let (table, ranges) = tag_ranges(&db, "", &[]).unwrap();
        assert_eq!(ranges["one"], ranges["two"]);
        let found: BTreeSet<_> = table.slots[ranges["one"].clone()]
            .iter()
            .map(|&slot| table.names[slot].as_str())
            .collect();
        assert_eq!(found, tags.into_iter().collect());
    }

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
