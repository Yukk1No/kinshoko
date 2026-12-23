//! The rows of an inventory read: every image, or those the change log names after `since`.
use super::{ContentRating, Error, FastMap, ProviderImage, filter::COLLECTED_AT, rating};
use crate::library::image_set::{ImageSetPage, SourceRecord, recognize};
use rusqlite::params_from_iter;

/// Source records of one image that can name its image set, in record order.
type Records = Vec<(String, String, Option<String>)>;

fn image_set(records: &Records, name: &str) -> Option<ImageSetPage> {
    let records: Vec<_> = records
        .iter()
        .map(|(source, location, url)| SourceRecord {
            source,
            location,
            url: url.as_deref(),
        })
        .collect();
    recognize(&records, name)
}

/// Recognized image sets, by the library's unique image sequence.
pub(super) type Sets = FastMap<i64, ImageSetPage>;

/// [`Sets`] of the whole library. A full read takes them from another connection, beside the
/// rows, when both transactions see the same revisions.
pub(super) fn read_sets(conn: &rusqlite::Connection) -> Result<Sets, Error> {
    let mut sets = Sets::default();
    let mut links = FastMap::<i64, (String, ImageSetPage)>::default();
    let mut stmt = conn.prepare(
        "SELECT i.seq,s.source,s.location,s.url,i.original_name
         FROM image_source AS s JOIN image AS i ON i.id=s.image_id
         WHERE s.source GLOB 'pixiv:*' OR s.url IS NOT NULL ORDER BY s.rowid",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let seq = r.get(0)?;
        if sets.contains_key(&seq) {
            continue;
        }
        // The first subscription wins over every URL. Recognize it directly from the
        // SQLite row, keeping only the first recognized URL in lexical order otherwise.
        if let Some(set) = subscription_set(r)? {
            sets.insert(seq, set);
            links.remove(&seq);
            continue;
        }
        let Some(url) = r.get::<_, Option<String>>(3)? else {
            continue;
        };
        if links.get(&seq).is_some_and(|(best, _)| *best <= url) {
            continue;
        }
        let record = SourceRecord {
            source: "",
            location: "",
            url: Some(&url),
        };
        if let Some(set) = recognize(&[record], &r.get::<_, String>(4)?) {
            links.insert(seq, (url, set));
        }
    }
    sets.extend(links.into_iter().map(|(seq, (_, set))| (seq, set)));
    Ok(sets)
}

fn subscription_set(row: &rusqlite::Row<'_>) -> rusqlite::Result<Option<ImageSetPage>> {
    let record = SourceRecord {
        source: row.get_ref(1)?.as_str()?,
        location: row.get_ref(2)?.as_str()?,
        url: None,
    };
    Ok(recognize(&[record], ""))
}

/// Give each row its image set from `sets`.
pub(super) fn with_sets(images: &mut [ProviderImage], mut sets: Sets) {
    if sets.is_empty() {
        return;
    }
    for image in images {
        image.set = sets.remove(&image.seq);
    }
}

/// The rows, every one (`since` is `None`) or those the change log names after `since`. A full
/// read leaves the image sets to [`with_sets`].
pub(super) fn read_images(
    conn: &rusqlite::Connection,
    since: Option<i64>,
) -> Result<Vec<ProviderImage>, Error> {
    let only = |prefix: &str, column: &str| {
        since.map_or_else(String::new, |_| {
            format!(" {prefix} {column} IN (SELECT image_id FROM provider_change WHERE seq > ?1)")
        })
    };
    let args: Vec<i64> = since.into_iter().collect();
    let mut folders = FastMap::<String, Vec<String>>::default();
    {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,folder_id FROM folder_member{}",
            only("WHERE", "image_id")
        ))?;
        for row in stmt.query_map(params_from_iter(&args), |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })? {
            let (image, folder) = row?;
            folders.entry(image).or_default().push(folder);
        }
    }
    let mut sources = FastMap::<String, Records>::default();
    if since.is_some() {
        let mut stmt = conn.prepare(&format!(
            "SELECT image_id,source,location,url FROM image_source WHERE (source GLOB 'pixiv:*' OR url IS NOT NULL){} ORDER BY rowid",
            only("AND", "image_id")
        ))?;
        for row in stmt.query_map(params_from_iter(&args), |r| {
            Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?)))
        })? {
            let (image, record) = row?;
            sources.entry(image).or_default().push(record);
        }
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT id,sha256,seq,width,height,{},deleted_at,original_name,imported_at,{COLLECTED_AT},size FROM image{} ORDER BY seq DESC",
        rating::effective_image_rank_sql(),
        only("WHERE", "id")
    ))?;
    let images = stmt
        .query_map(params_from_iter(&args), |r| {
            let id: String = r.get(0)?;
            let original_name: String = r.get(7)?;
            let set = match sources.remove(&id) {
                Some(records) => image_set(&records, &original_name),
                None => None,
            };
            let deleted_at: Option<i64> = r.get(6)?;
            Ok(ProviderImage {
                folders: folders.remove(&id).unwrap_or_default(),
                set,
                id,
                sha256: r.get(1)?,
                seq: r.get(2)?,
                imported_at: r.get(8)?,
                collected_at: r.get(9)?,
                width: r.get(3)?,
                height: r.get(4)?,
                original_name,
                size: r.get(10)?,
                rating: r
                    .get::<_, Option<i64>>(5)?
                    .and_then(ContentRating::from_rank),
                legacy_adult: false,
                deleted: deleted_at.is_some(),
                deleted_at,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(images)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_sets_follow_subscription_then_url_order() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE image(seq INTEGER PRIMARY KEY, id TEXT, original_name TEXT);
             CREATE TABLE image_source(image_id TEXT, source TEXT, location TEXT, url TEXT);
             INSERT INTO image VALUES (1,'a','a_p7.png'),(2,'b','b_p3.png'),(3,'c','c.png');
             INSERT INTO image_source VALUES
             ('a','link','','https://x.com/u/status/1'),
             ('b','link','','https://x.com/u/status/1'),
             ('a','pixiv:42','#p5',NULL),
             ('a','pixiv:99','#p2',NULL),
             ('b','pixiv:invalid','','https://www.pixiv.net/artworks/2'),
             ('b','link','','https://example.com/ignored'),
             ('c','link','','https://example.com/ignored');",
        )
        .unwrap();
        let sets = read_sets(&conn).unwrap();
        assert_eq!(sets.len(), 2);
        assert_eq!(
            (sets[&1].key.as_str(), sets[&1].page),
            ("pixiv:42", Some(5))
        );
        assert_eq!((sets[&2].key.as_str(), sets[&2].page), ("pixiv:2", Some(3)));
    }
}
