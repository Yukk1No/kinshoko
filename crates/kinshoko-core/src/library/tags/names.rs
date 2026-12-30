//! 标签的名称、来源名称、别名与外部对应。

use super::*;

/// 命名空间内名称或来源名称（任一语言）为 `name` 的标签；没有时看别名。
pub(in crate::library) fn find_named(
    tx: &Transaction,
    namespace: TagNamespace,
    name: &str,
) -> Result<Option<String>, Error> {
    claims(tx, &[name])?.named(namespace, name)
}

// One bound parameter even for a full batch. Keep primary and alias claims
// separate for lookup, but consider both when reserving new spellings.
const CLAIMS: &str = "WITH wanted AS (SELECT value FROM json_each(?1)),
    spellings AS (
    SELECT tag_id,name,0 AS alias FROM tag_name WHERE name IN wanted
    UNION ALL SELECT tag_id,name,0 FROM tag_source_name WHERE name IN wanted
    UNION ALL SELECT tag_id,name,1 FROM tag_alias WHERE name IN wanted)
    SELECT t.namespace,s.name,s.alias,s.tag_id FROM spellings s JOIN tag t ON t.id=s.tag_id";

type Owners = HashMap<String, Option<String>>;
#[derive(Default)]
pub(super) struct Claims(HashMap<TagNamespace, [Owners; 2]>);

pub(super) fn claims(tx: &Transaction, texts: &[&str]) -> Result<Claims, Error> {
    let mut out = Claims::default();
    if texts.is_empty() {
        return Ok(out);
    }
    let mut stmt = tx.prepare_cached(CLAIMS)?;
    for chunk in texts.chunks(TAG_BATCH) {
        let mut rows =
            stmt.query([serde_json::to_string(chunk).map_err(std::io::Error::other)?])?;
        while let Some(row) = rows.next()? {
            let namespace = TagNamespace::parse(&row.get::<_, String>(0)?)?;
            let alias = row.get::<_, bool>(2)?;
            record(
                &mut out.0.entry(namespace).or_default()[usize::from(alias)],
                row.get(1)?,
                &row.get(3)?,
            );
        }
    }
    Ok(out)
}

impl Claims {
    fn owners<'a>(
        &'a self,
        ns: TagNamespace,
        text: &'a str,
    ) -> impl Iterator<Item = &'a Option<String>> {
        self.0
            .get(&ns)
            .into_iter()
            .flatten()
            .filter_map(move |map| map.get(text))
    }

    pub(super) fn named(&self, ns: TagNamespace, text: &str) -> Result<Option<String>, Error> {
        match self.owners(ns, text).next() {
            None => Ok(None),
            Some(Some(id)) => Ok(Some(id.clone())),
            Some(None) => Err(Error::AmbiguousTag(text.into())),
        }
    }

    pub(super) fn taken(&self, ns: TagNamespace, id: &str, text: &str) -> bool {
        self.owners(ns, text)
            .any(|other| other.as_deref() != Some(id))
    }
}

pub(in crate::library) fn text_taken(
    tx: &Transaction,
    namespace: TagNamespace,
    tag_id: &str,
    text: &str,
) -> Result<bool, Error> {
    Ok(claims(tx, &[text])?.taken(namespace, tag_id, text))
}

pub(in crate::library) fn initialise_names(
    tx: &Transaction,
    namespace: TagNamespace,
    tag_id: &str,
    translation: &TagTranslation,
) -> Result<bool, Error> {
    initialise_batch(tx, &[(namespace, tag_id, translation)])
}

fn initialise_batch(
    tx: &Transaction,
    batch: &[(TagNamespace, &str, &TagTranslation)],
) -> Result<bool, Error> {
    if batch.is_empty() {
        return Ok(false);
    }
    let mut texts: Vec<_> = batch
        .iter()
        .flat_map(|(_, _, t)| t.names.values().chain(t.aliases.iter().map(|a| &a.name)))
        .map(String::as_str)
        .collect();
    texts.sort_unstable();
    texts.dedup();
    let mut occupied = claims(tx, &texts)?;
    let mut changed = false;
    let mut names = tx.prepare_cached(
        "INSERT OR IGNORE INTO tag_name (tag_id, name, lang) VALUES (?1, ?2, ?3)",
    )?;
    let mut aliases = tx.prepare_cached(
        "INSERT OR IGNORE INTO tag_alias (tag_id, name, lang) VALUES (?1, ?2, ?3)",
    )?;
    for &(ns, id, t) in batch {
        let primary = t.names.iter().map(|(lang, name)| (name, Some(lang), false));
        let extra = t.aliases.iter().map(|a| (&a.name, a.lang.as_ref(), true));
        for (text, lang, alias) in primary.chain(extra) {
            if occupied.taken(ns, id, text) {
                continue;
            }
            let stmt = if alias { &mut aliases } else { &mut names };
            if stmt.execute(params![id, text, lang])? > 0 {
                changed = true;
                occupied.0.entry(ns).or_default()[usize::from(alias)]
                    .insert(text.clone(), Some(id.into()));
            }
        }
    }
    Ok(changed)
}

/// 装上（或更新）翻译表：仍尚未翻译（没有任何语言名称）的标签按表做首次初始化（ADR-0003）。
/// 已有名称的标签——不论名称来自旧表还是画师——不动，人工标签决定也不碰。
/// 有改动时词表修订号加一并推送事件。
pub(in crate::library) fn apply_translations(inner: &Inner) -> Result<(), Error> {
    let translations = inner.translations();
    if translations.is_empty() {
        return Ok(());
    }
    let revision = inner.writer.run(move |conn| {
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let pending: Vec<(String, String, String)> = {
            let mut stmt = tx.prepare(
                "SELECT t.id, t.namespace, e.name FROM tag t JOIN tag_external e ON e.tag_id = t.id
                 WHERE NOT EXISTS (SELECT 1 FROM tag_name n WHERE n.tag_id = t.id)
                 ORDER BY t.id, e.name",
            )?;
            stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<Result<_, _>>()?
        };
        let mut batch = Vec::new();
        let mut done = std::collections::HashSet::new();
        for (tag_id, namespace, external) in &pending {
            let namespace = TagNamespace::parse(namespace)?;
            let Some(translation) = translations.get(namespace, external) else {
                continue;
            };
            // 一个标签有多个外部对应时，按名称序第一个有翻译的为准。
            if !done.insert(tag_id) {
                continue;
            }
            batch.push((namespace, tag_id.as_str(), translation));
        }
        if !initialise_batch(&tx, &batch)? {
            return Ok::<_, Error>(None);
        }
        let revision = bump_revision(&tx)?;
        tx.commit()?;
        Ok(Some(revision))
    })?;
    if let Some(revision) = revision {
        inner.hub.publish(LibraryEvent::VocabularyChanged {
            library_id: inner.info.id.clone(),
            revision,
        });
    }
    Ok(())
}

/// 导入来源的标签原文（#217）：按名称、来源名称或别名找标签；没有时新建，原文按文字判断语言后
/// 记为本库的来源名称，`label` 记下是哪种来源带来的。已有的来源名称不动，画师改过的语言保留。
pub(in crate::library) fn resolve_source_named(
    tx: &Transaction,
    namespace: TagNamespace,
    name: &str,
    label: &str,
) -> Result<String, Error> {
    let name = clean(name)?;
    if let Some(id) = find_named(tx, namespace, &name)? {
        // 原文恰是已有标签的名称：记为不分语言的别名，名称以后改了也还找得到这个标签。
        tx.execute(
            "INSERT INTO tag_alias (tag_id, name, lang)
             SELECT ?1, ?2, NULL WHERE NOT EXISTS (
                 SELECT 1 FROM tag_source_name WHERE tag_id = ?1 AND name = ?2
                 UNION SELECT 1 FROM tag_alias WHERE tag_id = ?1 AND name = ?2)",
            params![id, name],
        )?;
        return Ok(id);
    }
    let id = new_tag(tx, namespace)?;
    crate::library::source_names::insert(
        tx,
        &id,
        &name,
        &crate::library::source_names::detect_lang(&name, crate::interface_lang::current()),
        label,
    )?;
    Ok(id)
}

/// 把标签 `from` 并入 `to`（#217：两边对应同一个外部名称，本来就是同一个标签，ADR-0012）。
/// 来源事实、人工标签决定（`to` 已有的决定优先）、名称、来源名称、别名、外部对应、分组与
/// 个人近似对应都转到 `to`，`from` 删除。返回标签有变化的参考图。
pub(in crate::library) fn merge(
    tx: &Transaction,
    from: &str,
    to: &str,
) -> Result<Vec<String>, Error> {
    let images: Vec<String> = {
        let mut stmt = tx.prepare(
            "SELECT image_id FROM tag_fact WHERE tag_id = ?1
             UNION SELECT image_id FROM tag_decision WHERE tag_id = ?1",
        )?;
        stmt.query_map([from], |r| r.get(0))?
            .collect::<Result<_, _>>()?
    };
    for sql in [
        "INSERT OR IGNORE INTO tag_fact (image_id, tag_id, source, score)
         SELECT image_id, ?2, source, score FROM tag_fact WHERE tag_id = ?1",
        "INSERT OR IGNORE INTO tag_decision (image_id, tag_id, decision, decided_at)
         SELECT image_id, ?2, decision, decided_at FROM tag_decision WHERE tag_id = ?1",
        // 两边都叫过的名称留给 `to`；`from` 的名称成为同语言的别名。
        "INSERT OR IGNORE INTO tag_alias (tag_id, name, lang)
         SELECT ?2, name, lang FROM tag_name WHERE tag_id = ?1",
        "INSERT OR IGNORE INTO tag_source_name (tag_id, name, lang, source)
         SELECT ?2, name, lang, source FROM tag_source_name WHERE tag_id = ?1",
        "INSERT OR IGNORE INTO tag_alias (tag_id, name, lang)
         SELECT ?2, name, lang FROM tag_alias WHERE tag_id = ?1",
        "UPDATE tag_external SET tag_id = ?2 WHERE tag_id = ?1",
        "INSERT OR IGNORE INTO tag_group_member (group_id, tag_id, ord)
         SELECT group_id, ?2, ord FROM tag_group_member WHERE tag_id = ?1",
        "UPDATE OR IGNORE personal_approx SET tag_a = ?2 WHERE tag_a = ?1",
        "UPDATE OR IGNORE personal_approx SET tag_b = ?2 WHERE tag_b = ?1",
        // 记下去处，统一标签目录据此接上 `from` 在目录里的状态。
        "UPDATE tag_merge SET to_tag = ?2 WHERE to_tag = ?1",
        "INSERT OR REPLACE INTO tag_merge (from_tag, to_tag) VALUES (?1, ?2)",
    ] {
        tx.execute(sql, params![from, to])?;
    }
    // 其余指向 `from` 的（与 `to` 重复的分组成员、个人近似对应）随标签一起删除。
    for sql in [
        "DELETE FROM tag_fact WHERE tag_id = ?1",
        "DELETE FROM tag_decision WHERE tag_id = ?1",
        // 名称、别名的删除触发器会把标签记为待发布定义；先删它们和这条记录，再删标签。
        "DELETE FROM tag_name WHERE tag_id = ?1",
        "DELETE FROM tag_alias WHERE tag_id = ?1",
        "DELETE FROM tag_definition_dirty WHERE local_tag_id = ?1",
        "DELETE FROM tag WHERE id = ?1",
    ] {
        tx.execute(sql, [from])?;
    }
    Ok(images)
}

pub(in crate::library) fn rename_tag(
    inner: &Inner,
    tag_id: &str,
    lang: &str,
    name: &str,
) -> Result<(), Error> {
    let (tag_id, lang, name) = (tag_id.to_owned(), lang.to_owned(), clean(name)?);
    let safe = inner.safe();
    write(inner, Vec::new(), move |tx, _| {
        let namespace = require_visible_tag(tx, safe, &tag_id)?;
        let taken: Option<String> = tx
            .query_row(
                "SELECT t.id FROM tag t JOIN tag_name n ON n.tag_id = t.id
                 WHERE t.namespace = ?1 AND n.lang = ?2 AND n.name = ?3 AND t.id <> ?4",
                params![namespace.as_str(), lang, name, tag_id],
                |r| r.get(0),
            )
            .optional()?;
        if taken.is_some() {
            return Err(Error::DuplicateTagName(name));
        }
        tx.execute(
            "INSERT INTO tag_name (tag_id, lang, name) VALUES (?1, ?2, ?3)
             ON CONFLICT (tag_id, lang) DO UPDATE SET name = excluded.name",
            params![tag_id, lang, name],
        )?;
        Ok(())
    })
}

/// 改一个来源名称的语言（纠正按文字判断的误判，ADR-0012）。重新迁入同一叫法时保留。
pub(in crate::library) fn set_source_name_lang(
    inner: &Inner,
    tag_id: &str,
    name: &str,
    lang: &str,
) -> Result<(), Error> {
    let (tag_id, name, lang) = (tag_id.to_owned(), name.trim().to_owned(), clean(lang)?);
    let safe = inner.safe();
    write(inner, Vec::new(), move |tx, _| {
        require_visible_tag(tx, safe, &tag_id)?;
        if tx.execute(
            "UPDATE tag_source_name SET lang = ?3 WHERE tag_id = ?1 AND name = ?2",
            params![tag_id, name, lang],
        )? == 0
        {
            return Err(Error::InvalidTagName);
        }
        Ok(())
    })
}

pub(in crate::library) fn add_tag_alias(
    inner: &Inner,
    tag_id: &str,
    alias: &TagAlias,
) -> Result<(), Error> {
    let tag_id = tag_id.to_owned();
    let alias = TagAlias {
        name: clean(&alias.name)?,
        lang: alias.lang.clone(),
    };
    let safe = inner.safe();
    write(inner, Vec::new(), move |tx, _| {
        require_visible_tag(tx, safe, &tag_id)?;
        tx.execute(
            "INSERT INTO tag_alias (tag_id, name, lang) VALUES (?1, ?2, ?3)
             ON CONFLICT (tag_id, name) DO UPDATE SET lang = excluded.lang",
            params![tag_id, alias.name, alias.lang],
        )?;
        Ok(())
    })
}

pub(in crate::library) fn remove_tag_alias(
    inner: &Inner,
    tag_id: &str,
    alias: &str,
) -> Result<(), Error> {
    let (tag_id, alias) = (tag_id.to_owned(), alias.trim().to_owned());
    let safe = inner.safe();
    write(inner, Vec::new(), move |tx, _| {
        require_visible_tag(tx, safe, &tag_id)?;
        tx.execute(
            "DELETE FROM tag_alias WHERE tag_id = ?1 AND name = ?2",
            params![tag_id, alias],
        )?;
        Ok(())
    })
}

pub(in crate::library) fn add_tag_external(
    inner: &Inner,
    tag_id: &str,
    external: &str,
) -> Result<(), Error> {
    let (tag_id, external) = (tag_id.to_owned(), clean(external)?);
    let safe = inner.safe();
    write(inner, Vec::new(), move |tx, _| {
        require_visible_tag(tx, safe, &tag_id)?;
        let owner: Option<String> = tx
            .query_row(
                "SELECT tag_id FROM tag_external WHERE name = ?1",
                [&external],
                |r| r.get(0),
            )
            .optional()?;
        match owner {
            Some(owner) if owner == tag_id => Ok(()),
            Some(_) => Err(Error::ExternalTaken(external)),
            None => {
                tx.execute(
                    "INSERT INTO tag_external (name, tag_id) VALUES (?1, ?2)",
                    params![external, tag_id],
                )?;
                Ok(())
            }
        }
    })
}

#[test]
fn translation_claims_are_batched_and_only_successful_writes_reserve_text() {
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE tag(id TEXT PRIMARY KEY,namespace TEXT);
    CREATE TABLE tag_name(tag_id TEXT,lang TEXT,name TEXT,PRIMARY KEY(tag_id,lang));
    CREATE TABLE tag_alias(tag_id TEXT,name TEXT,lang TEXT,PRIMARY KEY(tag_id,name));
    CREATE TABLE tag_source_name(tag_id TEXT,name TEXT);
    INSERT INTO tag VALUES('a','general'),('b','general'),('c','artist');
    INSERT INTO tag_name VALUES('a','en','old'),('c','en','free');
    INSERT INTO tag_source_name VALUES('a','blocked');",
    )
    .unwrap();
    let tx = db.transaction().unwrap();
    let ns = TagNamespace::General;
    let mut t = TagTranslation {
        namespace: ns,
        external: "x".into(),
        names: BTreeMap::from([("en".into(), "free".into())]),
        aliases: (0..255)
            .map(|i| TagAlias {
                name: i.to_string(),
                lang: None,
            })
            .collect(),
    };
    t.aliases.push(TagAlias {
        name: "blocked".into(),
        lang: None,
    });
    assert!(initialise_batch(&tx, &[(ns, "a", &t), (ns, "b", &t)]).unwrap());
    assert_eq!(
        tx.prepare_cached(CLAIMS)
            .unwrap()
            .reset_status(rusqlite::StatementStatus::Run),
        2
    );
    assert_eq!(find_named(&tx, ns, "free").unwrap().as_deref(), Some("b"));
    assert_eq!(find_named(&tx, ns, "254").unwrap().as_deref(), Some("a"));
    assert_eq!(
        find_named(&tx, ns, "blocked").unwrap().as_deref(),
        Some("a")
    );
}
