//! Author tags from Eagle and their upgrade from the general namespace.

use super::*;
use serde_json::Value;

// 不上界面：Eagle 来源标签的前缀。
pub(in crate::library) fn artist_name(raw: &str) -> Option<&str> {
    let (prefix, name) = raw.trim().split_once([':', '：'])?;
    let name = name.trim();
    (!name.is_empty()
        && (prefix.eq_ignore_ascii_case("artist") || matches!(prefix, "作者" | "画师" | "绘师")))
    .then_some(name)
}

pub(in crate::library) fn resolve_artist(
    tx: &Transaction,
    name: &str,
    previous_lang: Option<String>,
) -> Result<String, Error> {
    let id = match tags::find_named(tx, TagNamespace::Artist, name)? {
        Some(id) => id,
        None => tags::new_tag(tx, TagNamespace::Artist)?,
    };
    let lang = previous_lang
        .unwrap_or_else(|| source_names::detect_lang(name, crate::interface_lang::current()));
    source_names::insert(tx, &id, name, &lang, source_names::EAGLE)?;
    Ok(id)
}

pub(super) fn raw_tags(item: &Value) -> impl Iterator<Item = &str> {
    item["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|value| value.as_str().map(str::trim))
}

/// A refresh of the same Eagle tag keeps a general fact deliberately left by the upgrade.
pub(in crate::library) fn retained_general_artist(
    tx: &Transaction,
    image_id: &str,
    source: &str,
    item_before: &Value,
    raw: &str,
    name: &str,
) -> Result<Option<String>, Error> {
    let raw = raw.trim();
    if !raw_tags(item_before).any(|previous| previous == raw) {
        return Ok(None);
    }
    Ok(tx
        .prepare_cached(
            "SELECT f.tag_id FROM tag_fact f JOIN tag t ON t.id = f.tag_id
             WHERE f.image_id = ?1 AND f.source = ?2 AND t.namespace = 'general'
               AND ?3 IN (SELECT name FROM tag_source_name WHERE tag_id = f.tag_id AND source = 'eagle'
                          UNION SELECT name FROM tag_alias WHERE tag_id = f.tag_id
                          UNION SELECT name FROM tag_name WHERE tag_id = f.tag_id)
               AND NOT EXISTS (
                   SELECT 1 FROM tag_fact a JOIN tag artist ON artist.id = a.tag_id
                   JOIN tag_source_name n ON n.tag_id = a.tag_id
                   WHERE a.image_id = f.image_id AND a.source = f.source
                     AND artist.namespace = 'artist' AND n.name = ?4)
             ORDER BY f.tag_id LIMIT 1",
        )?
        .query_row(params![image_id, source, raw, name], |r| r.get(0))
        .optional()?)
}

pub(in crate::library) fn upgrade_artist_tags(tx: &Transaction) -> rusqlite_migration::HookResult {
    upgrade(tx).map_err(|e| rusqlite_migration::HookError::Hook(e.to_string()))
}

fn upgrade(tx: &Transaction) -> Result<(), Error> {
    let mut changed = false;
    let legacy_tags = {
        // A name stored directly on the tag takes it outside the unchanged Eagle source layer.
        let mut stmt = tx.prepare(
            "SELECT DISTINCT f.tag_id FROM tag_fact f JOIN tag t ON t.id = f.tag_id
             WHERE f.source LIKE 'eagle:%' AND t.namespace = 'general'
               AND NOT EXISTS (SELECT 1 FROM tag_name n WHERE n.tag_id = t.id)
             ORDER BY f.tag_id",
        )?;
        stmt.query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?
    };
    let mut bindings = tx.prepare(
        "SELECT f.image_id, f.source, b.raw_item_json FROM tag_fact f
         JOIN source_binding b ON b.image_id = f.image_id
             AND f.source = 'eagle:' || b.source_id || ':' || b.external_id
         WHERE f.tag_id = ?1 ORDER BY f.image_id, f.source",
    )?;
    for batch in legacy_tags.chunks(tags::TAG_BATCH) {
        for (id, names) in tag_names(tx, batch)? {
            if !names.iter().any(|name| artist_name(name).is_some()) {
                continue;
            }
            let rows: Vec<(String, String, String)> = bindings
                .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<Result<_, _>>()?;
            let mut targets = BTreeSet::new();
            let mut replaced_names = BTreeSet::new();
            for (image, source, raw) in rows {
                let item = crate::library::eagle::parse(&raw).unwrap_or_default();
                let matching = raw_tags(&item).filter(|raw| names.iter().any(|name| name == raw));
                let mut replaced = false;
                let mut keep_general = false;
                for raw in matching {
                    let Some(name) = artist_name(raw) else {
                        keep_general = true;
                        continue;
                    };
                    let previous_lang = tx
                        .prepare_cached(
                            "SELECT lang FROM tag_source_name
                             WHERE tag_id = ?1 AND name = ?2 AND source = 'eagle'",
                        )?
                        .query_row(params![id, raw], |r| r.get(0))
                        .optional()?;
                    let target = match resolve_artist(tx, name, previous_lang) {
                        Ok(target) => target,
                        // Keep the original fact when the artist name already refers to multiple tags.
                        Err(Error::AmbiguousTag(_)) => {
                            keep_general = true;
                            continue;
                        }
                        Err(error) => return Err(error),
                    };
                    execute_cached(
                        tx,
                        "INSERT OR IGNORE INTO tag_fact (image_id, tag_id, source, score)
                         SELECT image_id, ?4, source, score FROM tag_fact
                         WHERE tag_id = ?1 AND image_id = ?2 AND source = ?3",
                        params![id, image, source, target],
                    )?;
                    // A correction to the source must not undo an artist's rejection on this image.
                    execute_cached(
                        tx,
                        "INSERT OR IGNORE INTO tag_decision (image_id, tag_id, decision, decided_at)
                         SELECT image_id, ?3, decision, decided_at FROM tag_decision
                         WHERE tag_id = ?1 AND image_id = ?2 AND decision = 'reject'",
                        params![id, image, target],
                    )?;
                    targets.insert(target);
                    replaced_names.insert(raw.to_owned());
                    replaced = true;
                    changed = true;
                }
                if replaced && !keep_general {
                    execute_cached(
                        tx,
                        "DELETE FROM tag_fact WHERE tag_id = ?1 AND image_id = ?2 AND source = ?3",
                        params![id, image, source],
                    )?;
                }
            }
            if targets.len() != 1 {
                continue;
            }
            let in_use: bool = tx.prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM tag_external WHERE tag_id = ?1)
                     OR EXISTS (SELECT 1 FROM tag_fact WHERE tag_id = ?1)
                     OR EXISTS (SELECT 1 FROM tag_source_name WHERE tag_id = ?1 AND source <> 'eagle')",
            )?.query_row([id], |r| r.get(0))?;
            if !in_use {
                // Carry over curation and the catalog mapping when the entire old tag moves.
                for name in replaced_names {
                    execute_cached(
                        tx,
                        "DELETE FROM tag_source_name WHERE tag_id = ?1 AND name = ?2 AND source = 'eagle'",
                        params![id, name],
                    )?;
                }
                tags::merge(tx, id, targets.first().expect("one target"))?;
            }
        }
    }
    if changed {
        tags::bump_revision(tx)?;
    }
    Ok(())
}
