//! 订阅名单的写入：添加查重、按调用方读到的状态做 CAS 核对，再在同一个写事务里改完。

use rusqlite::{Connection, OptionalExtension, TransactionBehavior};

use super::{Store, StoreError};
use crate::subscription::{NewSubscription, Subscription, SubscriptionLibraryWrite};

impl Store {
    /// 添加几条订阅（例如从关注导入），一起加或一条都不加。已订阅过同一个对象（含这一批里重复的）时报
    /// [`StoreError::AlreadySubscribed`]。查重与写入在同一个 IMMEDIATE 事务里：两处同时添加同一位画师时，
    /// 后到的一方看到先到的一方写下的订阅，不会多出一条。
    pub fn add_all(
        &self,
        subscriptions: Vec<NewSubscription>,
        now: i64,
    ) -> Result<Vec<Subscription>, StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing = Self::list_in(&tx)?;
        for (i, new) in subscriptions.iter().enumerate() {
            let taken = existing
                .iter()
                .map(|s| &s.target)
                .chain(subscriptions[..i].iter().map(|n| &n.target))
                .any(|target| target.same_subscription(&new.target));
            if taken {
                return Err(StoreError::AlreadySubscribed);
            }
        }
        let added = subscriptions
            .into_iter()
            .map(|new| Self::insert_in(&tx, new, now))
            .collect::<Result<Vec<_>, _>>()?;
        tx.commit()?;
        Ok(added)
    }
}

/// 调用方读到的订阅状态：按这几项认定还是同一条、没被别处改过。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubscriptionRead {
    pub id: String,
    pub library_id: String,
    pub include_explicit: bool,
    pub include_manga: bool,
}

impl Store {
    /// 删掉一条订阅，但只有当它还按调用方读到的样子（资料库与收取范围都没被别处改过）。
    /// 不是同一条时什么也不删，报 `UnknownSubscription`。
    pub fn remove_matching(&self, expected: &SubscriptionRead) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        Self::require_matching(&tx, expected)?;
        Self::remove_in(&tx, &expected.id)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::subscription) fn require_matching(
        tx: &Connection,
        expected: &SubscriptionRead,
    ) -> Result<(), StoreError> {
        let current = tx
            .query_row(
                "SELECT library_id, include_explicit, include_manga FROM subscription WHERE id = ?1",
                [&expected.id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, bool>(1)?, row.get::<_, bool>(2)?)),
            )
            .optional()?;
        match current {
            Some((library_id, include_explicit, include_manga))
                if library_id == expected.library_id
                    && include_explicit == expected.include_explicit
                    && include_manga == expected.include_manga =>
            {
                Ok(())
            }
            _ => Err(StoreError::UnknownSubscription),
        }
    }

    /// 把几条订阅以后收进的资料库改成 `library_id`，一起改或一条都不改。已收的图留在原来的库；
    /// 改之前收过的作品不会再收进新库（见 [`Store::received_by`]）。
    pub fn set_library(
        &self,
        ids: &[String],
        library_id: &str,
    ) -> Result<Vec<Subscription>, StoreError> {
        {
            let mut conn = self.conn();
            let tx = conn.transaction()?;
            for id in ids {
                let old: Option<String> = tx
                    .query_row(
                        "SELECT library_id FROM subscription WHERE id = ?1",
                        [id],
                        |row| row.get(0),
                    )
                    .optional()?;
                let Some(old) = old else {
                    return Err(StoreError::UnknownSubscription);
                };
                if old == library_id {
                    continue;
                }
                Self::move_target_in(&tx, id, &old, library_id)?;
            }
            tx.commit()?;
        }
        let all = self.list()?;
        Ok(all.into_iter().filter(|s| ids.contains(&s.id)).collect())
    }

    /// 按各自的 `to_library_id` 批量改库；先逐条核对调用方读到的状态，任一条冲突时一条都不改。
    pub fn set_libraries_matching(
        &self,
        changes: &[SubscriptionLibraryWrite],
    ) -> Result<Vec<Subscription>, StoreError> {
        {
            let mut conn = self.conn();
            let tx = conn.transaction()?;
            for change in changes {
                Self::require_matching(
                    &tx,
                    &SubscriptionRead {
                        id: change.id.clone(),
                        library_id: change.library_id.clone(),
                        include_explicit: change.include_explicit,
                        include_manga: change.include_manga,
                    },
                )?;
            }
            for change in changes {
                if change.library_id == change.to_library_id {
                    continue;
                }
                Self::move_target_in(&tx, &change.id, &change.library_id, &change.to_library_id)?;
            }
            tx.commit()?;
        }
        let ids: Vec<&str> = changes.iter().map(|change| change.id.as_str()).collect();
        let all = self.list()?;
        Ok(all
            .into_iter()
            .filter(|s| ids.contains(&s.id.as_str()))
            .collect())
    }
}
