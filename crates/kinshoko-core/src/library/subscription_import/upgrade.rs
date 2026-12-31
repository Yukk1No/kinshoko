//! 已经进库的 pixiv 标签按新规则修正（不联网，只看库里已有的叫法）：
//!
//! 1. 热度标记（[`super::is_popularity_mark`]）从 pixiv 来源层去掉。
//! 2. 只有汉字的 pixiv 原文以前一律判成中文：按 [`source_names::detect_lang`] 的新规则重判，日文新字体
//!    改为日文，繁体字形改为未注明语言（原来是繁体中文的保留）。
//! 3. 原文与随软件分发的翻译表某个外部名称的外部名称、名称或别名写法完全相同、还没有外部对应的标签，
//!    写上那个外部对应；外部对应已属于本命名空间另一个标签时并入它（ADR-0012）。原文都降为别名，
//!    显示跟随默认名称。
//!
//! 人工标签决定随并入一起转移，不丢；作者不动。

use rusqlite::{Transaction, params};

use super::super::Error;
use super::super::source_names::{self, UND};
use super::super::tags::{self, TagNamespace};
use super::{PIXIV, work_tags};

/// 迁移钩子。
pub(in crate::library) fn upgrade_existing(tx: &Transaction) -> rusqlite_migration::HookResult {
    upgrade(tx).map_err(|e| rusqlite_migration::HookError::Hook(e.to_string()))
}

type Original = (String, String, String, bool, bool);

pub(in crate::library) fn upgrade(tx: &Transaction) -> Result<(), Error> {
    let mut changed = drop_popularity_marks(tx)?;
    let translations = tags::TranslationIndex::bundled();
    let mut stmt = tx.prepare(
        "SELECT s.tag_id, s.name, s.lang,
                EXISTS(SELECT 1 FROM tag_external WHERE tag_id=t.id),
                EXISTS(SELECT 1 FROM tag_name WHERE tag_id=t.id)
         FROM tag_source_name s JOIN tag t ON t.id=s.tag_id
         WHERE s.source=?1 AND t.namespace='general' ORDER BY s.tag_id,s.rowid",
    )?;
    let mut rows = stmt
        .query_map([PIXIV], |r| Original::try_from(r))?
        .collect::<Result<Vec<_>, _>>()?;
    for (id, name, lang, ..) in &mut rows {
        if lang.starts_with("zh") && legacy_han_only(name) {
            let judged = source_names::detect_lang(name, lang);
            if judged != *lang {
                work_tags::set_language(tx, id, name, &judged)?;
                *lang = judged;
                changed = true;
            }
        }
    }
    // Merges only target tags that already have an external. Each unaligned
    // group therefore keeps its original spellings until its turn.
    for group in rows.chunk_by(|a, b| a.0 == b.0) {
        let (id, _, _, external, named) = &group[0];
        if *external {
            continue;
        }
        for (_, text, ..) in group {
            let Some(entry) = translations.named(TagNamespace::General, text) else {
                continue;
            };
            let owner = work_tags::external_owner(tx, entry)?;
            if owner.as_ref().is_some_and(|(_, general)| !general) {
                continue;
            }
            tx.execute(
                "DELETE FROM tag_source_name WHERE tag_id=?1 AND source=?2",
                params![id, PIXIV],
            )?;
            for (_, name, lang, ..) in group {
                let language = work_tags::table_lang(entry, name)
                    .unwrap_or_else(|| (lang != UND).then_some(lang.clone()));
                work_tags::alias(tx, id, name, language.as_deref())?;
            }
            if let Some((other, _)) = owner {
                tags::merge(tx, id, &other)?;
            } else {
                tx.execute(
                    "INSERT INTO tag_external (name, tag_id) VALUES (?1, ?2)",
                    params![entry.external, id],
                )?;
                if !*named {
                    tags::initialise_names(tx, TagNamespace::General, id, entry)?;
                }
            }
            changed = true;
            break;
        }
    }
    if changed {
        tags::bump_revision(tx)?;
    }
    Ok(())
}

// Freeze the v24 detector's Han ranges. A mixed-script name could not have
// acquired a Chinese language from that rule, so keep its assigned language.
fn legacy_han_only(name: &str) -> bool {
    let mut letters = name.chars().filter(|c| c.is_alphabetic()).peekable();
    letters.peek().is_some()
        && letters.all(|c| {
            matches!(c, '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}'
                | '\u{20000}'..='\u{3134F}' | '\u{3005}' | '\u{3007}')
        })
}

fn drop_popularity_marks(tx: &Transaction) -> Result<bool, Error> {
    // v24 could reuse any of these spellings. Facts store the work and tag
    // ID without the matched spelling, even when a Pixiv source name exists.
    let mut stmt = tx.prepare(
        "WITH used AS (
             SELECT DISTINCT f.tag_id FROM tag_fact f JOIN tag t ON t.id = f.tag_id
             WHERE f.source LIKE 'pixiv:%' AND t.namespace = 'general'
         )
         SELECT tag_id, name FROM used JOIN tag_source_name USING (tag_id)
         UNION ALL SELECT tag_id, name FROM used JOIN tag_name USING (tag_id)
         UNION ALL SELECT tag_id, name FROM used JOIN tag_alias USING (tag_id)",
    )?;
    #[derive(Default)]
    struct Spellings {
        mark: bool,
        ordinary: bool,
    }
    let mut tags = std::collections::HashMap::<String, Spellings>::new();
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        let spellings = tags.entry(row.get(0)?).or_default();
        if super::is_popularity_mark(&row.get::<_, String>(1)?) {
            spellings.mark = true;
        } else {
            spellings.ordinary = true;
        }
    }
    let mut delete =
        tx.prepare("DELETE FROM tag_fact WHERE tag_id = ?1 AND source LIKE 'pixiv:%'")?;
    let mut changed = false;
    let mut ambiguous = 0;
    for (id, spellings) in tags {
        if !spellings.mark {
            continue;
        }
        if spellings.ordinary {
            ambiguous += 1;
        } else {
            changed |= delete.execute([id])? > 0;
        }
    }
    if ambiguous > 0 {
        crate::diagnostics::warn("pixiv.upgrade.preserved_mixed_tags", ambiguous);
    }
    Ok(changed)
}
