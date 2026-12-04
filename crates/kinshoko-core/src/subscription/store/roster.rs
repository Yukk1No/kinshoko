//! 添加订阅：查重与写入在同一个写事务里。

use rusqlite::TransactionBehavior;

use super::{Store, StoreError};
use crate::subscription::{NewSubscription, Subscription};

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
