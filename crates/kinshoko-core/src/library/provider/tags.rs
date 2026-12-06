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

pub(super) struct Memberships {
    table: Arc<TagTable>,
    ranges: TagRanges,
}

impl Memberships {
    pub(super) fn read(
        conn: &rusqlite::Connection,
        filter: &str,
        args: &[i64],
    ) -> Result<Self, Error> {
        let (table, ranges) = tag_ranges(conn, filter, args)?;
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

fn tag_ranges(
    conn: &rusqlite::Connection,
    filter: &str,
    args: &[i64],
) -> Result<(TagTable, TagRanges), Error> {
    // Small deltas already read very few rows. For a full inventory return a
    // single SQLite row per image instead of repeating its ID for every tag.
    if filter.is_empty() {
        match grouped_tags(conn) {
            Err(Error::Db(e)) if e.sqlite_error_code() == Some(rusqlite::ErrorCode::TooBig) => {}
            result => return result,
        }
    }
    streamed_tags(conn, filter, args)
}

fn grouped_tags(conn: &rusqlite::Connection) -> Result<(TagTable, TagRanges), Error> {
    let mut stmt = conn.prepare(
        "SELECT image_id, group_concat(CASE typeof(tag_id) WHEN 'text' THEN tag_id
                ELSE CAST(x'FE' AS TEXT) END, x'FF'), count(*)
         FROM effective_tag_mat GROUP BY image_id",
    )?;
    let mut rows = stmt.query([])?;
    let mut table = TagTable::default();
    let mut ranges = TagRanges::default();
    let mut dictionary = FastMap::<Box<[u8]>, usize>::default();
    while let Some(row) = rows.next()? {
        let start = table.slots.len();
        // FF cannot occur in UTF-8. Check the count as well so an invalid FF
        // in an externally edited tag cannot silently become two valid tags.
        let expected: i64 = row.get(2)?;
        for tag in text_bytes(row, 1)?.split(|&byte| byte == 0xff) {
            let slot = match dictionary.get(tag) {
                Some(&slot) => slot,
                None => {
                    let name = std::str::from_utf8(tag).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            1,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })?;
                    let slot = table.names.len();
                    table.names.push(name.to_owned());
                    dictionary.insert(tag.into(), slot);
                    slot
                }
            };
            table.slots.push(slot);
        }
        if usize::try_from(expected) != Ok(table.slots.len() - start) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "invalid provider tag bytes",
            )
            .into());
        }
        ranges.insert(row.get(0)?, start..table.slots.len());
    }
    Ok((table, ranges))
}

fn streamed_tags(
    conn: &rusqlite::Connection,
    filter: &str,
    args: &[i64],
) -> Result<(TagTable, TagRanges), Error> {
    let mut table = TagTable::default();
    let mut ranges = TagRanges::default();
    let mut dictionary = FastMap::<Box<[u8]>, usize>::default();
    let mut stmt = conn.prepare(&format!(
        "SELECT image_id,tag_id FROM effective_tag_mat{filter} ORDER BY image_id,tag_id"
    ))?;
    let mut rows = stmt.query(params_from_iter(args))?;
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
        let (table, ranges) = tag_ranges(&db, "", &[]).unwrap();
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
        let (delta, delta_ranges) = streamed_tags(&db, " WHERE image_id='two'", &[]).unwrap();
        let changed: BTreeSet<_> = delta.slots[delta_ranges["two"].clone()]
            .iter()
            .map(|&slot| delta.names[slot].as_str())
            .collect();
        assert_eq!(changed, found);
        db.execute_batch("INSERT INTO effective_tag_mat VALUES('bad',CAST(x'61FF62' AS TEXT))")
            .unwrap();
        assert!(grouped_tags(&db).is_err());
    }
}
