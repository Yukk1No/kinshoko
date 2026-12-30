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
        if self.library.info().id != reference.library_id {
            return Err(Error::SourceChanged);
        }
        let conn = self.library.inner.readers.get();
        let mut stmt = conn.prepare_cached(
            "SELECT group_id, member_id FROM collect_placement p
             LEFT JOIN collect_relink r ON r.placement_id=p.placement_id AND confirmed=0
             WHERE p.placement_id=?1 AND p.image_id=?2",
        )?;
        let mut rows = stmt.query(params![self.placement_id, reference.image_id])?;
        let mut row = rows.next()?.ok_or(Error::SourceChanged)?;
        let mut members = Vec::new();
        while let Some(group_id) = row.get(0)? {
            members.push(GroupMemberRef {
                group_id,
                member_id: row.get(1)?,
            });
            let Some(next) = rows.next()? else { break };
            row = next;
        }
        Ok(members)
    }

    /// Called only while the member still holds the capture. Any competing unfinished
    /// attempt on this same member therefore did not publish its reference.
    pub(crate) fn begin(self, member: &GroupMemberRef) -> Result<(), Error> {
        self.write(
            member,
            "INSERT OR REPLACE INTO collect_relink (placement_id, group_id, member_id, confirmed)
             VALUES (?1, ?2, ?3, 0)",
        )
        .map(drop)
    }

    /// Confirm before unlinking history. An obsolete attempt has no contribution.
    pub(crate) fn finish(self, member: &GroupMemberRef, linked: bool) -> Result<(), Error> {
        let sql = if linked {
            "UPDATE collect_relink SET confirmed=1 WHERE placement_id=?1 AND group_id=?2 AND member_id=?3"
        } else {
            "DELETE FROM collect_relink WHERE placement_id=?1 AND group_id=?2 AND member_id=?3 AND confirmed=0"
        };
        let changed = self.write(member, sql)?;
        if linked && changed == 0 {
            return Err(Error::SourceChanged);
        }
        Ok(())
    }

    fn write(self, member: &GroupMemberRef, sql: &'static str) -> Result<usize, Error> {
        let (id, member) = (self.placement_id.to_owned(), member.clone());
        Ok(self.library.inner.writer.run(move |conn| {
            conn.prepare_cached(sql)?
                .execute(params![id, member.group_id, member.member_id])
        })?)
    }
}
