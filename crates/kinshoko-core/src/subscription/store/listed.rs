//! 收藏夹列出过的作品（#371）：检查翻到它们就停，比它们近的才是新收藏。

use std::collections::HashSet;

use rusqlite::{OptionalExtension, params};

use super::{MAX_ATTEMPTS, Store, StoreError};
use crate::subscription::Work;

#[derive(Debug, PartialEq, Eq)]
pub(in crate::subscription) enum BookmarkBaseline {
    Initial,
    Current,
    Rebuild,
}

impl Store {
    /// 这条订阅列出过这个作品。
    pub(in crate::subscription) fn listed(
        &self,
        subscription_id: &str,
        work_id: &str,
    ) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM listed_work WHERE subscription_id = ?1 AND work_id = ?2",
                params![subscription_id, work_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// 这条收藏流列出过作品。
    pub(in crate::subscription) fn feed_listed(
        &self,
        subscription_id: &str,
        feed: usize,
    ) -> Result<bool, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT 1 FROM listed_work WHERE subscription_id = ?1 AND feed = ?2 LIMIT 1",
                params![subscription_id, feed as i64],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// 记下列出过的作品。已记过的留着原来的流。
    pub(in crate::subscription) fn mark_listed<'a>(
        &self,
        subscription_id: &str,
        feed: usize,
        work_ids: impl IntoIterator<Item = &'a str>,
    ) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        Self::mark_listed_in(&tx, subscription_id, feed, work_ids)?;
        tx.commit()?;
        Ok(())
    }

    fn mark_listed_in<'a>(
        conn: &rusqlite::Connection,
        id: &str,
        feed: usize,
        work_ids: impl IntoIterator<Item = &'a str>,
    ) -> Result<(), StoreError> {
        let mut stmt = conn.prepare_cached(
            "INSERT OR IGNORE INTO listed_work (subscription_id, work_id, feed)
             VALUES (?1, ?2, ?3)",
        )?;
        for work_id in work_ids {
            stmt.execute(params![id, work_id, feed as i64])?;
        }
        Ok(())
    }

    pub(in crate::subscription) fn bookmarks_baseline(
        &self,
        id: &str,
        owner: &str,
    ) -> Result<BookmarkBaseline, StoreError> {
        let conn = self.conn();
        // Bind even an interrupted first check. A legacy baseline or partial selection
        // cannot safely be attributed to whoever happens to log in after upgrading.
        conn.execute(
            "UPDATE subscription SET bookmarks_owner_id = ?2
             WHERE id = ?1 AND bookmarks_owner_id IS NULL AND bookmarks_baseline_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM listed_work WHERE subscription_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM page_limit WHERE subscription_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM failed_work WHERE subscription_id = ?1)",
            params![id, owner],
        )?;
        Ok(conn.query_row(
            "SELECT bookmarks_owner_id IS ?2, bookmarks_baseline_at IS NOT NULL
             FROM subscription WHERE id = ?1",
            params![id, owner],
            |row| {
                Ok(match (row.get::<_, bool>(0)?, row.get::<_, bool>(1)?) {
                    (false, _) => BookmarkBaseline::Rebuild,
                    (true, false) => BookmarkBaseline::Initial,
                    (true, true) => BookmarkBaseline::Current,
                })
            },
        )?)
    }

    /// Replace both boundaries and discard the previous owner's queue atomically.
    /// Receipts belong to the library and remain available for deduplication.
    pub(in crate::subscription) fn rebase_bookmarks(
        &self,
        id: &str,
        owner: &str,
        at: i64,
        feeds: &[Vec<Work>],
    ) -> Result<(), StoreError> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        if tx.execute(
            "UPDATE subscription SET bookmarks_owner_id = ?2, bookmarks_baseline_at = ?3 WHERE id = ?1",
            params![id, owner, at],
        )? == 0 {
            return Err(StoreError::UnknownSubscription);
        }
        tx.execute("DELETE FROM listed_work WHERE subscription_id = ?1", [id])?;
        tx.execute("DELETE FROM page_limit WHERE subscription_id = ?1", [id])?;
        tx.execute("DELETE FROM failed_work WHERE subscription_id = ?1", [id])?;
        for (feed, works) in feeds.iter().enumerate() {
            Self::mark_listed_in(&tx, id, feed, works.iter().map(|w| w.id.as_str()))?;
        }
        tx.commit()?;
        Ok(())
    }

    pub(in crate::subscription) fn set_bookmarks_baseline(
        &self,
        subscription_id: &str,
        at: i64,
    ) -> Result<(), StoreError> {
        self.conn().execute(
            "UPDATE subscription SET bookmarks_baseline_at = ?2 WHERE id = ?1",
            params![subscription_id, at],
        )?;
        Ok(())
    }

    /// 记下某个作品只收前几页（最近若干张数到的最后一个作品）。
    pub(in crate::subscription) fn set_page_limit(
        &self,
        subscription_id: &str,
        work_id: &str,
        pages: u32,
    ) -> Result<(), StoreError> {
        self.conn().execute(
            "INSERT OR REPLACE INTO page_limit (subscription_id, work_id, pages)
             VALUES (?1, ?2, ?3)",
            params![subscription_id, work_id, pages],
        )?;
        Ok(())
    }

    /// 某个作品只收前几页；没有限制时为空。
    pub(in crate::subscription) fn page_limit(
        &self,
        subscription_id: &str,
        work_id: &str,
    ) -> Result<Option<u32>, StoreError> {
        Ok(self
            .conn()
            .query_row(
                "SELECT pages FROM page_limit WHERE subscription_id = ?1 AND work_id = ?2",
                params![subscription_id, work_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// 这条订阅没收成、还要重试的作品。
    pub(in crate::subscription) fn retry_works(
        &self,
        subscription_id: &str,
    ) -> Result<HashSet<String>, StoreError> {
        let conn = self.conn();
        let mut stmt = conn.prepare_cached(
            "SELECT work_id FROM failed_work WHERE subscription_id = ?1 AND attempts < ?2",
        )?;
        let ids = stmt.query_map(params![subscription_id, MAX_ATTEMPTS], |r| r.get(0))?;
        Ok(ids.collect::<Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::subscription::store::{FILE, migrations};

    #[test]
    fn migration_does_not_assign_an_unknown_baseline_to_the_next_login() {
        let dir = tempfile::tempdir().unwrap();
        {
            let mut old = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
            migrations().to_version(&mut old, 10).unwrap();
            old.execute_batch(r#"
                INSERT INTO subscription (id, source, target, name, library_id, created_at, bookmarks_baseline_at)
                VALUES ('s','pixiv','{"kind":"pixivBookmarks"}','','lib',1,2);
                INSERT INTO listed_work VALUES ('s','a',0);
                INSERT INTO page_limit VALUES ('s','a',1);
                INSERT INTO failed_work VALUES ('s','pixiv','a',0), ('other','pixiv','b',1);
            "#).unwrap();
        }
        let store = Store::open(dir.path()).unwrap();
        assert_eq!(
            store.bookmarks_baseline("s", "2").unwrap(),
            BookmarkBaseline::Rebuild
        );
        store
            .rebase_bookmarks("s", "2", 3, &[vec![], vec![]])
            .unwrap();
        drop(store);
        let store = Store::open(dir.path()).unwrap();
        assert_eq!(
            store.bookmarks_baseline("s", "2").unwrap(),
            BookmarkBaseline::Current
        );
        assert!(!store.listed("s", "a").unwrap());
        assert_eq!(store.page_limit("s", "a").unwrap(), None);
        assert!(store.retry_works("s").unwrap().is_empty());
        assert!(store.retry_works("other").unwrap().contains("b"));
    }
}
