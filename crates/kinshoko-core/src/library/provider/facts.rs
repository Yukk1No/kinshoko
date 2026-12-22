//! Effective tag usage of one inventory without a row per membership (#147 S24).
//!
//! `tag_usage` already counts each local tag's images by effective rating rank and trash. A full
//! read keeps that histogram and lists tags image by image only where the workspace cannot count
//! from it: rows whose original another row also holds (read later by
//! [`Library::provider_tags`]) and the rows a change log delta read again. Local tags of one
//! library merged into one shared tag also keep the count of rows carrying any of them, since a
//! row is counted once per shared tag. A library without `tag_usage` lists every row.
use super::tags::Memberships;
use super::{Error, FastMap, ProviderImage, ProviderTags};
use crate::library::{ContentRating, Library};
use crate::search::fast_hash::FastHasher;
use std::collections::BTreeMap;
use std::hash::Hasher;
use std::sync::Arc;

/// Rows per effective rating rank (unrated, general .. explicit) and trash: `[rank + 1][live]`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Usage([[u32; 2]; 5]);

type At = (usize, usize);

impl Usage {
    fn at(rating: Option<ContentRating>, deleted: bool) -> At {
        (rating.map_or(0, |r| r as usize + 1), usize::from(!deleted))
    }

    fn of(image: &ProviderImage) -> At {
        Self::at(image.rating, image.deleted)
    }

    fn add(&mut self, (rank, live): At, n: u32) {
        let slot = &mut self.0[rank][live];
        *slot = slot.saturating_add(n);
    }

    fn sub(&mut self, (rank, live): At, n: u32) {
        let slot = &mut self.0[rank][live];
        debug_assert!(*slot >= n, "tag usage below zero");
        *slot = slot.saturating_sub(n);
    }

    fn minus(mut self, other: &Usage) -> Usage {
        for (rank, row) in other.0.iter().enumerate() {
            for (live, &n) in row.iter().enumerate() {
                self.sub((rank, live), n);
            }
        }
        self
    }

    pub(crate) fn plus(mut self, other: &Usage) -> Usage {
        for (rank, row) in other.0.iter().enumerate() {
            for (live, &n) in row.iter().enumerate() {
                self.add((rank, live), n);
            }
        }
        self
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.iter().flatten().all(|&n| n == 0)
    }

    /// Rows whose effective rating and liveness (`true` outside the trash) `keep` accepts.
    pub(crate) fn count(&self, keep: impl Fn(Option<ContentRating>, bool) -> bool) -> u32 {
        let mut total = 0u32;
        for (rank, row) in self.0.iter().enumerate() {
            let rating = (rank as i64)
                .checked_sub(1)
                .and_then(ContentRating::from_rank);
            for (live, &n) in row.iter().enumerate() {
                if n > 0 && keep(rating, live == 1) {
                    total = total.saturating_add(n);
                }
            }
        }
        total
    }
}

const SHARDS: usize = 64;

/// A map split by key hash, so a delta copies only the shards it changes.
#[derive(Debug, Clone)]
struct Sharded<V>(Vec<Arc<FastMap<String, V>>>);

impl<V> Default for Sharded<V> {
    fn default() -> Self {
        Self((0..SHARDS).map(|_| Arc::new(FastMap::default())).collect())
    }
}

impl<V: Clone> Sharded<V> {
    fn slot(key: &str) -> usize {
        let mut hash = FastHasher::default();
        hash.write(key.as_bytes());
        hash.finish() as usize % SHARDS
    }

    fn get(&self, key: &str) -> Option<&V> {
        self.0[Self::slot(key)].get(key)
    }

    fn shard_mut(&mut self, key: &str) -> &mut FastMap<String, V> {
        Arc::make_mut(&mut self.0[Self::slot(key)])
    }

    fn iter(&self) -> impl Iterator<Item = (&String, &V)> {
        self.0.iter().flat_map(|shard| shard.iter())
    }
}

fn bump(map: &mut Sharded<Usage>, tag: &str, at: At, add: bool) {
    let shard = map.shard_mut(tag);
    match shard.get_mut(tag) {
        Some(usage) if add => usage.add(at, 1),
        Some(usage) => usage.sub(at, 1),
        None => {
            debug_assert!(add, "tag usage below zero");
            if add {
                let mut usage = Usage::default();
                usage.add(at, 1);
                shard.insert(tag.to_owned(), usage);
            }
        }
    }
}

/// `tag_usage` of one library: rows per local tag.
#[derive(Debug, Clone, Default)]
pub(crate) struct TagUsage(Sharded<Usage>);

/// The effective tags of one inventory: listed rows one by one, the rest as a histogram.
#[derive(Debug, Clone, Default)]
pub(crate) struct TagFacts {
    /// Every row of the inventory.
    usage: TagUsage,
    /// The part of `usage` that comes from listed rows.
    listed_usage: Sharded<Usage>,
    listed: Sharded<ProviderTags>,
    /// Per group of merged local tags (sorted), the unlisted rows carrying any of them.
    groups: Arc<BTreeMap<Vec<String>, Usage>>,
    /// Every row is listed: the histogram counts nothing on its own.
    all_listed: bool,
    /// The (catalog, vocabulary) revisions every merged group was counted at.
    settled: Option<(i64, i64)>,
}

impl TagFacts {
    /// Every row listed with its tags, as for a library without `tag_usage`.
    pub(crate) fn listing<'a>(
        rows: impl IntoIterator<Item = (&'a ProviderImage, ProviderTags)>,
    ) -> Self {
        let mut facts = Self {
            all_listed: true,
            ..Self::default()
        };
        for (image, tags) in rows {
            facts.insert_listed(image, tags);
        }
        facts
    }

    pub(crate) fn used(&self, tag: &str) -> bool {
        self.usage
            .0
            .get(tag)
            .is_some_and(|u| u.count(|_, live| live) > 0)
    }

    /// Unlisted rows carrying `tag`.
    pub(crate) fn counted(&self, tag: &str) -> Usage {
        let Some(all) = self.usage.0.get(tag) else {
            return Usage::default();
        };
        self.listed_usage
            .get(tag)
            .map_or(*all, |listed| all.minus(listed))
    }

    /// Every local tag some unlisted row carries, with those rows.
    pub(crate) fn counted_tags(&self) -> impl Iterator<Item = (&str, Usage)> + '_ {
        self.usage
            .0
            .iter()
            .map(|(tag, _)| (tag.as_str(), self.counted(tag)))
            .filter(|(_, usage)| !usage.is_empty())
    }

    pub(crate) fn listed(&self) -> impl Iterator<Item = (&str, &ProviderTags)> + '_ {
        self.listed.iter().map(|(id, tags)| (id.as_str(), tags))
    }

    pub(crate) fn is_listed(&self, id: &str) -> bool {
        self.listed.get(id).is_some()
    }

    /// Unlisted rows carrying any tag of `group`, sorted local tag ids. `None` only if the
    /// snapshot never completed this group, which [`Self::needs_group`] reports.
    pub(crate) fn group(&self, group: &[String]) -> Option<Usage> {
        if self.all_listed {
            return Some(Usage::default());
        }
        self.groups.get(group).copied()
    }

    pub(crate) fn settled(&self) -> Option<(i64, i64)> {
        self.settled
    }

    pub(crate) fn settle(&mut self, at: (i64, i64)) {
        self.settled = Some(at);
    }

    pub(crate) fn needs_group(&self, group: &[String]) -> bool {
        !self.all_listed && !self.groups.contains_key(group)
    }

    /// List a row the histogram did not hold yet: a row a delta read again.
    pub(crate) fn insert_listed(&mut self, image: &ProviderImage, tags: ProviderTags) {
        let at = Usage::of(image);
        for tag in &tags {
            bump(&mut self.usage.0, tag, at, true);
            bump(&mut self.listed_usage, tag, at, true);
        }
        self.listed
            .shard_mut(&image.id)
            .insert(image.id.clone(), tags);
    }

    /// Drop the listing of a row a delta replaces. `false` if the histogram counted the row,
    /// whose former tags are then unknown: the caller reads `tag_usage` again.
    pub(crate) fn remove_listed(&mut self, image: &ProviderImage) -> bool {
        let Some(tags) = self.listed.shard_mut(&image.id).remove(&image.id) else {
            return false;
        };
        let at = Usage::of(image);
        for tag in &tags {
            bump(&mut self.usage.0, tag, at, false);
            bump(&mut self.listed_usage, tag, at, false);
        }
        true
    }

    /// Take a fresh `tag_usage`. The groups counted rows that may have changed; the snapshot
    /// completes them again.
    pub(crate) fn replace_usage(&mut self, usage: TagUsage) {
        self.usage = usage;
        self.groups = Arc::default();
        self.settled = None;
    }

    /// List a row the histogram counts, such as one whose original repeats.
    pub(crate) fn list_counted(&mut self, image: &ProviderImage, tags: ProviderTags) {
        if self.is_listed(&image.id) {
            return;
        }
        let at = Usage::of(image);
        for tag in &tags {
            bump(&mut self.listed_usage, tag, at, true);
        }
        if !self.groups.is_empty() {
            for (group, usage) in Arc::make_mut(&mut self.groups).iter_mut() {
                if tags.iter().any(|tag| group.binary_search(tag).is_ok()) {
                    usage.sub(at, 1);
                }
            }
        }
        self.listed
            .shard_mut(&image.id)
            .insert(image.id.clone(), tags);
    }

    /// Count a group from `all`, every row of the library carrying any of its tags.
    pub(crate) fn add_group<'a>(
        &mut self,
        group: Vec<String>,
        mut all: Usage,
        row: impl Fn(&str) -> Option<&'a ProviderImage>,
    ) {
        for (id, tags) in self.listed.iter() {
            if tags.iter().any(|tag| group.binary_search(tag).is_ok())
                && let Some(image) = row(id.as_str())
            {
                all.sub(Usage::of(image), 1);
            }
        }
        Arc::make_mut(&mut self.groups).insert(group, all);
    }
}

/// Tags the workspace reads after the inventory: see [`Library::provider_tags`].
pub(crate) struct TagTopUp {
    memberships: Memberships,
    /// Every row carrying any tag of each requested group.
    pub(crate) groups: Vec<(Vec<String>, Usage)>,
}

impl TagTopUp {
    pub(crate) fn take(&mut self, id: &str) -> ProviderTags {
        self.memberships.take(id)
    }
}

/// What a delta read of the tags: the rows it read again, and `tag_usage` when it was needed.
pub(crate) struct TagDelta {
    pub(crate) usage: Option<TagUsage>,
    memberships: Memberships,
}

impl TagDelta {
    pub(crate) fn take(&mut self, id: &str) -> ProviderTags {
        self.memberships.take(id)
    }
}

fn usage(conn: &rusqlite::Connection) -> Result<Option<TagUsage>, Error> {
    if !crate::library::store::has_tag_usage(conn)? {
        return Ok(None);
    }
    let mut usage = TagUsage::default();
    let mut stmt = conn.prepare_cached("SELECT tag_id,rank,live,n FROM tag_usage")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let tag = row.get_ref(0)?.as_str().map_err(rusqlite::Error::from)?;
        let rating = ContentRating::from_rank(row.get(1)?);
        let at = Usage::at(rating, row.get::<_, i64>(2)? == 0);
        let n = u32::try_from(row.get::<_, i64>(3)?).unwrap_or(u32::MAX);
        let shard = usage.0.shard_mut(tag);
        match shard.get_mut(tag) {
            Some(counts) => counts.add(at, n),
            None => {
                let mut counts = Usage::default();
                counts.add(at, n);
                shard.insert(tag.to_owned(), counts);
            }
        }
    }
    Ok(Some(usage))
}

/// The tags of a full inventory read: `tag_usage`, or every membership without it.
pub(super) fn read_full(
    conn: &rusqlite::Connection,
    images: &[ProviderImage],
) -> Result<TagFacts, Error> {
    if let Some(usage) = usage(conn)? {
        return Ok(TagFacts {
            usage,
            ..TagFacts::default()
        });
    }
    let mut memberships = Memberships::read(conn, "", &[])?;
    Ok(TagFacts::listing(
        images
            .iter()
            .map(|image| (image, memberships.take(&image.id))),
    ))
}

/// The tags of the rows a delta reads again; `tag_usage` too when `counted` says a row the
/// histogram counted changed. `None` if that is needed and the library has no `tag_usage`.
pub(super) fn read_delta(
    conn: &rusqlite::Connection,
    since: i64,
    counted: bool,
) -> Result<Option<TagDelta>, Error> {
    let usage = if counted {
        match usage(conn)? {
            Some(usage) => Some(usage),
            None => return Ok(None),
        }
    } else {
        None
    };
    let memberships = Memberships::read(
        conn,
        " WHERE image_id IN (SELECT image_id FROM provider_change WHERE seq > ?1)",
        &[since],
    )?;
    Ok(Some(TagDelta { usage, memberships }))
}

impl Library {
    /// The tags of `ids` and the rows carrying any tag of each of `groups`, read in one
    /// transaction; `None` if the library no longer has the inventory of `revisions`.
    pub(crate) fn provider_tags(
        &self,
        ids: &[String],
        groups: &[Vec<String>],
        revisions: (i64, i64),
    ) -> Result<Option<TagTopUp>, Error> {
        // Beside the first connection, which the snapshot's other reads of this library use.
        let mut conn = match self.inner.readers.beside() {
            Some(conn) => conn,
            None => self.inner.readers.get(),
        };
        let tx = conn.transaction()?;
        if super::revisions(&tx)? != revisions {
            return Ok(None);
        }
        let memberships = if ids.is_empty() {
            Memberships::default()
        } else {
            Memberships::of_images(
                &tx,
                &serde_json::to_string(ids).map_err(std::io::Error::from)?,
            )?
        };
        let mut counted = Vec::with_capacity(groups.len());
        {
            let mut stmt = tx.prepare_cached(
                "SELECT coalesce(effective_rank,-1),deleted_at IS NULL,count(*) FROM image
                 WHERE id IN (SELECT image_id FROM effective_tag_mat
                              WHERE tag_id IN (SELECT value FROM json_each(?1)))
                 GROUP BY 1,2",
            )?;
            for group in groups {
                let mut all = Usage::default();
                let json = serde_json::to_string(group).map_err(std::io::Error::from)?;
                let mut rows = stmt.query([json])?;
                while let Some(row) = rows.next()? {
                    let rating = ContentRating::from_rank(row.get(0)?);
                    let n = u32::try_from(row.get::<_, i64>(2)?).unwrap_or(u32::MAX);
                    all.add(Usage::at(rating, row.get::<_, i64>(1)? == 0), n);
                }
                counted.push((group.clone(), all));
            }
        }
        tx.finish()?;
        Ok(Some(TagTopUp {
            memberships,
            groups: counted,
        }))
    }
}

impl Library {
    /// How many of `ids` carry each shared tag; `shared` maps local tags to them. An image
    /// carrying several local tags of one shared tag counts once.
    pub(crate) fn shared_tag_counts_among<'c>(
        &self,
        ids: &[&str],
        shared: &FastMap<&str, &'c str>,
    ) -> Result<BTreeMap<&'c str, u32>, Error> {
        let conn = self.inner.readers.get();
        // CROSS JOIN keeps the rows of one image together.
        let mut stmt = conn.prepare_cached(
            "SELECT j.key,e.tag_id FROM json_each(?1) AS j
             CROSS JOIN effective_tag_mat AS e ON e.image_id=j.value",
        )?;
        let ids = serde_json::to_string(ids).map_err(std::io::Error::from)?;
        let mut rows = stmt.query([ids])?;
        // Per shared tag: images so far, and the last one counted.
        let mut counts = BTreeMap::<&str, (u32, Option<i64>)>::new();
        while let Some(row) = rows.next()? {
            let image: i64 = row.get(0)?;
            let local = row.get_ref(1)?.as_str().map_err(rusqlite::Error::from)?;
            let Some(&id) = shared.get(local) else {
                continue;
            };
            let (count, last) = counts.entry(id).or_default();
            if *last != Some(image) {
                *count += 1;
                *last = Some(image);
            }
        }
        Ok(counts
            .into_iter()
            .map(|(id, (count, _))| (id, count))
            .collect())
    }
}

#[cfg(test)]
impl TagFacts {
    /// Every tag with every row carrying it, listed or not.
    pub(crate) fn usage(&self) -> BTreeMap<String, Usage> {
        self.usage
            .0
            .iter()
            .filter(|(_, usage)| !usage.is_empty())
            .map(|(tag, usage)| (tag.clone(), *usage))
            .collect()
    }

    /// The histogram over `rows`, as `tag_usage` would hold it.
    pub(crate) fn usage_of<'a>(
        rows: impl IntoIterator<Item = (&'a ProviderImage, &'a [String])>,
    ) -> BTreeMap<String, Usage> {
        let mut usage = BTreeMap::<String, Usage>::new();
        for (image, tags) in rows {
            for tag in tags {
                usage
                    .entry(tag.clone())
                    .or_default()
                    .add(Usage::of(image), 1);
            }
        }
        usage
    }

    /// Counts `usage` and lists nothing, as a full read with `tag_usage` does.
    pub(crate) fn counting(usage: &BTreeMap<String, Usage>) -> Self {
        let mut facts = Self::default();
        for (tag, counts) in usage {
            facts.usage.0.shard_mut(tag).insert(tag.clone(), *counts);
        }
        facts
    }
}
