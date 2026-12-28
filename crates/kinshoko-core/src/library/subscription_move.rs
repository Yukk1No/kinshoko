//! 订阅改了收进的资料库以后，把旧库里收的图移到新库（#461）。
//!
//! - 只移画师没动过的图：不在回收站，不在文件夹里，没被参考组用到，没有人工标签决定、本库备注
//!   与人工分级，来源也只有这条订阅的这些作品。别的都留在原处（“人工整理优先”）。
//! - 移 = 原图按订阅收进的写入顺序进新库（来源层照旧重建，打标与颜色在新库重新生成），旧库里的
//!   那张移进回收站。撤销反过来：旧库的恢复，新库去掉这一层来源；新库的图是这次移过来才有的、
//!   去掉后没有别的来源时移进回收站。
//! - 不经浏览视角：安全模式下被封印的图照样移。

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, params};

use super::edit::{ImageEdit, edit_in};
use super::subscription_import::PIXIV_TRANSLATION;
use super::tags::FactSource;
use super::{Error, Library, SubscriptionPage, WorkTag};
use crate::reference_groups::ReferenceGroupUsage;

/// 一张订阅收进来的图里的一页作品：哪个来源的哪个作品的第几页。
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ReceivedPageRef {
    pub source: String,
    pub work_id: String,
    pub page: u32,
}

/// 能移的一张图：原图的 SHA-256 与在新库重建来源层要用的各页。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MovableImage {
    pub image_id: String,
    pub sha256: String,
    pub pages: Vec<SubscriptionPage>,
}

/// 收进本库的结果，撤销时照它回到原来的样子。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReceivedMove {
    pub image_id: String,
    /// 本库原来没有这张图。
    pub created: bool,
    /// 本库原来有这张图，在回收站里，这次恢复了。
    pub restored: bool,
    /// 本库原来就有的来源层。
    pub had_layers: Vec<String>,
}

impl Library {
    /// `image_id` 能不能移走：能时给出要带走的东西，留在原处时为空。`pages` 是订阅记录里指向
    /// 这张图的各页。
    pub fn movable_image(
        &self,
        image_id: &str,
        pages: &[ReceivedPageRef],
        usage: &dyn ReferenceGroupUsage,
    ) -> Result<Option<MovableImage>, Error> {
        let found = {
            let conn = self.inner.readers.get();
            read_movable(&conn, image_id, pages)?
        };
        let Some(found) = found else {
            return Ok(None);
        };
        Ok(self.unused_by_groups(image_id, usage)?.then_some(found))
    }

    fn unused_by_groups(
        &self,
        image_id: &str,
        usage: &dyn ReferenceGroupUsage,
    ) -> Result<bool, Error> {
        let used = usage
            .groups_using(&self.inner.info.id, &[image_id.to_owned()])
            .map_err(Error::reference_groups)?;
        Ok(used.is_empty())
    }

    /// One source query per old library. Release the reader before checking group usage.
    pub(crate) fn movable_flags(
        &self,
        wanted: &[(&str, &[ReceivedPageRef])],
        usage: &dyn ReferenceGroupUsage,
    ) -> Vec<Option<()>> {
        let ids: Vec<_> = wanted.iter().map(|&(id, _)| id).collect();
        let candidates = read_candidates(&self.inner.readers.get(), &ids, false);
        wanted
            .iter()
            .map(|&(id, pages)| {
                // A malformed row must not disqualify unrelated images in the same library.
                let eligible = match &candidates {
                    Ok(found) => matching_sources(found, id, pages).is_some(),
                    Err(_) => read_candidates(&self.inner.readers.get(), &[id], false)
                        .is_ok_and(|found| matching_sources(&found, id, pages).is_some()),
                };
                (eligible && self.unused_by_groups(id, usage).unwrap_or(false)).then_some(())
            })
            .collect()
    }

    /// 把从别的库移来的图收进本库；返回本库的图 id，以及这张图是不是这次才进本库。本库已有
    /// 字节相同的图时只合并来源；它在回收站里就恢复。
    pub fn receive_moved(&self, image: &MovableImage, bytes: &[u8]) -> Result<ReceivedMove, Error> {
        let existing: Option<(String, Option<i64>)> = self
            .inner
            .readers
            .get()
            .query_row(
                "SELECT id, deleted_at FROM image WHERE sha256 = ?1",
                [&image.sha256],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let had_layers: Vec<String> = match &existing {
            Some((id, _)) => {
                let conn = self.inner.readers.get();
                let mut stmt = conn.prepare_cached(
                    "SELECT DISTINCT source FROM image_source WHERE image_id = ?1",
                )?;
                let found: Vec<String> = stmt
                    .query_map([id], |row| row.get(0))?
                    .collect::<Result<_, _>>()?;
                found
            }
            None => Vec::new(),
        };
        let mut id = None;
        for page in &image.pages {
            id = Some(self.import_from_subscription(page.clone(), bytes)?);
        }
        let id = id.ok_or(Error::UnknownImage)?;
        let restored = matches!(existing, Some((_, Some(_))));
        if restored {
            edit_in(
                &self.inner,
                std::slice::from_ref(&id),
                &[ImageEdit::Restore],
                true,
            )?;
        }
        Ok(ReceivedMove {
            image_id: id,
            created: existing.is_none(),
            restored,
            had_layers,
        })
    }

    /// 要移走的图的原文件位置，不经浏览视角。
    pub fn moved_original(&self, image_id: &str) -> Result<std::path::PathBuf, Error> {
        self.inner.original_path(image_id)
    }

    /// 移走以后把旧库的这张图移进回收站：在同一个事务里再看一次它还是没动过的（来源只有 `layers`，
    /// 不在文件夹里，没有人工标签、备注与分级）才移，返回移了没有。不经浏览视角。
    pub fn trash_moved_if_untouched(
        &self,
        image_id: &str,
        layers: &[FactSource],
    ) -> Result<bool, Error> {
        let id = image_id.to_owned();
        let allowed: HashSet<String> = layers.iter().map(|l| l.as_str().to_owned()).collect();
        self.inner.commit(move |tx, effects| {
            let untouched: bool = tx.query_row(
                "SELECT deleted_at IS NULL AND note_manual IS NULL AND rating_manual IS NULL
                        AND NOT EXISTS (SELECT 1 FROM folder_member WHERE image_id = ?1)
                        AND NOT EXISTS (SELECT 1 FROM tag_decision WHERE image_id = ?1)
                 FROM image WHERE id = ?1",
                [&id],
                |row| row.get(0),
            )?;
            let sources: Vec<String> = {
                let mut stmt = tx.prepare_cached(
                    "SELECT DISTINCT source FROM image_source WHERE image_id = ?1",
                )?;
                stmt.query_map([&id], |row| row.get(0))?
                    .collect::<Result<_, _>>()?
            };
            if !untouched || sources.iter().any(|s| !allowed.contains(s)) {
                return Ok(false);
            }
            // 换位置（#149）锁着这张图（例如要复用它）：当作动过，留着。
            match super::capture_move::require_unreserved(tx, std::slice::from_ref(&id)) {
                Err(Error::CaptureMoveConflict) => return Ok(false),
                other => other?,
            }
            tx.execute(
                "UPDATE image SET deleted_at = coalesce(deleted_at, ?1), eagle_initial_trash = 0
                 WHERE id = ?2",
                params![super::now_ms(), id],
            )?;
            effects.list_stale();
            effects.vocabulary();
            effects.images([id]);
            Ok(true)
        })
    }

    /// 移进回收站，不经浏览视角。
    pub fn trash_moved(&self, ids: &[String]) -> Result<(), Error> {
        edit_in(&self.inner, ids, &[ImageEdit::Delete], true)
    }

    /// 从回收站恢复，不经浏览视角。
    /// 返回这次真从回收站里拿出来的图（原来就看得见的不算），撤销失败时只把这些放回去。有一张已经
    /// 不在本库（从回收站里永久删除了）时什么都不动，返回 [`Error::UnknownImage`]。
    pub fn restore_moved(&self, ids: &[String]) -> Result<Vec<String>, Error> {
        let trashed: Vec<String> = {
            let conn = self.inner.readers.get();
            let mut stmt =
                conn.prepare_cached("SELECT deleted_at IS NOT NULL FROM image WHERE id = ?1")?;
            let mut out = Vec::new();
            for id in ids {
                match stmt
                    .query_row([id], |row| row.get::<_, bool>(0))
                    .optional()?
                {
                    None => return Err(Error::UnknownImage),
                    Some(true) => out.push(id.clone()),
                    Some(false) => {}
                }
            }
            out
        };
        if !trashed.is_empty() {
            edit_in(&self.inner, &trashed, &[ImageEdit::Restore], true)?;
        }
        Ok(trashed)
    }

    /// 撤销移进本库：去掉 `layers` 这几层来源；原来在回收站里（`restored`），或这次才有（`created`）且
    /// 去掉后没有别的来源时，移进回收站。
    pub fn undo_receive_moved(
        &self,
        image_id: &str,
        layers: &[FactSource],
        created: bool,
        restored: bool,
    ) -> Result<(), Error> {
        let id = image_id.to_owned();
        let layers: Vec<String> = layers.iter().map(|l| l.as_str().to_owned()).collect();
        self.inner.commit(move |tx, effects| {
            // 换位置（#149）锁着这张图时一点不删：去掉来源后才发现回收不了，会留下没有来源的图。
            super::capture_move::require_unreserved(tx, std::slice::from_ref(&id))?;
            for layer in &layers {
                tx.execute(
                    "DELETE FROM image_source WHERE image_id = ?1 AND source = ?2",
                    params![id, layer],
                )?;
                tx.execute(
                    "DELETE FROM tag_fact WHERE image_id = ?1 AND source = ?2",
                    params![id, layer],
                )?;
                tx.execute(
                    "DELETE FROM rating_fact WHERE image_id = ?1 AND source = ?2",
                    params![id, layer],
                )?;
            }
            effects.list_stale();
            effects.vocabulary();
            effects.images([id]);
            Ok(())
        })?;
        let bare = self.inner.readers.get().query_row(
            "SELECT NOT EXISTS (SELECT 1 FROM image_source WHERE image_id = ?1)",
            [image_id],
            |row| row.get::<_, bool>(0),
        )?;
        if restored || (created && bare) {
            self.trash_moved(&[image_id.to_owned()])?;
        }
        Ok(())
    }
}

struct MoveSource {
    layer: String,
    location: String,
    url: Option<String>,
}

type Candidates = HashMap<String, Vec<MoveSource>>;

fn read_candidates(conn: &Connection, ids: &[&str], with_urls: bool) -> Result<Candidates, Error> {
    let url = if with_urls { "s.url" } else { "NULL" };
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT i.id, s.source, s.location, {url} FROM image i
         JOIN image_source s ON s.image_id = i.id
         WHERE i.id IN (SELECT value FROM json_each(?1))
           AND i.deleted_at IS NULL AND i.note_manual IS NULL AND i.rating_manual IS NULL
           AND NOT EXISTS (SELECT 1 FROM folder_member WHERE image_id = i.id)
           AND NOT EXISTS (SELECT 1 FROM tag_decision WHERE image_id = i.id)",
    ))?;
    let mut rows = stmt.query([serde_json::to_string(ids).expect("string IDs")])?;
    let mut found = Candidates::new();
    while let Some(row) = rows.next()? {
        found.entry(row.get(0)?).or_default().push(MoveSource {
            layer: row.get(1)?,
            location: row.get(2)?,
            url: row.get(3)?,
        });
    }
    Ok(found)
}

fn matching_sources<'a>(
    found: &'a Candidates,
    image_id: &str,
    pages: &[ReceivedPageRef],
) -> Option<Vec<&'a MoveSource>> {
    let sources = found.get(image_id)?;
    let layers: HashSet<String> = pages
        .iter()
        .map(|p| {
            FactSource::subscription(&p.source, &p.work_id)
                .as_str()
                .to_owned()
        })
        .collect();
    if sources.iter().any(|source| !layers.contains(&source.layer)) {
        return None;
    }
    pages
        .iter()
        .map(|page| {
            let layer = FactSource::subscription(&page.source, &page.work_id);
            let suffix = format!("#p{}", page.page);
            sources
                .iter()
                .find(|source| source.layer == layer.as_str() && source.location.ends_with(&suffix))
        })
        .collect()
}

fn read_movable(
    conn: &Connection,
    image_id: &str,
    pages: &[ReceivedPageRef],
) -> Result<Option<MovableImage>, Error> {
    let candidates = read_candidates(conn, &[image_id], true)?;
    let Some(sources) = matching_sources(&candidates, image_id, pages) else {
        return Ok(None);
    };
    let (sha256, original_name, collected_at): (String, String, i64) = conn.query_row(
        "SELECT sha256, original_name, coalesce(collected_at, imported_at) FROM image WHERE id = ?1",
        [image_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    let mut out = Vec::with_capacity(pages.len());
    for (page, source) in pages.iter().zip(sources) {
        let layer = FactSource::subscription(&page.source, &page.work_id);
        let page_url = source.url.clone().unwrap_or_else(|| {
            source
                .location
                .rsplit_once("#p")
                .expect("matched page suffix")
                .0
                .to_owned()
        });
        let (author, tags) = layer_tags(conn, image_id, &layer)?;
        let explicit: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM rating_fact
                            WHERE image_id = ?1 AND source = ?2 AND rating = 'explicit')",
            params![image_id, layer.as_str()],
            |row| row.get(0),
        )?;
        out.push(SubscriptionPage {
            source: page.source.clone(),
            work_id: page.work_id.clone(),
            page: page.page,
            original_name: original_name.clone(),
            page_url,
            author,
            tags,
            explicit,
            collected_at,
        });
    }
    Ok(Some(MovableImage {
        image_id: image_id.to_owned(),
        sha256,
        pages: out,
    }))
}

/// 已对齐的一般标签优先用外部名称，其余按来源名称（译名除外）、不分语言的别名、标签名的顺序找；
/// pixiv 带来的简体中文译名一并带上。
fn layer_tags(
    conn: &Connection,
    image_id: &str,
    layer: &FactSource,
) -> Result<(Option<String>, Vec<WorkTag>), Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT t.namespace,
                coalesce((SELECT name FROM tag_external e
                          WHERE e.tag_id = t.id AND t.namespace = 'general' ORDER BY name LIMIT 1),
                         (SELECT name FROM tag_source_name s WHERE s.tag_id = t.id AND s.source <> ?3
                          ORDER BY name LIMIT 1),
                         (SELECT name FROM tag_alias a WHERE a.tag_id = t.id AND a.lang IS NULL
                          ORDER BY name LIMIT 1),
                         (SELECT name FROM tag_name n WHERE n.tag_id = t.id ORDER BY lang LIMIT 1)),
                (SELECT name FROM tag_source_name s WHERE s.tag_id = t.id AND s.source = ?3
                 ORDER BY rowid LIMIT 1)
         FROM tag_fact f JOIN tag t ON t.id = f.tag_id
         WHERE f.image_id = ?1 AND f.source = ?2
         ORDER BY t.namespace, 2",
    )?;
    let rows: Vec<(String, Option<String>, Option<String>)> = stmt
        .query_map(
            params![image_id, layer.as_str(), PIXIV_TRANSLATION],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?
        .collect::<Result<_, _>>()?;
    let mut author = None;
    let mut tags = Vec::new();
    for (namespace, name, translated_name) in rows {
        let Some(name) = name else { continue };
        if namespace == "artist" && author.is_none() {
            author = Some(name);
        } else {
            tags.push(WorkTag {
                name,
                translated_name,
            });
        }
    }
    Ok((author, tags))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn eligibility_needs_no_payload_tables_and_checks_every_page() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE image (id TEXT, deleted_at INTEGER, note_manual TEXT, rating_manual TEXT);
             CREATE TABLE folder_member (image_id TEXT);
             CREATE TABLE tag_decision (image_id TEXT);
             CREATE TABLE image_source (image_id TEXT, source TEXT, location TEXT);
             INSERT INTO image (id) VALUES ('i');
             INSERT INTO image_source VALUES ('i', 'pixiv:42', 'work#p0');"
        ).unwrap();
        let first = ReceivedPageRef {
            source: "pixiv".into(),
            work_id: "42".into(),
            page: 0,
        };
        let second = ReceivedPageRef {
            page: 1,
            ..first.clone()
        };
        let eligible = |pages: &[ReceivedPageRef]| {
            matching_sources(&read_candidates(&conn, &["i"], false).unwrap(), "i", pages).is_some()
        };
        assert!(eligible(std::slice::from_ref(&first)));
        assert!(!eligible(&[first.clone(), second.clone()]));
        conn.execute_batch("INSERT INTO image_source VALUES ('i', 'pixiv:42', 'work#p1')")
            .unwrap();
        assert!(eligible(&[first.clone(), second]));
        conn.execute_batch("INSERT INTO image_source VALUES ('i', 'file', 'other')")
            .unwrap();
        assert!(!eligible(&[first]));
    }
}
