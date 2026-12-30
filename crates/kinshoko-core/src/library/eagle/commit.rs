//! 写入一个 Eagle 条目的来源层（与原图同一事务）。

use super::*;
use crate::library::eagle_tags::{artist_name, resolve_artist, retained_general_artist};
use crate::library::rating::adult_mark;

/// 这个 Eagle 条目在本库里的状况。
pub(in crate::library) enum Existing {
    /// 从没迁入过。
    New,
    /// 同样的原图已绑定；`unchanged` 表示元数据与状态都和上次一样，不必再写。
    Bound { image_id: String, unchanged: bool },
    /// 迁入过，但原图内容变了；旧内容是 `previous_image_id`。
    Changed { previous_image_id: String },
}

pub(in crate::library) fn existing(
    tx: &Transaction,
    item: &Item,
    sha: &str,
) -> Result<Existing, Error> {
    let mut stmt = tx.prepare_cached(
        "SELECT sha256, image_id, state, raw_item_json FROM source_binding
         WHERE source_id = ?1 AND external_id = ?2",
    )?;
    let mut rows = stmt.query(params![item.source_id, item.metadata.id])?;
    let mut bound = None;
    let mut previous = None;
    while let Some(row) = rows.next()? {
        let state = row.get::<_, String>(2)?;
        if row.get::<_, String>(0)? == sha {
            let same = state == item.state() && row.get::<_, String>(3)? == item.raw;
            bound = Some((row.get(1)?, same));
        } else if state != "superseded" && previous.is_none() {
            previous = Some(row.get(1)?);
        }
    }
    Ok(match (bound, previous) {
        (Some((image_id, same)), other) => Existing::Bound {
            image_id,
            unchanged: same && other.is_none(),
        },
        (None, Some(previous_image_id)) => Existing::Changed { previous_image_id },
        (None, None) => Existing::New,
    })
}

pub(in crate::library) struct CommitContext {
    pub(in crate::library) now: i64,
    pub(in crate::library) created_in_this_task: bool,
}

/// 写入（或刷新）这个条目的 Eagle 来源层，仍处在原图的提交事务中：原样 JSON、绑定状态、
/// 区域评论、标签（与 Library::replace_source_tags 相同的分层）、来源备注与链接、文件夹归属。
/// 人工整理与已有回收站状态保持；同批新建图的初始 Eagle 状态由同批条目共同决定。
pub(in crate::library) fn commit(
    tx: &Transaction,
    translations: &tags::TranslationIndex,
    item: &Item,
    sha: &str,
    image_id: &str,
    location: &str,
    context: CommitContext,
) -> Result<i64, Error> {
    let CommitContext {
        now,
        created_in_this_task,
    } = context;
    let source = FactSource::eagle(&format!("{}:{}", item.source_id, item.metadata.id));
    let previous_raw: Option<String> = tx
        .prepare_cached(
            "SELECT raw_item_json FROM source_binding
             WHERE source_id = ?1 AND external_id = ?2 AND sha256 = ?3",
        )?
        .query_row(params![item.source_id, item.metadata.id, sha], |r| r.get(0))
        .optional()?;
    let first_seen = previous_raw.is_none();
    let previous: Value = previous_raw
        .and_then(|raw| parse(&raw).ok())
        .unwrap_or_default();
    // Eagle 原文是本库的来源名称，不是某种语言的名称（ADR-0012）。
    // R-18 只体现为分级，不作为标签进库（见 adult_mark）。
    let source_tags = adult_mark::tags_to_keep(&item.metadata.tags)
        .map(|name| {
            let id = if let Some(artist) = artist_name(name) {
                match retained_general_artist(
                    tx,
                    image_id,
                    source.as_str(),
                    &previous,
                    name,
                    artist,
                )? {
                    Some(id) => id,
                    None => resolve_artist(tx, artist, None)?,
                }
            } else {
                tags::resolve_source_named(
                    tx,
                    TagNamespace::General,
                    name,
                    crate::library::source_names::EAGLE,
                )?
            };
            Ok(SourceTag {
                tag: TagRef::Id { id },
                score: None,
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    tags::replace_source_tags_in(tx, translations, &source, image_id, &source_tags)?;
    adult_mark::replace_rating_from_tags(tx, &source, image_id, &item.metadata.tags)?;
    // 文件夹归属只跟随 Eagle 自上次迁入以来的改动。
    let ids: Vec<_> = previous["folders"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mapped = mapped_folders(tx, &item.source_id, &ids)?;
    let before: HashSet<_> = mapped.iter().flatten().collect();
    let after: HashSet<_> = item.folders.iter().collect();
    // 画师在本库决定过的归属（放入或移出）由画师说了算，Eagle 之后怎么改都不动。
    for folder in after.difference(&before) {
        tx.prepare_cached(
            "INSERT OR IGNORE INTO folder_member (folder_id, image_id, added_at)
             SELECT ?1, ?2, ?3 WHERE NOT EXISTS
             (SELECT 1 FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2)",
        )?
        .execute(params![folder, image_id, now])?;
    }
    for folder in before.difference(&after) {
        tx.prepare_cached(
            "DELETE FROM folder_member WHERE folder_id = ?1 AND image_id = ?2 AND NOT EXISTS
             (SELECT 1 FROM folder_decision WHERE folder_id = ?1 AND image_id = ?2)",
        )?
        .execute(params![folder, image_id])?;
    }
    // 每个条目一行来源记录：重导只刷新这一条的备注与链接。
    execute_cached(tx,
        "INSERT INTO image_source (image_id, source, location, recorded_at, note, url)
         VALUES (?1, 'eagle', ?2, ?3, ?4, ?5)
         ON CONFLICT (image_id, source, location) DO UPDATE SET note = excluded.note, url = excluded.url",
        params![image_id, location, now, item.metadata.annotation, item.metadata.url],
    )?;
    // 同一条目的旧内容让位给这一份。
    execute_cached(
        tx,
        "UPDATE source_binding SET state = 'superseded'
         WHERE source_id = ?1 AND external_id = ?2 AND sha256 <> ?3",
        params![item.source_id, item.metadata.id, sha],
    )?;
    execute_cached(tx,
        "INSERT INTO source_binding (source_id, external_id, sha256, image_id, raw_item_json, state, collected_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (source_id, external_id, sha256) DO UPDATE SET
           raw_item_json = excluded.raw_item_json, state = excluded.state, collected_at = excluded.collected_at",
        params![item.source_id, item.metadata.id, sha, image_id, item.raw, item.state(), item.collected_at(now)],
    )?;
    // 同一次首次迁入的重复条目共同决定新图的初始状态，不依赖条目顺序。
    // #78 T14：此前任务已放进回收站的副本不能自动恢复；人工删除会清除 initial 标记。
    if first_seen && created_in_this_task && !item.metadata.is_deleted {
        execute_cached(
            tx,
            "UPDATE image SET deleted_at = NULL, eagle_initial_trash = 0
             WHERE id = ?1 AND eagle_initial_trash = 1",
            [image_id],
        )?;
    }
    execute_cached(
        tx,
        "DELETE FROM region_note WHERE source_id = ?1 AND external_id = ?2 AND sha256 = ?3",
        params![item.source_id, item.metadata.id, sha],
    )?;
    if !item.metadata.comments.is_empty() {
        let mut insert = tx.prepare_cached(
            "INSERT INTO region_note (source_id, external_id, sha256, ord, basis, raw_json)
             VALUES (?1, ?2, ?3, ?4, 'eagle-raw-unverified', ?5)",
        )?;
        for (ord, note) in item.metadata.comments.iter().enumerate() {
            insert.execute(params![
                item.source_id,
                item.metadata.id,
                sha,
                ord as i64,
                note.to_string()
            ])?;
        }
    }
    tags::bump_revision(tx)
}

pub(in crate::library) fn snapshots(inner: &Inner) -> Result<Vec<EagleSourceSnapshot>, Error> {
    let conn = inner.readers.get();
    let mut stmt = conn.prepare_cached(
        "SELECT id, location, raw_library_json FROM import_source ORDER BY registered_at, id",
    )?;
    let mut sources = stmt
        .query_map([], |r| {
            Ok(EagleSourceSnapshot {
                id: r.get(0)?,
                location: PathBuf::from(r.get::<_, String>(1)?),
                raw_library_json: r.get(2)?,
                bindings: Vec::new(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for source in &mut sources {
        let mut stmt = conn.prepare_cached(
            "SELECT b.external_id, b.sha256, b.image_id, b.raw_item_json, b.state, b.collected_at,
                    n.basis, n.raw_json
             FROM source_binding b LEFT JOIN region_note n USING (source_id, external_id, sha256)
             WHERE b.source_id = ?1 ORDER BY b.external_id, b.sha256, n.ord",
        )?;
        let mut rows = stmt.query([&source.id])?;
        while let Some(r) = rows.next()? {
            let external_id: String = r.get(0)?;
            let sha256: String = r.get(1)?;
            if source
                .bindings
                .last()
                .is_none_or(|b| b.external_id != external_id || b.sha256 != sha256)
            {
                source.bindings.push(EagleBinding {
                    external_id,
                    sha256,
                    image_id: r.get(2)?,
                    raw_item_json: r.get(3)?,
                    state: r.get(4)?,
                    collected_at: r.get(5)?,
                    region_notes: Vec::new(),
                });
            }
            if let Some(basis) = r.get(6)? {
                let binding = source.bindings.last_mut().expect("binding precedes notes");
                binding.region_notes.push(EagleRegionNote {
                    basis,
                    raw_json: r.get(7)?,
                });
            }
        }
    }
    Ok(sources)
}
