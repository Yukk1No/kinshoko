//! 目录里的写入：订阅与退订一批画师，记下在 Kinshoko 里写的关注。

use std::collections::{HashMap, HashSet};

use rusqlite::params;

use super::{
    ArtistDirectory, ArtistDirectorySnapshot, ArtistOptions, DesiredArtist, DirectoryError, rows,
};
use crate::library::SafeMode;
use crate::subscription::pixiv::{RequestEpoch, normalize_user_id};
use crate::subscription::{Backlog, NewSubscription, Store, Subscription, Target};

/// 一次最多改这么多位画师。
const MAX_BATCH: usize = 10_000;

fn validate(options: &ArtistOptions) -> Result<(), DirectoryError> {
    if options.name.trim().is_empty() {
        return Err(DirectoryError::Invalid("empty subscription name"));
    }
    if options.library_id.trim().is_empty() {
        return Err(DirectoryError::Invalid("empty library id"));
    }
    if options.backlog == (Backlog::Recent { count: 0 }) {
        return Err(DirectoryError::Invalid("empty backlog"));
    }
    Ok(())
}

fn same_options(subscription: &Subscription, options: &ArtistOptions) -> bool {
    subscription.library_id == options.library_id
        && subscription.include_explicit == options.include_explicit
        && subscription.include_manga == options.include_manga
}

impl ArtistDirectory {
    /// 让这些画师成为要的订阅状态：在一个写事务里全部做完，或一条都不做。
    ///
    /// - 订阅：没有订阅时新建；已有时按 `expected_subscription_id` 认定是同一条，再改资料库与选项
    ///   （改资料库同 [`Store::set_library`]，旧作设置不改）。
    /// - 退订：删掉认定的那一条；已收的图与收图记录留着。
    /// - 重复发同一个意图得到同一个结果。别处已经改过（界面读到的订阅不是现在这条）时报冲突，不覆盖。
    ///
    /// 返回同一个事务里读到的目录快照。
    pub fn set_subscriptions(
        &self,
        epoch: RequestEpoch,
        mode: SafeMode,
        desired: Vec<DesiredArtist>,
        now: i64,
    ) -> Result<ArtistDirectorySnapshot, DirectoryError> {
        let owner = self.owner(epoch)?;
        if desired.len() > MAX_BATCH {
            return Err(DirectoryError::Invalid("too many artists"));
        }
        let (running, failed) = self.run_state(&owner);
        self.transaction(epoch, |tx| {
            let mut existing: HashMap<String, Vec<Subscription>> = HashMap::new();
            for subscription in Store::list_in(tx)? {
                if let Target::PixivArtist { user_id } = &subscription.target {
                    existing
                        .entry(user_id.clone())
                        .or_default()
                        .push(subscription);
                }
            }
            let mut seen = HashSet::new();
            for wanted in desired {
                let user_id = normalize_user_id(&wanted.user_id)
                    .ok_or(DirectoryError::Invalid("not a pixiv artist id"))?;
                if !seen.insert(user_id.clone()) {
                    return Err(DirectoryError::Invalid("the same artist twice"));
                }
                if let Some(options) = &wanted.subscription {
                    validate(options)?;
                }
                let held = existing
                    .get(&user_id)
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                let changed = || DirectoryError::SubscriptionChanged {
                    user_id: user_id.clone(),
                };
                // 同一位画师有两条订阅（旧版本并发写下的）时，按界面读到的那条认定；
                // 界面读到的那条没了、却有了别的一条时，是别处重新订阅了。
                let current = match &wanted.expected_subscription_id {
                    Some(expected) => match held.iter().find(|s| s.id == *expected) {
                        Some(current) => Some(current),
                        None if held.is_empty() => None,
                        None => return Err(changed()),
                    },
                    None => held.first(),
                };
                match (
                    current,
                    wanted.expected_subscription_id,
                    wanted.subscription,
                ) {
                    (None, None, None) => {}
                    (None, None, Some(options)) => {
                        Store::insert_in(
                            tx,
                            NewSubscription {
                                target: Target::PixivArtist {
                                    user_id: user_id.clone(),
                                },
                                name: options.name.trim().to_owned(),
                                library_id: options.library_id,
                                include_explicit: options.include_explicit,
                                include_manga: options.include_manga,
                                backlog: options.backlog,
                                private_backlog: None,
                            },
                            now,
                        )?;
                    }
                    // 界面读到的那条已经没了：退订就是已经做到了，改设置则是冲突。
                    (None, Some(_), None) => {}
                    (None, Some(_), Some(_)) => return Err(changed()),
                    (Some(_), None, None) => return Err(changed()),
                    (Some(current), None, Some(options)) => {
                        if !same_options(current, &options) {
                            return Err(DirectoryError::AlreadySubscribed {
                                user_id: user_id.clone(),
                            });
                        }
                    }
                    (Some(current), Some(_), None) => Store::remove_in(tx, &current.id)?,
                    (Some(current), Some(_), Some(options)) => {
                        if current.library_id != options.library_id {
                            Store::move_target_in(
                                tx,
                                &current.id,
                                &current.library_id,
                                &options.library_id,
                            )?;
                        }
                        Store::set_flags_in(
                            tx,
                            &current.id,
                            options.include_explicit,
                            options.include_manga,
                        )?;
                    }
                }
            }
            Ok(rows::snapshot(
                tx,
                &self.receipts,
                &owner,
                mode,
                running,
                failed,
            )?)
        })
    }

    /// 在 Kinshoko 里关注或取消关注成功了：记下来。比这次写入早开始的读取读到的页，
    /// 不能把它盖掉；之后开始的一轮读完整时才以 pixiv 的名单为准。
    pub fn followed(
        &self,
        epoch: RequestEpoch,
        user_id: &str,
        on: bool,
        now: i64,
    ) -> Result<(), DirectoryError> {
        let user_id =
            normalize_user_id(user_id).ok_or(DirectoryError::Invalid("not a pixiv artist id"))?;
        let owner = self.owner(epoch)?;
        self.transaction(epoch, |tx| {
            Self::ensure_owner(tx, &owner)?;
            let revision = Self::bump(tx)?;
            tx.execute(
                "INSERT INTO pixiv_follow_write (owner_user_id, artist_id, followed, revision, written_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (owner_user_id, artist_id) DO UPDATE SET
                    followed = excluded.followed, revision = excluded.revision,
                    written_at = excluded.written_at",
                params![owner, user_id, on, revision, now],
            )?;
            Ok(())
        })
    }
}
