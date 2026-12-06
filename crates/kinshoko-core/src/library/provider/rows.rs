//! The rows of an inventory read: every image, or those the change log names after `since`.
use super::{ContentRating, Error, FastMap, ProviderImage, rating};
use rusqlite::params_from_iter;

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
    let __t = std::time::Instant::now();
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
    eprintln!(
        "S24PROF ri.folders {:.3}",
        __t.elapsed().as_secs_f64() * 1000.0
    );
    let __t = std::time::Instant::now();
    let mut sources = FastMap::<String, Vec<(String, String, Option<String>)>>::default();
    {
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
    eprintln!(
        "S24PROF ri.sources {:.3}",
        __t.elapsed().as_secs_f64() * 1000.0
    );
    let __t = std::time::Instant::now();
    if since.is_none() {
        let mut probe = conn.prepare("SELECT id,sha256,seq,width,height,effective_rank,deleted_at IS NOT NULL,original_name,imported_at FROM image ORDER BY seq DESC")?;
        let mut rows = probe.query([])?;
        let mut n = 0usize;
        while let Some(r) = rows.next()? {
            n += r.get_ref(0)?.as_bytes().map_or(0, <[u8]>::len)
                + r.get_ref(7)?.as_bytes().map_or(0, <[u8]>::len);
        }
        eprintln!(
            "S24PROF ri.probe_raw {:.3}",
            __t.elapsed().as_secs_f64() * 1000.0
        );
        let __t = std::time::Instant::now();
        let mut probe = conn.prepare("SELECT image_id,folder_id FROM folder_member")?;
        let mut rows = probe.query([])?;
        while let Some(r) = rows.next()? {
            n += r.get_ref(0)?.as_bytes().map_or(0, <[u8]>::len);
        }
        eprintln!(
            "S24PROF ri.probe_folders_raw {:.3}",
            __t.elapsed().as_secs_f64() * 1000.0
        );
        let __t = std::time::Instant::now();
        eprintln!("S24PROF ri.sources_n {} {}", sources.len(), n);
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT id,sha256,seq,width,height,{},deleted_at IS NOT NULL,original_name,imported_at FROM image{} ORDER BY seq DESC",
        rating::effective_image_rank_sql(),
        only("WHERE", "id")
    ))?;
    let images = stmt
        .query_map(params_from_iter(&args), |r| {
            let id: String = r.get(0)?;
            let name = r.get_ref(7)?.as_str()?;
            let records = sources.remove(&id).unwrap_or_default();
            let records: Vec<_> = records
                .iter()
                .map(
                    |(source, location, url)| crate::library::image_set::SourceRecord {
                        source,
                        location,
                        url: url.as_deref(),
                    },
                )
                .collect();
            Ok(ProviderImage {
                folders: folders.remove(&id).unwrap_or_default(),
                set: crate::library::image_set::recognize(&records, name),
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
    let __t = std::time::Instant::now();
    let _ = __t;
    Ok(images)
}
