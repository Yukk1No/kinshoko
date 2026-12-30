//! Worker-thread queries. Only confirmed, unstacked workspace pages supply cache keys.
//! Cache ownership precedes session locks. Never prune from a filtered snapshot.
use std::{
    collections::{BTreeMap, HashSet},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
    },
};

use sha2::{Digest, Sha256};

use super::{
    Cache, CacheUnavailable, Features, Key, Rows, sample,
    similar_ref::{self, Reference, Spatial},
    source_match::{Fingerprint, Index},
};
use crate::{
    VisibilityPermit, WorkspaceSession,
    error_projection::Failure,
    library::{Error, extract_palette},
    safe_mode::LensStale,
    session::{Grant, Hold, PaletteReadiness, WorkspaceLensError},
    workspace::{WorkspaceQuery, WorkspaceSourceTarget},
};

#[derive(Clone, Copy)]
pub enum Seed<'a> {
    Bytes(&'a [u8]),
    /// Library and image IDs. The candidate scope need not include this library.
    Image(&'a str, &'a str),
}

#[derive(Debug)]
pub enum QueryError {
    Cancelled,
    Stale,
    InvalidImage,
    IndexTooLarge,
    Workspace(WorkspaceLensError),
}

impl From<LensStale> for QueryError {
    fn from(_: LensStale) -> Self {
        Self::Stale
    }
}

impl From<WorkspaceLensError> for QueryError {
    fn from(e: WorkspaceLensError) -> Self {
        match e {
            WorkspaceLensError::CursorExpired | WorkspaceLensError::LensStale(_) => Self::Stale,
            e => Self::Workspace(e),
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct Hit {
    pub library_id: String,
    pub image_id: String,
    /// Independent geometric inliers for source, normalized similarity for reference.
    pub score: f32,
}

#[derive(Debug, Default)]
pub struct Report {
    pub hits: Vec<Hit>,
    pub failures: BTreeMap<String, Failure>,
}

type Groups = BTreeMap<String, Vec<WorkspaceSourceTarget>>;

struct Query<'a> {
    session: &'a WorkspaceSession,
    grant: &'a Grant,
    cancel: &'a AtomicBool,
}

impl Query<'_> {
    fn check(&self) -> Result<(), QueryError> {
        if self.cancel.load(Ordering::Acquire) {
            return Err(QueryError::Cancelled);
        }
        if !self.session.is_grant_current(self.grant) {
            return Err(QueryError::Stale);
        }
        Ok(())
    }

    fn snapshot(&self) -> Result<(String, Groups), QueryError> {
        let mut groups = Groups::new();
        let mut query = WorkspaceQuery {
            limit: 1000,
            ..Default::default()
        };
        let mut revision: Option<String> = None;
        loop {
            self.check()?;
            let page = self
                .session
                .with_lens(self.grant.on(), Hold::Confirmed, |w, d, c| {
                    let rows = w.browse_rows(d, c, &query, self.grant.on())?;
                    w.confirm(d, c, rows)
                })?;
            let current = page.status.revision;
            if revision.as_ref().is_some_and(|old| old != &current) {
                return Err(QueryError::Stale);
            }
            for card in page.cards {
                for s in card.sources {
                    if s.deleted || !s.matches || s.unavailable.is_some() {
                        continue;
                    }
                    groups
                        .entry(s.library_id.clone())
                        .or_default()
                        .push(WorkspaceSourceTarget {
                            library_id: s.library_id,
                            image_id: s.image_id,
                            content_id: card.id.clone(),
                        });
                }
            }
            if page.next_cursor.is_none() {
                return Ok((current, groups));
            }
            revision = Some(current);
            query.cursor = page.next_cursor;
        }
    }

    fn original(&self, library: &str, key: &Key) -> Result<Vec<u8>, Failure> {
        let image = &key.image_id;
        self.session
            .read_image::<_, WorkspaceLensError>(library, image, |access| {
                let read = || -> Result<_, Error> {
                    const LIMIT: u64 = 256 * 1024 * 1024;
                    let path = access.library().original_path(image)?;
                    let mut bytes = Vec::new();
                    let file = std::fs::File::open(path)?;
                    file.take(LIMIT + 1).read_to_end(&mut bytes)?;
                    if bytes.len() as u64 > LIMIT {
                        return Err(Error::Io(io::Error::other("visual input too large")));
                    }
                    if Sha256::digest(&bytes)[..] != key.sha {
                        return Err(Error::SourceChanged);
                    }
                    Ok(bytes)
                };
                Ok(read())
            })
            .map_err(Failure::project)?
            .map_err(Failure::project)
    }

    fn library(
        &self,
        id: &str,
        sources: &[WorkspaceSourceTarget],
        similar: bool,
    ) -> Result<Vec<Candidate>, Failure> {
        // Registry IDs must never select a parent or an absolute cache location.
        if id.is_empty()
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        {
            return Err(io_failure(io::ErrorKind::InvalidInput.into()));
        }
        let dir = self.session.device_dir().join("visual-search").join(id);
        std::fs::create_dir_all(&dir).map_err(io_failure)?;
        // Recovery may replace the database. Keep one owner from open through
        // close, without serializing decoding in unrelated libraries.
        let owner = cache_owner(&dir);
        let _lease = owner.lock().unwrap_or_else(|e| e.into_inner());
        if self.check().is_err() {
            return Ok(Vec::new());
        }
        #[cfg(test)]
        CACHE_OPENS.set(CACHE_OPENS.get() + 1);
        let mut cache = Cache::open(&dir).map_err(cache_failure)?;
        let mut out = Vec::new();
        for batch in sources.chunks(256) {
            if self.check().is_err() {
                break;
            }
            let keys = batch.iter().map(key).collect::<Result<Vec<_>, _>>()?;
            let mut rows = cache.read(&keys).map_err(cache_failure)?;
            let mut palettes = vec![None; batch.len()];
            if similar {
                let view = self
                    .session
                    .read_palettes(self.grant.on(), batch)
                    .map_err(Failure::project)?;
                for (i, state) in view.entries {
                    if let PaletteReadiness::Ready(card) = state {
                        palettes[i] = Some(card);
                    }
                }
            }
            let mut writes = Rows::new();
            for ((source, key), mut palette) in batch.iter().zip(keys).zip(palettes) {
                if self.check().is_err() {
                    return Ok(Vec::new());
                }
                let mut features = rows.remove(&key);
                if features.is_none() || (similar && palette.is_none()) {
                    let Ok(bytes) = self.original(id, &key) else {
                        // A missing or replaced file does not invalidate its siblings.
                        continue;
                    };
                    if similar && palette.is_none() {
                        palette = extract_palette(&bytes).ok();
                    }
                    if features.is_none() {
                        let Some(gray) = sample(&bytes) else { continue };
                        let Some(grid) = Spatial::extract(&gray) else {
                            continue;
                        };
                        let fresh = Arc::new(Features {
                            source: Fingerprint::extract(&gray),
                            similar: grid,
                        });
                        writes.insert(key.clone(), fresh.clone());
                        features = Some(fresh);
                    }
                }
                let Some(features) = features else { continue };
                let reference = palette.and_then(|p| Reference::new(features.similar, &p, 0));
                if !similar || reference.is_some() {
                    out.push(Candidate {
                        target: source.clone(),
                        features,
                        reference,
                    });
                }
            }
            if !writes.is_empty() {
                cache
                    .write(&writes, || self.check().is_err())
                    .map_err(cache_failure)?;
            }
        }
        Ok(out)
    }
}

fn io_failure(e: io::Error) -> Failure {
    Failure::project(Error::Io(e))
}

#[cfg(test)]
thread_local! {
    static CACHE_OPENS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn cache_owner(dir: &Path) -> Arc<Mutex<()>> {
    static OWNERS: Mutex<BTreeMap<PathBuf, Weak<Mutex<()>>>> = Mutex::new(BTreeMap::new());
    let mut owners = OWNERS.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(owner) = owners.get(dir).and_then(Weak::upgrade) {
        return owner;
    }
    owners.retain(|_, owner| owner.strong_count() > 0);
    let owner = Arc::new(Mutex::new(()));
    owners.insert(dir.to_owned(), Arc::downgrade(&owner));
    owner
}

fn cache_failure(_: CacheUnavailable) -> Failure {
    io_failure(io::Error::other("visual cache unavailable"))
}

fn key(source: &WorkspaceSourceTarget) -> Result<Key, Failure> {
    let mut sha = [0; 32];
    let hex = &source.content_id;
    if hex.len() != 64 || !hex.is_ascii() {
        return Err(io_failure(io::ErrorKind::InvalidData.into()));
    }
    for (i, byte) in sha.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16)
            .map_err(|_| io_failure(io::ErrorKind::InvalidData.into()))?;
    }
    Ok(Key {
        image_id: source.image_id.clone(),
        sha,
    })
}

struct Candidate {
    target: WorkspaceSourceTarget,
    features: Arc<Features>,
    reference: Option<Reference>,
}

impl WorkspaceSession {
    /// None searches all visible libraries. An empty slice selects none.
    pub fn find_source(
        &self,
        bytes: &[u8],
        scope: Option<&[&str]>,
        cancel: &AtomicBool,
    ) -> Result<Report, QueryError> {
        self.visual_query(Seed::Bytes(bytes), scope, cancel, false)
    }

    pub fn find_similar(
        &self,
        seed: Seed<'_>,
        scope: Option<&[&str]>,
        cancel: &AtomicBool,
    ) -> Result<Report, QueryError> {
        self.visual_query(seed, scope, cancel, true)
    }

    fn visual_query(
        &self,
        seed: Seed<'_>,
        scope: Option<&[&str]>,
        cancel: &AtomicBool,
        similar: bool,
    ) -> Result<Report, QueryError> {
        VisibilityPermit::commit(
            self,
            |grant| {
                let q = Query {
                    session: self,
                    grant,
                    cancel,
                };
                let (revision, groups) = q.snapshot()?;
                let mut report = Report::default();
                q.check()?;
                let owned;
                let bytes = match seed {
                    Seed::Bytes(bytes) => bytes,
                    Seed::Image(lib, image) => {
                        // A hidden or missing seed gives no information about its existence.
                        let Some(source) = groups
                            .get(lib)
                            .and_then(|rows| rows.iter().find(|s| s.image_id == image))
                        else {
                            return Ok((revision, report));
                        };
                        match key(source).and_then(|k| q.original(lib, &k)) {
                            Ok(bytes) => owned = bytes,
                            Err(failure) => {
                                report.failures.insert(lib.to_owned(), failure);
                                return Ok((revision, report));
                            }
                        }
                        &owned
                    }
                };
                let gray = sample(bytes).ok_or(QueryError::InvalidImage)?;
                let digest = format!("{:x}", Sha256::digest(bytes));
                let mut seen = HashSet::new();
                if similar {
                    seen.insert(digest);
                }
                let mut targets = Vec::new();
                let mut bank = Vec::new();
                let mut refs = Vec::new();
                if similar {
                    let grid = Spatial::extract(&gray).ok_or(QueryError::InvalidImage)?;
                    let palette = extract_palette(bytes).map_err(|_| QueryError::InvalidImage)?;
                    refs.push(Reference::new(grid, &palette, 0).ok_or(QueryError::InvalidImage)?);
                }
                for (id, sources) in groups {
                    q.check()?;
                    if scope.is_some_and(|ids| !ids.contains(&id.as_str())) {
                        continue;
                    }
                    match q.library(&id, &sources, similar) {
                        Err(failure) => {
                            report.failures.insert(id, failure);
                        }
                        Ok(rows) => {
                            for row in rows {
                                if !seen.insert(row.target.content_id.clone()) {
                                    continue;
                                }
                                if let Some(reference) = row.reference {
                                    refs.push(reference);
                                } else {
                                    let features =
                                        Arc::into_inner(row.features).ok_or(QueryError::Stale)?;
                                    bank.push(features.source);
                                }
                                targets.push(row.target);
                            }
                        }
                    }
                }
                q.check()?;
                let hit = |i: usize, score| Hit {
                    library_id: targets[i].library_id.clone(),
                    image_id: targets[i].image_id.clone(),
                    score,
                };
                if similar {
                    report.hits = similar_ref::scan(&refs, 0)
                        .into_iter()
                        .map(|m| hit(m.row - 1, m.score))
                        .collect();
                } else if !bank.is_empty() {
                    let index = Index::build(&bank).ok_or(QueryError::IndexTooLarge)?;
                    let mut scores = vec![0; bank.len()];
                    let mut rotated = gray;
                    for _ in 0..4 {
                        q.check()?;
                        for m in index.search(&rotated) {
                            scores[m.row] = scores[m.row].max(m.inliers);
                        }
                        rotated = image::imageops::rotate90(&rotated);
                    }
                    let mut matches: Vec<_> = scores
                        .into_iter()
                        .enumerate()
                        .filter(|&(_, n)| n > 0)
                        .collect();
                    matches.sort_by_key(|&(_, n)| std::cmp::Reverse(n));
                    report.hits = matches
                        .into_iter()
                        .take(5)
                        .map(|(i, n)| hit(i, n as f32))
                        .collect();
                }
                Ok((revision, report))
            },
            |_, (revision, report)| {
                let current = self.with_workspace_resources(|w, d, c| {
                    w.status(d, c, self.safe_mode().current().on)
                })?;
                if current.revision != revision {
                    return Err(QueryError::Stale);
                }
                if cancel.load(Ordering::Acquire) {
                    return Err(QueryError::Cancelled);
                }
                Ok(report)
            },
        )
    }
}

// The core crate disables Cargo's automatic integration-test discovery.
// Run the same public-interface fixture under the visual_search filter.
#[cfg(test)]
mod integration {
    use crate as kinshoko_core;
    include!("../../tests/v14_visual_search_integration.rs");
}
