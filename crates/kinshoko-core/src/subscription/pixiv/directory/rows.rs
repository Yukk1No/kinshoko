//! 目录的本地投影：关注名单 ∪ 本机画师订阅，合上资料、预览与收图概况。只读 SQLite。

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use rusqlite::{Connection, OptionalExtension, params};

use super::{
    ArtistDirectory, ArtistDirectorySnapshot, DirectoryArtist, DirectoryContext, DirectoryPreview,
    DirectorySync, FollowState, Run,
};
use crate::error_projection::Failure;
use crate::library::SafeMode;
use crate::subscription::{SourceId, Store, StoreError, Subscription};

/// 关注名单里的一位画师（已在已提交的一代与正在读的这一轮之间取好）。
struct Member {
    artist_id: String,
    visibility: FollowState,
    observed_at: i64,
    name: String,
    avatar: Option<String>,
    previews: Vec<DirectoryPreview>,
}

/// 在 Kinshoko 里写的关注。
struct Write {
    artist_id: String,
    followed: bool,
    written_at: i64,
}

struct SyncRow {
    committed: Option<String>,
    candidate: Option<String>,
    last_full_sync_at: Option<i64>,
    last_head_check_at: Option<i64>,
}

fn sync_row(conn: &Connection, owner: &str) -> Result<Option<SyncRow>, rusqlite::Error> {
    conn.query_row(
        "SELECT committed_generation, candidate_generation, last_full_sync_at, last_head_check_at
         FROM pixiv_follow_sync WHERE owner_user_id = ?1",
        [owner],
        |r| {
            Ok(SyncRow {
                committed: r.get(0)?,
                candidate: r.get(1)?,
                last_full_sync_at: r.get(2)?,
                last_head_check_at: r.get(3)?,
            })
        },
    )
    .optional()
}

/// 读状态：读完整过没有、上次核对时间、这一轮的进度与上一轮的失败。
pub(super) fn sync_state(
    conn: &Connection,
    owner: &str,
    running: Option<&Run>,
    failed: Option<Failure>,
) -> Result<DirectorySync, rusqlite::Error> {
    let row = sync_row(conn, owner)?;
    Ok(DirectorySync {
        complete: row.as_ref().is_some_and(|r| r.committed.is_some()),
        last_full_sync_at: row.as_ref().and_then(|r| r.last_full_sync_at),
        last_head_check_at: row.as_ref().and_then(|r| r.last_head_check_at),
        running: running.map(Run::progress),
        error: failed,
    })
}

/// 一份完整的快照。`running` 是这个账号正在进行的一轮：只有它读到的页才算数。
pub(super) fn snapshot(
    conn: &Connection,
    receipts: &ReceiptCache,
    owner: &str,
    mode: SafeMode,
    running: Option<Run>,
    failed: Option<Failure>,
) -> Result<ArtistDirectorySnapshot, StoreError> {
    let revision = ArtistDirectory::revision(conn)?;
    let sync_row = sync_row(conn, owner)?;
    let committed = sync_row.as_ref().and_then(|r| r.committed.clone());
    // 数据库里记的这一轮和内存里正在进行的一轮对得上，才把它读到的页算进来。
    let candidate = running
        .as_ref()
        .map(|run| run.inner.id.clone())
        .filter(|id| sync_row.as_ref().and_then(|r| r.candidate.as_ref()) == Some(id));
    let members = members(conn, owner, committed.as_deref(), candidate.as_deref())?;
    let writes = writes(conn, owner)?;
    let received = receipts.get(conn)?;
    let rows = combine(
        conn,
        &received,
        members,
        writes,
        committed.is_some(),
        Store::list_in(conn)?,
        mode,
    )?;
    let sync = sync_state(conn, owner, running.as_ref(), failed)?;
    Ok(ArtistDirectorySnapshot {
        context: DirectoryContext {
            owner_user_id: owner.to_owned(),
            safe_mode: mode.on,
        },
        revision,
        rows,
        sync,
    })
}

/// 每位画师取一行：这一轮读到的优先于上一份完整名单，公开优先于非公开。
fn members(
    conn: &Connection,
    owner: &str,
    committed: Option<&str>,
    candidate: Option<&str>,
) -> Result<Vec<Member>, rusqlite::Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT artist_id, visibility, observed_at, name, avatar_url, preview_works FROM (
             SELECT m.*, ROW_NUMBER() OVER (
                        PARTITION BY m.artist_id
                        ORDER BY m.generation = ?3 DESC, m.visibility = 'public' DESC, m.ordinal
                    ) AS pick
             FROM pixiv_follow_member m
             WHERE m.owner_user_id = ?1 AND m.generation IN (?2, ?3)
         )
         WHERE pick = 1
         ORDER BY visibility = 'private', ordinal, artist_id",
    )?;
    let rows = stmt.query_map(params![owner, committed, candidate], |r| {
        let visibility: String = r.get(1)?;
        let previews: String = r.get(5)?;
        Ok(Member {
            artist_id: r.get(0)?,
            visibility: if visibility == "private" {
                FollowState::Private
            } else {
                FollowState::Public
            },
            observed_at: r.get(2)?,
            name: r.get(3)?,
            avatar: r.get(4)?,
            previews: serde_json::from_str(&previews).unwrap_or_default(),
        })
    })?;
    rows.collect()
}

/// 在 Kinshoko 里写的关注，最近写的在前。
fn writes(conn: &Connection, owner: &str) -> Result<Vec<Write>, rusqlite::Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT artist_id, followed, written_at FROM pixiv_follow_write
         WHERE owner_user_id = ?1 ORDER BY revision DESC",
    )?;
    let rows = stmt.query_map([owner], |r| {
        Ok(Write {
            artist_id: r.get(0)?,
            followed: r.get(1)?,
            written_at: r.get(2)?,
        })
    })?;
    rows.collect()
}

/// 资料里的名字与头像。
type Identity = (Option<String>, Option<String>);

fn profiles(conn: &Connection, ids: &[&str]) -> Result<HashMap<String, Identity>, rusqlite::Error> {
    let ids = serde_json::to_string(ids).expect("artist ids serialize");
    let mut stmt = conn.prepare_cached(
        "SELECT user_id, name, avatar_url FROM artist_profile
         WHERE source = ?1 AND user_id IN (SELECT value FROM json_each(?2))",
    )?;
    let rows = stmt.query_map(params![SourceId::Pixiv.as_str(), ids], |r| {
        Ok((r.get(0)?, (r.get(1)?, r.get(2)?)))
    })?;
    rows.collect()
}

/// 每条订阅收进来的页数与最后一次收图的时间，按订阅 ID。
type Received = HashMap<String, (u32, Option<i64>)>;

/// 收图概况的缓存：收图记录没变（版本号相同）时不再重算，收图记录多时这是读目录最贵的一步。
#[derive(Default)]
pub(super) struct ReceiptCache(Mutex<Option<(i64, Arc<Received>)>>);

impl ReceiptCache {
    fn get(&self, conn: &Connection) -> Result<Arc<Received>, rusqlite::Error> {
        let version: i64 = conn.query_row(
            "SELECT receipts FROM artist_directory_revision WHERE id = 1",
            [],
            |r| r.get(0),
        )?;
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((cached, received)) = slot.as_ref()
            && *cached == version
        {
            return Ok(received.clone());
        }
        let received = Arc::new(received(conn)?);
        *slot = Some((version, received.clone()));
        Ok(received)
    }
}

fn received(conn: &Connection) -> Result<Received, rusqlite::Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT w.subscription_id, COUNT(*), MAX(p.received_at)
         FROM received_page p
         JOIN received_work w USING (library_id, source, work_id)
         WHERE w.outcome = 'collected' AND w.subscription_id != ''
         GROUP BY w.subscription_id",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
    rows.collect()
}

/// 关注在前（Kinshoko 里刚关注的、公开、非公开），只订阅没关注的在后（按订阅先后）。
fn combine(
    conn: &Connection,
    received: &Received,
    members: Vec<Member>,
    writes: Vec<Write>,
    complete: bool,
    subscriptions: Vec<Subscription>,
    mode: SafeMode,
) -> Result<Vec<DirectoryArtist>, rusqlite::Error> {
    let mut subscribed: HashMap<String, Subscription> = HashMap::new();
    let mut subscribed_order = Vec::new();
    for subscription in subscriptions {
        // 按归一后的 ID 认画师，与关注名单里的 ID 写法相同。
        if let Some(user_id) = subscription.target.pixiv_artist()
            && !subscribed.contains_key(&user_id)
        {
            subscribed_order.push(user_id.clone());
            subscribed.insert(user_id, subscription);
        }
    }
    let written: HashMap<&str, &Write> = writes.iter().map(|w| (w.artist_id.as_str(), w)).collect();
    let mut by_id: HashMap<&str, &Member> =
        members.iter().map(|m| (m.artist_id.as_str(), m)).collect();

    // (画师 ID, 关系, 看到关系的时间)，按显示的先后。
    let mut order: Vec<(String, FollowState, Option<i64>)> = Vec::new();
    let mut placed = HashSet::new();
    for write in writes.iter().filter(|w| w.followed) {
        let state = match by_id.get(write.artist_id.as_str()) {
            Some(member) => member.visibility,
            None => FollowState::Public,
        };
        placed.insert(write.artist_id.clone());
        order.push((write.artist_id.clone(), state, Some(write.written_at)));
    }
    for member in &members {
        if placed.contains(&member.artist_id) || written.contains_key(member.artist_id.as_str()) {
            continue;
        }
        placed.insert(member.artist_id.clone());
        order.push((
            member.artist_id.clone(),
            member.visibility,
            Some(member.observed_at),
        ));
    }
    for id in subscribed_order {
        if placed.contains(&id) {
            continue;
        }
        let (state, seen) = match written.get(id.as_str()) {
            Some(write) => (FollowState::None, Some(write.written_at)),
            None if complete => (FollowState::None, None),
            None => (FollowState::Unknown, None),
        };
        placed.insert(id.clone());
        order.push((id, state, seen));
    }

    let ids: Vec<&str> = order.iter().map(|(id, ..)| id.as_str()).collect();
    let profiles = profiles(conn, &ids)?;
    let rows = order
        .into_iter()
        .map(|(user_id, follow, follow_seen_at)| {
            let member = by_id.remove(user_id.as_str());
            let subscription = subscribed.remove(&user_id);
            let (profile_name, profile_avatar) =
                profiles.get(&user_id).cloned().unwrap_or_default();
            let name = [
                profile_name,
                member.map(|m| m.name.clone()),
                subscription.as_ref().map(|s| s.name.clone()),
            ]
            .into_iter()
            .flatten()
            .map(|name| name.trim().to_owned())
            .find(|name| !name.is_empty())
            .unwrap_or_else(|| user_id.clone());
            let avatar = profile_avatar.or_else(|| member.and_then(|m| m.avatar.clone()));
            let (received, last_received_at) = subscription
                .as_ref()
                .and_then(|s| received.get(&s.id).copied())
                .unwrap_or_default();
            let preview_works = member
                .map(|m| {
                    m.previews
                        .iter()
                        .filter(|p| !mode.seals(Some(p.rating)))
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            DirectoryArtist {
                user_id,
                name,
                avatar,
                follow,
                follow_seen_at,
                subscription,
                received,
                last_received_at,
                preview_works,
            }
        })
        .collect();
    Ok(rows)
}
