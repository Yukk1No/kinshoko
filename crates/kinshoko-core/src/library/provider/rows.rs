//! The rows of an inventory read: every image, or those the change log names after `since`.
use super::{ContentRating, Error, FastMap, ProviderImage, rating};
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

/// The image set of every image with a source record that can name one, by image ID.
pub(super) type Sets = FastMap<String, Option<ImageSetPage>>;

/// [`Sets`] of the whole library. A full read takes them from another connection, beside the
/// rows, when both transactions see the same revisions.
pub(super) fn read_sets(conn: &rusqlite::Connection) -> Result<Sets, Error> {
    let mut found = FastMap::<String, (String, Records)>::default();
    let mut stmt = conn.prepare(
        "SELECT s.image_id,s.source,s.location,s.url,i.original_name
         FROM image_source AS s JOIN image AS i ON i.id=s.image_id
         WHERE s.source GLOB 'pixiv:*' OR s.url IS NOT NULL ORDER BY s.rowid",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let image: String = r.get(0)?;
        let record = (r.get(1)?, r.get(2)?, r.get(3)?);
        match found.get_mut(&image) {
            Some((_, records)) => records.push(record),
            None => {
                found.insert(image, (r.get(4)?, vec![record]));
            }
        }
    }
    Ok(found
        .into_iter()
        .map(|(id, (name, records))| {
            let set = image_set(&records, &name);
            (id, set)
        })
        .collect())
}

/// Give each row its image set from `sets`.
pub(super) fn with_sets(images: &mut [ProviderImage], mut sets: Sets) {
    if sets.is_empty() {
        return;
    }
    for image in images {
        if let Some(set) = sets.remove(&image.id) {
            image.set = set;
        }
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
    let __t = std::time::Instant::now();
    let mut stmt = conn.prepare(&format!(
        "SELECT id,sha256,seq,width,height,{},deleted_at IS NOT NULL,original_name,imported_at FROM image{} ORDER BY seq DESC",
        rating::effective_image_rank_sql(),
        only("WHERE", "id")
    ))?;
    let images = stmt
        .query_map(params_from_iter(&args), |r| {
            let id: String = r.get(0)?;
            let set = match sources.remove(&id) {
                Some(records) => image_set(&records, r.get_ref(7)?.as_str()?),
                None => None,
            };
            Ok(ProviderImage {
                folders: folders.remove(&id).unwrap_or_default(),
                set,
                id,
                sha256: r.get(1)?,
                seq: r.get(2)?,
                imported_at: r.get(8)?,
                width: r.get(3)?,
                height: r.get(4)?,
                rating: r
                    .get::<_, Option<i64>>(5)?
                    .and_then(ContentRating::from_rank),
                legacy_adult: false,
                deleted: r.get(6)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    eprintln!(
        "S24PROF ri.images {:.3}",
        __t.elapsed().as_secs_f64() * 1000.0
    );
    Ok(images)
}
