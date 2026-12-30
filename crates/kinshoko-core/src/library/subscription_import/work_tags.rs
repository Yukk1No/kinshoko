//! pixiv 作品标签进库：原文与简体中文译名落到哪个标签、记成什么叫法。
//!
//! 一个标签按下面的顺序找，找到就停：
//! 1. 名称、来源名称或别名就是原文的标签（以前收进来过的都在这里找到）。
//! 2. 原文唯一对应一般标签的内置叫法时，沿用外部对应。
//! 3. 其他原文独立保存。来源译名只用于显示，不证明两个原文等价。
//!
//! 有译名时原文不当简体中文：判断出 `zh-CN` 的改为未注明语言，免得压住译名。
//! 叫法已属于本命名空间另一个标签时不写，免得画师输入它时对不上唯一的标签。

use rusqlite::{OptionalExtension, Transaction, params};
use std::collections::HashMap;

use super::super::Error;
use super::super::source_names::{self, UND};
use super::super::tags::{self, TagNamespace, TagRef, TagTranslation, TranslationIndex};
use super::{PIXIV, WorkTag};

/// pixiv 的 `translated_name` 带来的简体中文来源名称。与原文（[`PIXIV`]）分开记，换库时能还原出哪个是原文。
pub(in crate::library) const PIXIV_TRANSLATION: &str = "pixiv-translation";

const GENERAL: TagNamespace = TagNamespace::General;

// Keep primary names ahead of aliases, including when multiple languages agree.
const LOOKUP: &str = "WITH wanted AS (SELECT key, value AS name FROM json_each(?1)),
    spellings AS (
        SELECT key,name,tag_id,0 AS priority FROM wanted JOIN tag_name USING(name)
        UNION ALL SELECT key,name,tag_id,0 FROM wanted JOIN tag_source_name USING(name)
        UNION ALL SELECT key,name,tag_id,1 FROM wanted JOIN tag_alias USING(name)),
    ranked AS (
        SELECT s.*, min(priority) OVER (PARTITION BY name) AS best
        FROM spellings s JOIN tag t ON t.id=s.tag_id WHERE t.namespace='general')
    SELECT r.key, CASE WHEN min(r.tag_id)=max(r.tag_id) THEN r.tag_id END,
        EXISTS(SELECT 1 FROM tag_external WHERE tag_id=r.tag_id),
        s.name IS NULL, coalesce(s.source=?2 AND s.lang='zh-CN',0),
        EXISTS(SELECT 1 FROM tag_alias WHERE tag_id=r.tag_id AND name=r.name),
        (SELECT name FROM tag_source_name WHERE tag_id=r.tag_id AND source=?3
         ORDER BY rowid LIMIT 1)
    FROM ranked r LEFT JOIN tag_source_name s ON s.tag_id=r.tag_id AND s.name=r.name
    WHERE priority=best GROUP BY r.name";

// JSON index, unique owner (None for ambiguity), external, missing source,
// Pixiv Chinese original, existing alias, first translation.
type Hit = (u16, Option<String>, bool, bool, bool, bool, Option<String>);

#[derive(Default)]
struct Batch<'a>(HashMap<&'a str, Option<Hit>>);

impl<'a> Batch<'a> {
    fn load(&mut self, tx: &Transaction, texts: &[&'a str]) -> Result<(), Error> {
        let mut stmt = tx.prepare_cached(LOOKUP)?;
        for chunk in texts.chunks(tags::TAG_BATCH) {
            self.0.extend(chunk.iter().map(|s| (*s, None)));
            let json = serde_json::to_string(chunk).map_err(std::io::Error::other)?;
            for row in stmt.query_map([&json, PIXIV, PIXIV_TRANSLATION], |r| Hit::try_from(r))? {
                let hit = row?;
                self.0.insert(chunk[usize::from(hit.0)], Some(hit));
            }
        }
        Ok(())
    }

    // A spelling is consumed before writing it. Repeated or released spellings
    // must see earlier writes in this transaction.
    fn take(&mut self, tx: &Transaction, text: &'a str) -> Result<Option<Hit>, Error> {
        if let Some(hit) = self.0.remove(text) {
            return Ok(hit);
        }
        self.load(tx, &[text])?;
        Ok(self.0.remove(text).flatten())
    }
}

pub(super) fn resolve<'a>(
    tx: &'a Transaction,
    translations: &'a TranslationIndex,
    input: impl Iterator<Item = &'a WorkTag>,
) -> Result<impl Iterator<Item = Result<String, Error>> + 'a, Error> {
    let pairs: Vec<_> = input
        .map(|tag| {
            let name = tag.name.trim();
            let translated = tag
                .translated_name
                .as_deref()
                .map(str::trim)
                .filter(|&t| t != name && source_names::is_simplified_chinese(t));
            (name, translated)
        })
        .filter(|(name, _)| !name.is_empty())
        .collect();
    let texts: Vec<_> = pairs
        .iter()
        .flat_map(|&(n, t)| std::iter::once(n).chain(t))
        .collect();
    let mut batch = Batch::default();
    batch.load(tx, &texts)?;
    Ok(pairs.into_iter().map(move |(name, translated)| {
        let lang = || original_lang(name, translated.is_some());
        let id = if let Some((_, id, external, missing, rejudge, aliased, previous)) =
            batch.take(tx, name)?
        {
            let id = id.ok_or_else(|| Error::AmbiguousTag(name.into()))?;
            if external {
                if missing && !aliased {
                    alias(tx, &id, name, None)?;
                }
                if let Some(t) = translated
                    && batch.take(tx, t)?.is_none()
                {
                    alias(tx, &id, t, Some("zh-CN"))?;
                }
                return Ok(id);
            }
            if missing {
                source_names::insert(tx, &id, name, UND, PIXIV)?;
            } else if translated.is_some() && rejudge {
                set_language(tx, &id, name, &lang())?;
            }
            if let Some(old) = previous
                && Some(old.as_str()) != translated
            {
                batch.0.remove(old.as_str());
            }
            id
        } else if let Some(entry) = translations.named(GENERAL, name)
            && translations.owner(name).is_some_and(|o| o.0 == GENERAL)
            && let Some(id) = aligned(tx, translations, entry, &mut batch)?
        {
            for text in std::iter::once(name).chain(translated) {
                if batch.take(tx, text)?.is_none() {
                    let language = table_lang(entry, text).unwrap_or_else(|| {
                        let l = if text == name { lang() } else { "zh-CN".into() };
                        (l != UND).then_some(l)
                    });
                    alias(tx, &id, text, language.as_deref())?;
                }
            }
            return Ok(id);
        } else {
            let id = tags::new_tag(tx, GENERAL)?;
            source_names::insert(tx, &id, name, &lang(), PIXIV)?;
            id
        };
        if let Some(t) = translated
            && batch.take(tx, t)?.is_none()
        {
            tx.prepare_cached(
                "INSERT INTO tag_source_name(rowid,tag_id,name,lang,source)
                 VALUES ((SELECT rowid FROM tag_source_name WHERE tag_id=?1 AND source=?3
                          ORDER BY rowid LIMIT 1),?1,?2,'zh-CN',?3)
                 ON CONFLICT(rowid) DO UPDATE SET name=excluded.name",
            )?
            .execute(params![id, t, PIXIV_TRANSLATION])?;
        }
        Ok(id)
    }))
}

pub(super) fn external_owner(
    tx: &Transaction,
    entry: &TagTranslation,
) -> Result<Option<(String, bool)>, Error> {
    let mut stmt = tx.prepare_cached(
        "SELECT t.id, t.namespace='general' FROM tag_external e
         JOIN tag t ON t.id=e.tag_id WHERE e.name=?1",
    )?;
    Ok(stmt
        .query_row([&entry.external], |r| r.try_into())
        .optional()?)
}

pub(super) fn set_language(
    tx: &Transaction,
    id: &str,
    name: &str,
    lang: &str,
) -> rusqlite::Result<usize> {
    tx.prepare_cached("UPDATE tag_source_name SET lang=?3 WHERE tag_id=?1 AND name=?2")?
        .execute(params![id, name, lang])
}

pub(super) fn alias(
    tx: &Transaction,
    id: &str,
    name: &str,
    lang: Option<&str>,
) -> rusqlite::Result<usize> {
    tx.prepare_cached("INSERT OR IGNORE INTO tag_alias (tag_id, name, lang) VALUES (?1, ?2, ?3)")?
        .execute(params![id, name, lang])
}

/// 原文的语言：按文字判断；有译名时不当简体中文。
fn original_lang(name: &str, translated: bool) -> String {
    let lang = source_names::detect_lang(name, crate::interface_lang::current());
    if translated && lang == "zh-CN" {
        UND.into()
    } else {
        lang
    }
}

/// 翻译表外部名称的标签；还没有时新建并按表初始化名称。外部名称已属于别的命名空间（如作者）时不对齐。
fn aligned(
    tx: &Transaction,
    translations: &TranslationIndex,
    translation: &TagTranslation,
    batch: &mut Batch<'_>,
) -> Result<Option<String>, Error> {
    if let Some((id, general)) = external_owner(tx, translation)? {
        return Ok(general.then_some(id));
    }
    // Initialisation can claim other names and attach to an existing tag.
    batch.0.clear();
    tags::resolve(
        tx,
        translations,
        &TagRef::External {
            namespace: GENERAL,
            name: translation.external.clone(),
        },
        true,
    )
}

/// 叫法在翻译表这一条里作别名的语言：外部名称本身不分语言（`Some(None)`）；是某语言的名称或别名
/// 时为那种语言。不在这一条里时为空，由调用方定。
pub(super) fn table_lang(translation: &TagTranslation, text: &str) -> Option<Option<String>> {
    if text == translation.external {
        return Some(None);
    }
    if let Some((lang, _)) = translation.names.iter().find(|(_, n)| *n == text) {
        return Some(Some(lang.clone()));
    }
    translation
        .aliases
        .iter()
        .find(|a| a.name == text)
        .map(|a| a.lang.clone())
}

#[cfg(test)]
mod tests;
