//! 目录里的写入：订阅与退订一批画师，记下在 Kinshoko 里写的关注。

use std::collections::{HashMap, HashSet};

use rusqlite::params;

use super::{
    ArtistDirectory, ArtistOptions, ArtistSubscriptionWrite, ArtistSubscriptionWriteKind,
    ArtistSubscriptionsReceipt, DesiredArtist, DirectoryError, ExpectedSubscription, rows,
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

/// 现在这条订阅还是界面读到的样子（目录里能改的几项都没被别处改过）。
fn as_read(subscription: &Subscription, expected: &ExpectedSubscription) -> bool {
    subscription.id == expected.id
        && subscription.library_id == expected.library_id
        && subscription.include_explicit == expected.include_explicit
        && subscription.include_manga == expected.include_manga
}

impl ArtistDirectory {
    /// 让这些画师成为要的订阅状态：在一个写事务里全部做完，或一条都不做。
    ///
    /// - 订阅：没有订阅时新建；已有时按 `expected` 认定是同一条，再改资料库与选项
    ///   （改资料库同 [`Store::set_library`]，旧作设置不改）。
    /// - 退订：删掉认定的那一条；已收的图与收图记录留着。
    /// - 重复发同一个意图得到同一个结果（现在已经是要的样子时什么也不改）。别处已经改过
    ///   （界面读到的订阅不是现在这条，或它的资料库、选项被别处改了）时报冲突，不覆盖。
    ///
    /// 比较与写入在同一个 IMMEDIATE 事务里，旧入口的添加（[`Store::add_all`]）也在同一个连接上，
    /// 两个窗口同时写时，后到的一方看到的是先到的一方写完的结果。
    ///
    /// 返回同一个事务里读到的写入回执：目录快照、完整订阅名单与每位画师的因果结果。
    pub fn set_subscriptions(
        &self,
        epoch: RequestEpoch,
        mode: SafeMode,
        desired: Vec<DesiredArtist>,
        now: i64,
    ) -> Result<ArtistSubscriptionsReceipt, DirectoryError> {
        if desired.len() > MAX_BATCH {
            return Err(DirectoryError::Invalid("too many artists"));
        }
        let runs = self.runs();
        let owner = self.owner(epoch)?;
        let (running, failed) = runs.state_of(&owner);
        self.write(&runs, Some(epoch), |tx| {
            let mut existing: HashMap<String, Vec<Subscription>> = HashMap::new();
            // 按归一后的 ID 认画师：旧入口或旧版本存下的 `"010"` 与这里的 `"10"` 是同一位。
            for subscription in Store::list_in(tx)? {
                if let Some(user_id) = subscription.target.pixiv_artist() {
                    existing.entry(user_id).or_default().push(subscription);
                }
            }
            let mut seen = HashSet::new();
            let mut writes = Vec::new();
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
                let current = match &wanted.expected {
                    Some(expected) => match held.iter().find(|s| s.id == expected.id) {
                        Some(current) => Some(current),
                        None if held.is_empty() => None,
                        None => return Err(changed()),
                    },
                    None => held.first(),
                };
                let outcome = match (current, &wanted.expected, wanted.subscription) {
                    (None, None, None) => ArtistSubscriptionWriteKind::Unchanged,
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
                        ArtistSubscriptionWriteKind::Inserted
                    }
                    // 界面读到的那条已经没了：退订就是已经做到了，改设置则是冲突。
                    (None, Some(_), None) => ArtistSubscriptionWriteKind::Unchanged,
                    (None, Some(_), Some(_)) => return Err(changed()),
                    (Some(_), None, None) => return Err(changed()),
                    (Some(current), None, Some(options)) => {
                        if !same_options(current, &options) {
                            return Err(DirectoryError::AlreadySubscribed {
                                user_id: user_id.clone(),
                            });
                        }
                        ArtistSubscriptionWriteKind::Existing
                    }
                    (Some(current), Some(expected), None) => {
                        if !as_read(current, expected) {
                            return Err(changed());
                        }
                        Store::remove_in(tx, &current.id)?;
                        ArtistSubscriptionWriteKind::Removed
                    }
                    (Some(current), Some(_), Some(options)) if same_options(current, &options) => {
                        ArtistSubscriptionWriteKind::Unchanged
                    }
                    (Some(current), Some(expected), Some(_)) if !as_read(current, expected) => {
                        return Err(changed());
                    }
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
                        ArtistSubscriptionWriteKind::Changed
                    }
                };
                writes.push(ArtistSubscriptionWrite { user_id, outcome });
            }
            let received = self.store.receipt_stats(tx)?;
            let snapshot = rows::snapshot(tx, &received, &owner, mode, running, failed)?;
            let subscriptions = Store::list_in(tx)?;
            Ok(ArtistSubscriptionsReceipt {
                snapshot,
                subscriptions,
                writes,
            })
        })
    }

    /// 在 Kinshoko 里关注或取消关注成功了：记下来。比这次写入早开始的读取读到的页，
    /// 不能把它盖掉；之后开始的一轮读完整时才以 pixiv 的名单为准。
    pub fn followed(
        &self,
        epoch: RequestEpoch,
        user_id: &str,
        on: bool,
        private: bool,
        now: i64,
    ) -> Result<(), DirectoryError> {
        let user_id =
            normalize_user_id(user_id).ok_or(DirectoryError::Invalid("not a pixiv artist id"))?;
        let owner = self.owner(epoch)?;
        self.transaction(epoch, |tx| {
            Self::ensure_owner(tx, &owner)?;
            let revision = Self::bump(tx)?;
            let followed = if !on {
                rows::UNFOLLOWED
            } else if private {
                rows::PRIVATE
            } else {
                rows::PUBLIC
            };
            tx.execute(
                "INSERT INTO pixiv_follow_write (owner_user_id, artist_id, followed, revision, written_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (owner_user_id, artist_id) DO UPDATE SET
                    followed = excluded.followed, revision = excluded.revision,
                    written_at = excluded.written_at",
                params![owner, user_id, followed, revision, now],
            )?;
            Ok(())
        })
    }
}
