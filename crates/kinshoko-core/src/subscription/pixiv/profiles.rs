use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{SyncSender, sync_channel};
use std::sync::{Arc, Mutex};

use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use super::{IMAGE_HOST, PixivAccount, RequestEpoch, images};
use crate::subscription::{SourceError, SourceId, Store, StoreError};

const TTL: i64 = 7 * 24 * 60 * 60 * 1_000;
const QUEUE_CAPACITY: usize = 512;
const MAX_SUMMARIES: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ArtistSummary {
    pub user_id: String,
    pub name: Option<String>,
    pub avatar: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum ArtistDetail {
    Fresh {
        artist: ArtistSummary,
        bio: Option<String>,
    },
    Cached {
        artist: ArtistSummary,
        bio: Option<String>,
        #[ts(as = "crate::error_projection::ErrorKind")]
        reason: crate::error_projection::Failure,
    },
}

pub struct ProfileRead {
    pub artist: ArtistSummary,
    pub bio: Option<String>,
    pub fallback: Option<SourceError>,
}

#[derive(Debug, Clone)]
pub enum ProfileError {
    Source(SourceError),
    NotFound,
}

impl From<SourceError> for ProfileError {
    fn from(reason: SourceError) -> Self {
        Self::Source(reason)
    }
}

impl std::fmt::Display for ProfileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Source(reason) => write!(f, "pixiv request failed: {reason:?}"),
            Self::NotFound => f.write_str("no such pixiv artist"),
        }
    }
}

#[derive(Clone)]
pub struct Profile {
    row: Row,
    user_id: String,
}

impl Profile {
    pub(super) fn fresh_at(&self, now: i64) -> bool {
        self.row
            .detail
            .as_ref()
            .and_then(|d| d.value.fetched_at)
            .and_then(|fetched| now.checked_sub(fetched))
            .is_some_and(|age| (0..TTL).contains(&age))
    }

    fn has_content(&self) -> bool {
        self.row.name.is_some()
            || self.row.avatar.is_some()
            || self
                .row
                .detail
                .as_ref()
                .is_some_and(|d| d.value.fetched_at.is_some())
    }

    pub(super) fn into_read(
        self,
        reason: Option<SourceError>,
    ) -> Result<ProfileRead, ProfileError> {
        if let Some(reason) = &reason
            && (!self.has_content() || !allows_cached(reason))
        {
            return Err(reason.clone().into());
        }
        let bio = self.row.detail.as_ref().and_then(|d| d.value.bio.clone());
        let artist = self.row.summary(self.user_id);
        Ok(ProfileRead {
            artist,
            bio,
            fallback: reason,
        })
    }

    pub(super) fn merge(&mut self, row: Row) {
        self.row.merge(row);
    }
}

fn allows_cached(reason: &SourceError) -> bool {
    matches!(
        reason,
        SourceError::RateLimited
            | SourceError::Network
            | SourceError::Unreadable
            | SourceError::Status { .. }
            | SourceError::Busy
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Timed<T> {
    at: i64,
    value: T,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Detail {
    fetched_at: Option<i64>,
    bio: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct Row {
    name: Option<Timed<String>>,
    avatar: Option<Timed<String>>,
    detail: Option<Timed<Detail>>,
}

impl Row {
    fn merge(&mut self, other: Row) {
        fn latest<T>(field: &mut Option<Timed<T>>, new: Option<Timed<T>>) {
            if let Some(new) = new
                && field.as_ref().is_none_or(|old| old.at <= new.at)
            {
                *field = Some(new);
            }
        }
        latest(&mut self.name, other.name);
        latest(&mut self.avatar, other.avatar);
        latest(&mut self.detail, other.detail);
    }

    fn summary(self, user_id: String) -> ArtistSummary {
        ArtistSummary {
            user_id,
            name: self.name.map(|name| name.value),
            avatar: self.avatar.map(|avatar| avatar.value),
        }
    }

    pub(super) fn observe(user: &Value, at: i64) -> Option<(String, Row)> {
        let id = match &user["id"] {
            Value::Number(number) => normalize_user_id(&number.to_string()),
            Value::String(id) => normalize_user_id(id),
            _ => None,
        }?;
        let name = text(&user["name"]).map(|value| Timed { at, value });
        let avatar = user["profile_image_urls"]["medium"]
            .as_str()
            .and_then(|url| url.strip_prefix(IMAGE_HOST))
            .and_then(images::image_url)
            .map(|value| Timed { at, value });
        Some((
            id,
            Row {
                name,
                avatar,
                detail: None,
            },
        ))
    }

    pub(super) fn set_detail(&mut self, comment: &str, observed: i64, fetched: i64) {
        self.detail = Some(Timed {
            at: observed,
            value: Detail {
                bio: text(&Value::String(comment.to_owned())),
                fetched_at: Some(fetched),
            },
        });
    }

    pub(super) fn removed(observed: i64) -> Self {
        Self {
            detail: Some(Timed {
                at: observed,
                value: Detail {
                    fetched_at: None,
                    bio: None,
                },
            }),
            ..Self::default()
        }
    }
}

fn text(value: &Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
}

pub fn normalize_user_id(id: &str) -> Option<String> {
    if id.is_empty() || id.len() > 20 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    id.parse::<u64>()
        .ok()
        .filter(|id| *id > 0)
        .map(|id| id.to_string())
}

#[derive(Default)]
struct Queue {
    epoch: Option<RequestEpoch>,
    rows: HashMap<String, Row>,
}

pub(super) struct Profiles {
    store: Arc<Store>,
    account: Arc<PixivAccount>,
    queue: Arc<Mutex<Queue>>,
    wake: SyncSender<()>,
    sequence: Mutex<i64>,
}

impl Profiles {
    pub(super) fn new(store: Arc<Store>, account: Arc<PixivAccount>) -> Self {
        let last_observation = store.conn().query_row(
            "SELECT COALESCE(MAX(MAX(COALESCE(name_observed_at, 0), COALESCE(avatar_observed_at, 0),
                                     COALESCE(detail_observed_at, 0))), 0) FROM artist_profile",
            [],
            |row| row.get(0),
        ).unwrap_or_default();
        let queue = Arc::new(Mutex::new(Queue::default()));
        let (wake, signal) = sync_channel(1);
        let (worker_store, worker_account, worker_queue) =
            (store.clone(), account.clone(), queue.clone());
        if let Err(error) = std::thread::Builder::new()
            .name("pixiv-profiles".into())
            .spawn(move || {
                while signal.recv().is_ok() {
                    flush(&worker_store, &worker_account, &worker_queue);
                }
            })
        {
            eprintln!("Pixiv artist profile cache writer could not start: {error}");
        }
        Self {
            store,
            account,
            queue,
            wake,
            sequence: Mutex::new(last_observation),
        }
    }

    pub(super) fn stamp(&self, now: i64) -> i64 {
        let mut last = self.sequence.lock().unwrap_or_else(|err| err.into_inner());
        *last = last.saturating_add(1).max(now.saturating_mul(1_000));
        *last
    }

    pub(super) fn observe(
        &self,
        epoch: RequestEpoch,
        rows: impl IntoIterator<Item = (String, Row)>,
    ) -> Result<(), SourceError> {
        self.account.while_active(epoch, || {
            let mut queue = self.queue.lock().unwrap_or_else(|err| err.into_inner());
            if queue.epoch != Some(epoch) {
                queue.rows.clear();
                queue.epoch = Some(epoch);
            }
            for (id, row) in rows {
                if row == Row::default() {
                    continue;
                }
                if queue.rows.len() >= QUEUE_CAPACITY && !queue.rows.contains_key(&id) {
                    if row.detail.is_none() {
                        continue;
                    }
                    // Reserve space for a completed explicit detail, even if the disk is behind.
                    if let Some(victim) = queue
                        .rows
                        .iter()
                        .min_by_key(|(_, row)| row.detail.as_ref().map(|detail| detail.at))
                        .map(|(id, _)| id.clone())
                    {
                        queue.rows.remove(&victim);
                    }
                }
                queue.rows.entry(id).or_default().merge(row);
            }
            if !queue.rows.is_empty() {
                let _ = self.wake.try_send(());
            }
        })
    }

    pub(super) fn read(
        &self,
        epoch: RequestEpoch,
        user_ids: &[String],
    ) -> Result<Vec<Profile>, SourceError> {
        self.account.while_active(epoch, || ())?;
        if user_ids.len() > MAX_SUMMARIES {
            return Err(SourceError::Unsupported);
        }
        let mut seen = HashSet::new();
        let mut ids = Vec::new();
        for id in user_ids {
            let id = normalize_user_id(id).ok_or(SourceError::Unsupported)?;
            if seen.insert(id.clone()) {
                ids.push(id);
            }
        }
        let overlay: HashMap<_, _> = {
            let queue = self.queue.lock().unwrap_or_else(|err| err.into_inner());
            ids.iter()
                .filter_map(|id| {
                    (queue.epoch == Some(epoch))
                        .then(|| queue.rows.get(id))
                        .flatten()
                        .map(|row| (id.clone(), row.clone()))
                })
                .collect()
        };
        let mut stored = disk_rows(&self.store, &ids)?;
        self.account.while_active(epoch, || ())?;
        Ok(ids
            .into_iter()
            .map(|user_id| {
                let mut row = stored.remove(&user_id).unwrap_or_default();
                if let Some(patch) = overlay.get(&user_id) {
                    row.merge(patch.clone());
                }
                Profile { row, user_id }
            })
            .collect())
    }

    pub(super) fn summaries(
        &self,
        epoch: RequestEpoch,
        ids: &[String],
    ) -> Result<Vec<ArtistSummary>, SourceError> {
        Ok(self
            .read(epoch, ids)?
            .into_iter()
            .map(|profile| profile.row.summary(profile.user_id))
            .collect())
    }
}

fn disk_rows(store: &Store, ids: &[String]) -> Result<HashMap<String, Row>, StoreError> {
    let ids = serde_json::json!(ids).to_string();
    let conn = store.conn();
    let mut stmt = conn.prepare_cached(
        "SELECT user_id, name, name_observed_at, avatar_url, avatar_observed_at,
                bio, detail_fetched_at, detail_observed_at FROM artist_profile
         WHERE source = ?1 AND user_id IN (SELECT value FROM json_each(?2))",
    )?;
    let rows = stmt.query_map(params![SourceId::Pixiv.as_str(), ids], |r| {
        let name: Option<String> = r.get(1)?;
        let name_at: Option<i64> = r.get(2)?;
        let avatar: Option<String> = r.get(3)?;
        let avatar_at: Option<i64> = r.get(4)?;
        let bio = r.get(5)?;
        let fetched_at = r.get(6)?;
        let detail_at: Option<i64> = r.get(7)?;
        Ok((
            r.get(0)?,
            Row {
                name: name.map(|value| Timed {
                    value,
                    at: name_at.unwrap_or(0),
                }),
                avatar: avatar.map(|value| Timed {
                    value,
                    at: avatar_at.unwrap_or(0),
                }),
                detail: detail_at.map(|at| Timed {
                    at,
                    value: Detail { bio, fetched_at },
                }),
            },
        ))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn flush(store: &Store, account: &PixivAccount, queue: &Mutex<Queue>) {
    let (epoch, pending) = {
        let queue = queue.lock().unwrap_or_else(|err| err.into_inner());
        let Some(epoch) = queue.epoch else { return };
        (epoch, queue.rows.clone())
    };
    if let Err(error) = write_rows(store, account, epoch, &pending) {
        eprintln!("Pixiv artist profile cache write failed: {error}");
        return;
    }
    let mut queue = queue.lock().unwrap_or_else(|err| err.into_inner());
    if queue.epoch == Some(epoch) {
        queue.rows.retain(|id, row| pending.get(id) != Some(row));
    }
}

fn write_rows(
    store: &Store,
    account: &PixivAccount,
    epoch: RequestEpoch,
    pending: &HashMap<String, Row>,
) -> Result<(), StoreError> {
    if pending.is_empty() {
        return Ok(());
    }
    let mut conn = store.conn();
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare_cached(
            "INSERT INTO artist_profile(source, user_id, name, avatar_url, bio, detail_fetched_at,
                                        name_observed_at, avatar_observed_at, detail_observed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(source, user_id) DO UPDATE SET
                name = CASE WHEN excluded.name_observed_at >= COALESCE(name_observed_at, 0)
                            THEN excluded.name ELSE name END,
                name_observed_at = MAX(COALESCE(name_observed_at, 0), COALESCE(excluded.name_observed_at, 0)),
                avatar_url = CASE WHEN excluded.avatar_observed_at >= COALESCE(avatar_observed_at, 0)
                                  THEN excluded.avatar_url ELSE avatar_url END,
                avatar_observed_at = MAX(COALESCE(avatar_observed_at, 0), COALESCE(excluded.avatar_observed_at, 0)),
                bio = CASE WHEN excluded.detail_observed_at >= COALESCE(detail_observed_at, 0)
                           THEN excluded.bio ELSE bio END,
                detail_fetched_at = CASE WHEN excluded.detail_observed_at >= COALESCE(detail_observed_at, 0)
                                         THEN excluded.detail_fetched_at ELSE detail_fetched_at END,
                detail_observed_at = COALESCE(MAX(detail_observed_at, excluded.detail_observed_at),
                                              detail_observed_at, excluded.detail_observed_at)",
        )?;
        for (id, row) in pending {
            let detail = row.detail.as_ref().map(|d| &d.value);
            stmt.execute(params![
                SourceId::Pixiv.as_str(),
                id,
                row.name.as_ref().map(|name| &name.value),
                row.avatar.as_ref().map(|avatar| &avatar.value),
                detail.and_then(|detail| detail.bio.as_deref()),
                detail.and_then(|detail| detail.fetched_at),
                row.name.as_ref().map(|name| name.at),
                row.avatar.as_ref().map(|avatar| avatar.at),
                row.detail.as_ref().map(|detail| detail.at),
            ])?;
        }
    }
    if let Ok(committed) = account.while_active(epoch, || tx.commit()) {
        committed?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, SystemTime};

    use serde_json::json;

    use super::*;
    use crate::subscription::pixiv::{Account, Session};

    fn login(dir: &std::path::Path, id: &str) -> Arc<PixivAccount> {
        let account = Arc::new(PixivAccount::open(dir, true));
        account
            .logged_in(Session {
                access_token: "token".into(),
                refresh_token: "refresh".into(),
                expires_at: SystemTime::now() + Duration::from_secs(600),
                account: Account {
                    user_id: id.into(),
                    name: "Name".into(),
                    avatar: String::new(),
                    explicit_allowed: false,
                },
            })
            .unwrap();
        account
    }

    #[test]
    fn explicit_empty_bio_keeps_its_own_clock_and_public_fields_survive_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let account = login(dir.path(), "1");
        let epoch = account.request_epoch().unwrap();
        let profiles = Profiles::new(store.clone(), account.clone());
        let start = 7_000;
        let (id, mut row) = Row::observe(
            &json!({
                "id": "0009",
                "name": "  Original  ",
                "profile_image_urls": {"medium": "https://i.pximg.net/user-profile/img/a.jpg"}
            }),
            profiles.stamp(start),
        )
        .unwrap();
        row.set_detail(" \n ", profiles.stamp(start), start);
        profiles.observe(epoch, [(id.clone(), row)]).unwrap();
        let (_, late) = Row::observe(
            &json!({ "id": 9, "name": "Old reply" }),
            profiles.stamp(start) - 5,
        )
        .unwrap();
        let (_, new) = Row::observe(&json!({
            "id": 9, "name": "New name", "profile_image_urls": {"medium": "https://i.pximg.net/../bad.jpg"}
        }), profiles.stamp(start + TTL - 10)).unwrap();
        profiles
            .observe(epoch, [(id.clone(), new), (id.clone(), late)])
            .unwrap();
        let read = || {
            profiles
                .read(epoch, std::slice::from_ref(&id))
                .unwrap()
                .remove(0)
        };
        assert!(!read().fresh_at(start - 1));
        assert!(read().fresh_at(start + TTL - 1));
        assert!(!read().fresh_at(start + TTL));
        assert_eq!(read().into_read(None).unwrap().bio, None);
        let cached = read().into_read(Some(SourceError::RateLimited)).unwrap();
        assert_eq!(cached.artist.name.as_deref(), Some("New name"));
        assert_eq!(
            cached.artist.avatar.as_deref(),
            Some("https://i.pximg.net/user-profile/img/a.jpg")
        );
        assert_eq!(cached.fallback, Some(SourceError::RateLimited));
        flush(&store, &account, &profiles.queue);
        drop(profiles);

        let reopened = Arc::new(Store::open(dir.path()).unwrap());
        let new_account = login(dir.path(), "2");
        let epoch = new_account.request_epoch().unwrap();
        let profiles = Profiles::new(reopened, new_account.clone());
        let items = profiles
            .summaries(epoch, &["9".into(), "10".into()])
            .unwrap();
        assert_eq!(items[0].name.as_deref(), Some("New name"));
        assert_eq!(
            items[1],
            ArtistSummary {
                user_id: "10".into(),
                name: None,
                avatar: None
            }
        );
        let read = || profiles.read(epoch, &["9".into()]).unwrap().remove(0);
        let (_, mut refreshed) =
            Row::observe(&json!({ "id": 9 }), profiles.stamp(start - 1)).unwrap();
        refreshed.set_detail(
            "Text after clock rollback",
            profiles.stamp(start - 1),
            start - 1,
        );
        profiles.observe(epoch, [("9".into(), refreshed)]).unwrap();
        assert_eq!(
            read().into_read(None).unwrap().bio.as_deref(),
            Some("Text after clock rollback")
        );
        new_account.set_enabled(false);
        assert!(matches!(
            profiles.summaries(epoch, &["9".into()]),
            Err(SourceError::Cancelled)
        ));
    }
}
