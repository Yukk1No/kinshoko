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

use rusqlite::{OptionalExtension, Transaction, params};

use super::super::Error;
use super::super::source_names::{self, UND};
use super::super::tags::{self, TagNamespace, TagTranslation, TagTranslations};
use super::PIXIV;

/// 迁移钩子。
pub(in crate::library) fn upgrade_existing(tx: &Transaction) -> rusqlite_migration::HookResult {
    upgrade(tx).map_err(|e| rusqlite_migration::HookError::Hook(e.to_string()))
}

pub(in crate::library) fn upgrade(tx: &Transaction) -> Result<(), Error> {
    let mut changed = drop_popularity_marks(tx)?;
    changed |= rejudge_languages(tx)?;
    changed |= align_with_table(tx, &tags::index(TagTranslations::bundled()))?;
    if changed {
        tags::bump_revision(tx)?;
    }
    Ok(())
}

/// pixiv 来源名称：标签、原文与语言。只看一般标签。
fn pixiv_names(tx: &Transaction) -> Result<Vec<(String, String, String)>, Error> {
    let mut stmt = tx.prepare(
        "SELECT s.tag_id, s.name, s.lang FROM tag_source_name s JOIN tag t ON t.id = s.tag_id
         WHERE s.source = ?1 AND t.namespace = 'general' ORDER BY s.tag_id, s.rowid",
    )?;
    let rows = stmt.query_map([PIXIV], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn drop_popularity_marks(tx: &Transaction) -> Result<bool, Error> {
    // 旧版复用已有标签时未必写入 pixiv 来源名称，从事实反查所有叫法。
    let mut stmt = tx.prepare(
        "WITH used AS (
             SELECT DISTINCT f.tag_id FROM tag_fact f JOIN tag t ON t.id = f.tag_id
             WHERE f.source LIKE 'pixiv:%' AND t.namespace = 'general'
         )
         SELECT tag_id, name FROM used JOIN tag_source_name USING (tag_id)
         UNION SELECT tag_id, name FROM used JOIN tag_name USING (tag_id)
         UNION SELECT tag_id, name FROM used JOIN tag_alias USING (tag_id)",
    )?;
    let mut marks = std::collections::HashSet::new();
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if super::is_popularity_mark(&row.get::<_, String>(1)?) {
            marks.insert(row.get::<_, String>(0)?);
        }
    }
    for tag_id in &marks {
        tx.execute(
            "DELETE FROM tag_fact WHERE tag_id = ?1 AND source LIKE 'pixiv:%'",
            [tag_id],
        )?;
    }
    Ok(!marks.is_empty())
}

fn rejudge_languages(tx: &Transaction) -> Result<bool, Error> {
    let mut changed = false;
    for (tag_id, name, lang) in pixiv_names(tx)? {
        if !lang.starts_with("zh") {
            continue;
        }
        // 当时按界面语言记下的就是 `lang`，拿它当界面语言重判，结果只会因字形而变。
        let judged = source_names::detect_lang(&name, &lang);
        if judged != lang {
            changed |= tx.execute(
                "UPDATE tag_source_name SET lang = ?3 WHERE tag_id = ?1 AND name = ?2",
                params![tag_id, name, judged],
            )? > 0;
        }
    }
    Ok(changed)
}

fn align_with_table(
    tx: &Transaction,
    translations: &tags::TranslationIndex,
) -> Result<bool, Error> {
    if translations.is_empty() {
        return Ok(false);
    }
    let mut changed = false;
    for (tag_id, name, _) in pixiv_names(tx)? {
        let Some(translation) = translations.named(TagNamespace::General, &name) else {
            continue;
        };
        // 同一个标签的另一个原文已经让它对齐或并走了。
        let still_unaligned: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM tag WHERE id = ?1)
                 AND NOT EXISTS (SELECT 1 FROM tag_external WHERE tag_id = ?1)",
            [&tag_id],
            |r| r.get(0),
        )?;
        if still_unaligned {
            changed |= align(tx, &tag_id, translation)?;
        }
    }
    Ok(changed)
}

fn align(tx: &Transaction, tag_id: &str, translation: &TagTranslation) -> Result<bool, Error> {
    let owner: Option<(String, String)> = tx
        .query_row(
            "SELECT t.id, t.namespace FROM tag_external e JOIN tag t ON t.id = e.tag_id
             WHERE e.name = ?1",
            [&translation.external],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    match owner {
        // 外部对应属于作者等别的命名空间：不并，留给画师。
        Some((_, namespace)) if namespace != TagNamespace::General.as_str() => Ok(false),
        Some((other, _)) => {
            demote(tx, tag_id, translation)?;
            tags::merge(tx, tag_id, &other)?;
            Ok(true)
        }
        None => {
            tx.execute(
                "INSERT INTO tag_external (name, tag_id) VALUES (?1, ?2)",
                params![translation.external, tag_id],
            )?;
            demote(tx, tag_id, translation)?;
            let named: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM tag_name WHERE tag_id = ?1)",
                [tag_id],
                |r| r.get(0),
            )?;
            if !named {
                tags::initialise_names(tx, TagNamespace::General, tag_id, translation)?;
            }
            Ok(true)
        }
    }
}

/// 只把标签的 pixiv 来源名称降为别名：是这条翻译的外部名称时不分语言，是它某语言的名称或别名时为那种语言，
/// 其余保持原来的语言（未注明语言的不分语言）。
fn demote(tx: &Transaction, tag_id: &str, translation: &TagTranslation) -> Result<(), Error> {
    for name in source_names::load(tx, tag_id)? {
        if tx.execute(
            "DELETE FROM tag_source_name WHERE tag_id = ?1 AND name = ?2 AND source = ?3",
            params![tag_id, name.name, PIXIV],
        )? == 0
        {
            continue;
        }
        let lang = super::work_tags::table_lang(translation, &name.name)
            .unwrap_or_else(|| (name.lang != UND).then_some(name.lang));
        tx.execute(
            "INSERT OR IGNORE INTO tag_alias (tag_id, name, lang) VALUES (?1, ?2, ?3)",
            params![tag_id, name.name, lang],
        )?;
    }
    Ok(())
}
