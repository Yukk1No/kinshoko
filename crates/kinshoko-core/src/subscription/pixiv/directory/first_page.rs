use rusqlite::{OptionalExtension, params};

use super::{ArtistDirectory, DirectoryError, RequestEpoch, SourceError};
use crate::subscription::pixiv::{Feed, WorksPage};

impl ArtistDirectory {
    pub fn check_browse_owner(
        &self,
        epoch: RequestEpoch,
        expected: &str,
    ) -> Result<(), SourceError> {
        if self.account.user_id(epoch)? == expected && !expected.is_empty() {
            Ok(())
        } else {
            Err(SourceError::Cancelled)
        }
    }

    pub fn first_page(
        &self,
        epoch: RequestEpoch,
        owner: &str,
        safe: bool,
        feed: &Feed,
    ) -> Result<Option<WorksPage>, DirectoryError> {
        self.check_browse_owner(epoch, owner)?;
        let feed = serde_json::to_string(feed).expect("serializable feed");
        let raw: Option<String> = self.store.conn().query_row(
            "SELECT page FROM pixiv_first_page WHERE owner_user_id = ? AND safe_mode = ? AND feed = ?",
            params![owner, safe, feed], |row| row.get(0),
        ).optional()?;
        let page = raw.and_then(|raw| serde_json::from_str(&raw).ok());
        self.account
            .while_active(epoch, || page)
            .map_err(Into::into)
    }

    pub fn save_first_page(
        &self,
        epoch: RequestEpoch,
        owner: &str,
        safe: bool,
        feed: &Feed,
        page: &WorksPage,
    ) -> Result<(), DirectoryError> {
        self.check_browse_owner(epoch, owner)?;
        let feed = serde_json::to_string(feed).expect("serializable feed");
        let page = serde_json::to_string(page).expect("serializable works page");
        self.transaction(epoch, |tx| {
            tx.execute(
                "INSERT OR REPLACE INTO pixiv_first_page (owner_user_id, safe_mode, feed, page) VALUES (?, ?, ?, ?)",
                params![owner, safe, feed, page],
            )?;
            // Keep search and artist queries from growing the device cache indefinitely.
            tx.execute("DELETE FROM pixiv_first_page WHERE rowid IN (
                SELECT rowid FROM pixiv_first_page ORDER BY rowid DESC LIMIT -1 OFFSET 64
            )", [])?;
            Ok(())
        })
    }
}
