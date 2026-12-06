//! Effective tag memberships from one provider read transaction.
use super::{Error, FastMap};
use rusqlite::params_from_iter;
use std::sync::Arc;

/// Memberships from one read share a dictionary and a contiguous array of slots.
/// A delta owns its own table, so prior snapshots retain the facts they observed.
#[derive(Debug, Default)]
struct TagTable {
    names: Vec<String>,
    slots: Vec<usize>,
}

#[derive(Debug, Clone, Default)]
pub(crate) struct ProviderTags {
    table: Option<Arc<TagTable>>,
    range: std::ops::Range<usize>,
}

impl ProviderTags {
    pub(crate) fn iter(&self) -> TagIter<'_> {
        self.into_iter()
    }
}

#[derive(Clone)]
pub(crate) struct TagIter<'a> {
    slots: std::slice::Iter<'a, usize>,
    names: &'a [String],
}

impl<'a> Iterator for TagIter<'a> {
    type Item = &'a String;

    fn next(&mut self) -> Option<Self::Item> {
        self.slots.next().map(|&slot| &self.names[slot])
    }
}

impl<'a> IntoIterator for &'a ProviderTags {
    type Item = &'a String;
    type IntoIter = TagIter<'a>;

    fn into_iter(self) -> Self::IntoIter {
        match &self.table {
            Some(table) => TagIter {
                slots: table.slots[self.range.clone()].iter(),
                names: &table.names,
            },
            None => TagIter {
                slots: [].iter(),
                names: &[],
            },
        }
    }
}

#[cfg(test)]
impl FromIterator<String> for ProviderTags {
    fn from_iter<I: IntoIterator<Item = String>>(iter: I) -> Self {
        let names: Vec<_> = iter.into_iter().collect();
        let range = 0..names.len();
        Self {
            table: Some(Arc::new(TagTable {
                slots: range.clone().collect(),
                names,
            })),
            range,
        }
    }
}

#[derive(Default)]
pub(super) struct Memberships {
    table: Arc<TagTable>,
    ranges: TagRanges,
}

impl Memberships {
    /// Every membership, or those `filter` keeps.
    pub(super) fn read(
        conn: &rusqlite::Connection,
        filter: &str,
        args: &[i64],
    ) -> Result<Self, Error> {
        Self::query(
            conn,
            &format!(
                "SELECT image_id,tag_id FROM effective_tag_mat{filter} ORDER BY image_id,tag_id"
            ),
            params_from_iter(args),
        )
    }

    /// The memberships of `ids`, a JSON array of distinct image IDs: one index seek per image.
    pub(super) fn of_images(conn: &rusqlite::Connection, ids: &str) -> Result<Self, Error> {
        Self::query(
            conn,
            "SELECT e.image_id,e.tag_id FROM json_each(?1) AS j
             CROSS JOIN effective_tag_mat AS e ON e.image_id=j.value",
            [ids],
        )
    }

    fn query(
        conn: &rusqlite::Connection,
        sql: &str,
        params: impl rusqlite::Params,
    ) -> Result<Self, Error> {
        let (table, ranges) = tag_ranges(conn, sql, params)?;
        Ok(Self {
            table: Arc::new(table),
            ranges,
        })
    }

    pub(super) fn take(&mut self, image: &str) -> ProviderTags {
        self.ranges
            .remove(image)
            .map_or_else(ProviderTags::default, |range| ProviderTags {
                table: Some(self.table.clone()),
                range,
            })
    }
}

type TagRanges = FastMap<String, std::ops::Range<usize>>;

fn text_bytes<'a>(row: &'a rusqlite::Row<'_>, index: usize) -> rusqlite::Result<&'a [u8]> {
    match row.get_ref(index)? {
        rusqlite::types::ValueRef::Text(bytes) => Ok(bytes),
        other => Err(rusqlite::Error::InvalidColumnType(
            index,
            row.as_ref().column_name(index)?.to_owned(),
            other.data_type(),
        )),
    }
}

/// Rows of (image, tag), each image's rows together.
fn tag_ranges(
    conn: &rusqlite::Connection,
    sql: &str,
    params: impl rusqlite::Params,
) -> Result<(TagTable, TagRanges), Error> {
    let mut table = TagTable::default();
    let mut ranges = TagRanges::default();
    let mut dictionary = FastMap::<Box<[u8]>, usize>::default();
    let mut stmt = conn.prepare(sql)?;
    let mut rows = stmt.query(params)?;
    let mut image = String::new();
    let mut start = 0;
    let mut previous = 0..0;
    while let Some(row) = rows.next()? {
        if image.as_bytes() != text_bytes(row, 0)? {
            if start < table.slots.len() {
                previous = start..table.slots.len();
                ranges.insert(std::mem::take(&mut image), previous.clone());
            }
            image = row.get(0)?;
            start = table.slots.len();
        }
        let tag = text_bytes(row, 1)?;
        // Neighbouring images often carry the same tags. Compare the previous
        // slot before hashing and decode the UTF-8 only for new dictionary keys.
        let offset = table.slots.len() - start;
        let matched = table.slots[previous.clone()]
            .get(offset)
            .copied()
            .filter(|&slot| table.names[slot].as_bytes() == tag);
        let slot = match matched.or_else(|| dictionary.get(tag).copied()) {
            Some(slot) => slot,
            None => {
                let slot = table.names.len();
                table.names.push(row.get(1)?);
                dictionary.insert(tag.into(), slot);
                slot
            }
        };
        table.slots.push(slot);
    }
    if start < table.slots.len() {
        ranges.insert(image, start..table.slots.len());
    }
    Ok((table, ranges))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn full_and_delta_memberships_round_trip_arbitrary_text_and_share_tag_slots() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE effective_tag_mat(image_id TEXT,tag_id TEXT,PRIMARY KEY(image_id,tag_id)) WITHOUT ROWID").unwrap();
        let tags = ["", "a\0b", "quote\"slash\\", "é"];
        for image in ["one", "two"] {
            for tag in tags {
                db.execute("INSERT INTO effective_tag_mat VALUES(?1,?2)", [image, tag])
                    .unwrap();
            }
        }
        let all = "SELECT image_id,tag_id FROM effective_tag_mat ORDER BY image_id,tag_id";
        let (table, ranges) = tag_ranges(&db, all, []).unwrap();
        assert_eq!(
            table.slots[ranges["one"].clone()],
            table.slots[ranges["two"].clone()]
        );
        assert_eq!(table.names.len(), tags.len());
        let found: BTreeSet<_> = table.slots[ranges["one"].clone()]
            .iter()
            .map(|&slot| table.names[slot].as_str())
            .collect();
        assert_eq!(found, tags.into_iter().collect());
        let listed = Memberships::of_images(&db, r#"["two","missing"]"#).unwrap();
        let (delta, delta_ranges) = (&*listed.table, &listed.ranges);
        let changed: BTreeSet<_> = delta.slots[delta_ranges["two"].clone()]
            .iter()
            .map(|&slot| delta.names[slot].as_str())
            .collect();
        assert_eq!(changed, found);
        db.execute_batch("INSERT INTO effective_tag_mat VALUES('bad',CAST(x'61FF62' AS TEXT))")
            .unwrap();
        assert!(tag_ranges(&db, all, []).is_err());
    }
}
