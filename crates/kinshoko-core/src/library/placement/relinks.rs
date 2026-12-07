use super::{Error, Library};
use crate::desktop::{CollectedCapture, GroupMemberRef};
use rusqlite::params;

/// The durable handoff between a placement in SQLite and its reference-group files.
#[derive(Clone, Copy)]
pub struct PlacementRelinks<'a> {
    library: &'a Library,
    placement_id: &'a str,
}

impl Library {
    pub fn placement_relinks<'a>(&'a self, placement_id: &'a str) -> PlacementRelinks<'a> {
        PlacementRelinks {
            library: self,
            placement_id,
        }
    }
}

impl PlacementRelinks<'_> {
    pub(crate) fn pending(
        self,
        reference: &CollectedCapture,
    ) -> Result<Vec<GroupMemberRef>, Error> {
        if self.library.info().id != reference.library_id
            || self
                .library
                .collect_placement(self.placement_id)?
                .is_none_or(|row| row.image_id != reference.image_id)
        {
            return Err(Error::SourceChanged);
        }
        let conn = self.library.inner.readers.get();
        let mut stmt = conn.prepare_cached(
            "SELECT group_id, member_id FROM collect_relink WHERE placement_id=?1 AND confirmed=0",
        )?;
        let members = stmt.query_map([self.placement_id], |row| {
            Ok(GroupMemberRef {
                group_id: row.get(0)?,
                member_id: row.get(1)?,
            })
        })?;
        Ok(members.collect::<Result<_, _>>()?)
    }

    /// Called only while the member still holds the capture. Any competing unfinished
    /// attempt on this same member therefore did not publish its reference.
    pub(crate) fn begin(self, member: &GroupMemberRef) -> Result<(), Error> {
        let (id, member) = (self.placement_id.to_owned(), member.clone());
        self.library.inner.writer.run(move |conn| {
            conn.execute(
                "INSERT OR REPLACE INTO collect_relink (placement_id, group_id, member_id, confirmed)
                 VALUES (?1, ?2, ?3, 0)",
                params![id, member.group_id, member.member_id],
            )
        })?;
        Ok(())
    }

    /// Confirm before unlinking history. An obsolete attempt has no contribution.
    pub(crate) fn finish(self, member: &GroupMemberRef, linked: bool) -> Result<(), Error> {
        let (id, member) = (self.placement_id.to_owned(), member.clone());
        let sql = if linked {
            "UPDATE collect_relink SET confirmed=1 WHERE placement_id=?1 AND group_id=?2 AND member_id=?3"
        } else {
            "DELETE FROM collect_relink WHERE placement_id=?1 AND group_id=?2 AND member_id=?3 AND confirmed=0"
        };
        let changed =
            self.library.inner.writer.run(move |conn| {
                conn.execute(sql, params![id, member.group_id, member.member_id])
            })?;
        if linked && changed == 0 {
            return Err(Error::SourceChanged);
        }
        Ok(())
    }
}
