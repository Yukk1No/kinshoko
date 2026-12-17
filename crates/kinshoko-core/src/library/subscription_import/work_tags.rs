//! pixiv 作品标签进库：原文与简体中文译名落到哪个标签、记成什么叫法。
//!
//! 一个标签按下面的顺序找，找到就停：
//! 1. 名称、来源名称或别名就是原文的标签（以前收进来过的都在这里找到）。
//! 2. 原文、再译名，与内置翻译表某个外部名称的外部名称、名称或别名写法完全相同：那个外部名称的标签。
//!    原文与译名成为它的别名，显示跟随默认名称（ADR-0012）。不规范化、不去括号；对上多个外部名称时不对齐。
//! 3. 名称、来源名称或别名就是译名的标签。
//! 4. 新建：原文按文字判断语言后成为来源名称，译名成为简体中文来源名称（[`PIXIV_TRANSLATION`]）。
//!
//! 有译名时原文不当简体中文：判断出 `zh-CN` 的改为未注明语言，免得压住译名。
//! 叫法已属于本命名空间另一个标签时不写，免得画师输入它时对不上唯一的标签。

use rusqlite::{OptionalExtension, Transaction, params};

use super::super::Error;
use super::super::source_names::{self, UND};
use super::super::tags::{self, TagNamespace, TagRef, TagTranslation, TranslationIndex};
use super::{PIXIV, WorkTag};

/// pixiv 的 `translated_name` 带来的简体中文来源名称。与原文（[`PIXIV`]）分开记，换库时能还原出哪个是原文。
pub(in crate::library) const PIXIV_TRANSLATION: &str = "pixiv-translation";

const GENERAL: TagNamespace = TagNamespace::General;

/// 作品标签进库，返回它落到的标签。原文空白时为 [`Error::InvalidTagName`]。
pub(super) fn resolve(
    tx: &Transaction,
    translations: &TranslationIndex,
    tag: &WorkTag,
) -> Result<String, Error> {
    let name = tags::clean(&tag.name)?;
    let translated = tag
        .translated_name
        .as_deref()
        .and_then(|t| tags::clean(t).ok())
        .filter(|t| *t != name && source_names::is_simplified_chinese(t));
    let translated = translated.as_deref();
    if let Some(id) = tags::find_named(tx, GENERAL, &name)? {
        // 原文恰是已有标签的名称：记为不分语言的别名，名称以后改了也还找得到这个标签。
        tx.execute(
            "INSERT INTO tag_alias (tag_id, name, lang)
             SELECT ?1, ?2, NULL WHERE NOT EXISTS (
                 SELECT 1 FROM tag_source_name WHERE tag_id = ?1 AND name = ?2
                 UNION SELECT 1 FROM tag_alias WHERE tag_id = ?1 AND name = ?2)",
            params![id, name],
        )?;
        if let Some(translated) = translated {
            add_translation(tx, &id, &name, translated)?;
        }
        return Ok(id);
    }
    for text in std::iter::once(name.as_str()).chain(translated) {
        if let Some(translation) = translations.named(GENERAL, text)
            && let Some(id) = aligned(tx, translations, translation)?
        {
            let lang = table_lang(translation, &name).unwrap_or_else(|| {
                let lang = original_lang(&name, translated.is_some());
                (lang != UND).then_some(lang)
            });
            add_alias(tx, &id, &name, lang.as_deref())?;
            if let Some(translated) = translated {
                let lang = table_lang(translation, translated).unwrap_or(Some("zh-CN".into()));
                add_alias(tx, &id, translated, lang.as_deref())?;
            }
            return Ok(id);
        }
    }
    if let Some(translated) = translated
        && let Ok(Some(id)) = tags::find_named(tx, GENERAL, translated)
    {
        add_original(tx, &id, &name)?;
        return Ok(id);
    }
    let id = tags::new_tag(tx, GENERAL)?;
    source_names::insert(
        tx,
        &id,
        &name,
        &original_lang(&name, translated.is_some()),
        PIXIV,
    )?;
    if let Some(translated) = translated {
        add_translation(tx, &id, &name, translated)?;
    }
    Ok(id)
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
) -> Result<Option<String>, Error> {
    let owner: Option<String> = tx
        .query_row(
            "SELECT t.namespace FROM tag_external e JOIN tag t ON t.id = e.tag_id WHERE e.name = ?1",
            [&translation.external],
            |r| r.get(0),
        )
        .optional()?;
    if owner.is_some_and(|ns| ns != GENERAL.as_str()) {
        return Ok(None);
    }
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

/// 标签已有这个叫法（名称、来源名称或别名）。
fn tag_has_text(tx: &Transaction, tag_id: &str, text: &str) -> Result<bool, Error> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM tag_name WHERE tag_id = ?1 AND name = ?2)
             OR EXISTS (SELECT 1 FROM tag_source_name WHERE tag_id = ?1 AND name = ?2)
             OR EXISTS (SELECT 1 FROM tag_alias WHERE tag_id = ?1 AND name = ?2)",
        params![tag_id, text],
        |r| r.get(0),
    )?)
}

/// 叫法可以记到这个标签上：标签还没有它，本命名空间别的标签也没用它。
fn free_for(tx: &Transaction, tag_id: &str, text: &str) -> Result<bool, Error> {
    Ok(!tag_has_text(tx, tag_id, text)? && !tags::text_taken(tx, GENERAL, tag_id, text)?)
}

fn add_alias(tx: &Transaction, tag_id: &str, text: &str, lang: Option<&str>) -> Result<(), Error> {
    if free_for(tx, tag_id, text)? {
        tx.execute(
            "INSERT OR IGNORE INTO tag_alias (tag_id, name, lang) VALUES (?1, ?2, ?3)",
            params![tag_id, text, lang],
        )?;
    }
    Ok(())
}

fn has_external(tx: &Transaction, tag_id: &str) -> Result<bool, Error> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM tag_external WHERE tag_id = ?1)",
        [tag_id],
        |r| r.get(0),
    )?)
}

/// 按译名找到的标签记上原文：有外部对应的标签（显示跟随默认名称）记为别名，其余记为来源名称。
fn add_original(tx: &Transaction, tag_id: &str, name: &str) -> Result<(), Error> {
    let lang = original_lang(name, true);
    if has_external(tx, tag_id)? {
        add_alias(tx, tag_id, name, (lang != UND).then_some(lang.as_str()))
    } else if free_for(tx, tag_id, name)? {
        source_names::insert(tx, tag_id, name, &lang, PIXIV)
    } else {
        Ok(())
    }
}

/// 标签记上简体中文译名。有外部对应的标签记为简体中文别名，不压住默认名称；其余记为简体中文
/// 来源名称，原文以前被判断成简体中文的改为未注明语言。
fn add_translation(
    tx: &Transaction,
    tag_id: &str,
    name: &str,
    translated: &str,
) -> Result<(), Error> {
    if has_external(tx, tag_id)? {
        return add_alias(tx, tag_id, translated, Some("zh-CN"));
    }
    if free_for(tx, tag_id, translated)? {
        // 只刷新来源提供的文字，保留画师设置的语言以及其他来源的叫法。
        let refreshed = tx.execute(
            "UPDATE tag_source_name SET name = ?3 WHERE rowid = (
                 SELECT rowid FROM tag_source_name WHERE tag_id = ?1 AND source = ?2
                 ORDER BY rowid LIMIT 1)",
            params![tag_id, PIXIV_TRANSLATION, translated],
        )?;
        if refreshed == 0 {
            source_names::insert(tx, tag_id, translated, "zh-CN", PIXIV_TRANSLATION)?;
        }
    }
    let lang = original_lang(name, true);
    if lang != "zh-CN" {
        tx.execute(
            "UPDATE tag_source_name SET lang = ?3
             WHERE tag_id = ?1 AND name = ?2 AND source = ?4 AND lang = 'zh-CN'",
            params![tag_id, name, lang, PIXIV],
        )?;
    }
    Ok(())
}
