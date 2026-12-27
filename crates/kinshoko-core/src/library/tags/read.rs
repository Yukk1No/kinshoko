//! 标签读取与显示名。

use super::*;

pub(in crate::library) struct TagRow {
    pub(super) namespace: TagNamespace,
    pub(super) names: Vec<LocalizedName>,
    pub(super) source_names: Vec<LocalizedName>,
    pub(in crate::library) external: Vec<String>,
}

/// 读取若干标签的命名空间、名称与外部对应。
pub(in crate::library) fn load_tags(
    conn: &rusqlite::Connection,
    ids: impl IntoIterator<Item = String>,
) -> Result<HashMap<String, TagRow>, Error> {
    let mut out = HashMap::new();
    let mut tag = conn.prepare_cached("SELECT namespace FROM tag WHERE id = ?1")?;
    let mut names =
        conn.prepare_cached("SELECT lang, name FROM tag_name WHERE tag_id = ?1 ORDER BY lang")?;
    let mut external =
        conn.prepare_cached("SELECT name FROM tag_external WHERE tag_id = ?1 ORDER BY name")?;
    for id in ids {
        if out.contains_key(&id) {
            continue;
        }
        let namespace = tag.query_row([&id], |r| TagNamespace::parse(&r.get::<_, String>(0)?))?;
        let names = names
            .query_map([&id], |r| {
                Ok(LocalizedName {
                    lang: r.get(0)?,
                    name: r.get(1)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let external = external
            .query_map([&id], |r| r.get(0))?
            .collect::<Result<Vec<String>, _>>()?;
        let source_names = crate::library::source_names::load(conn, &id)?;
        out.insert(
            id,
            TagRow {
                namespace,
                names,
                source_names,
                external,
            },
        );
    }
    Ok(out)
}

/// 主语言子标签，例如 `zh-CN` → `zh`。
pub(super) fn primary(lang: &str) -> &str {
    lang.split(['-', '_']).next().unwrap_or(lang)
}

/// 按界面语言选择显示名：界面语言 → 同一主语言 → 其他语言 → 外部名称（尚未翻译）。
/// 本库的来源名称优先于默认名称。
pub(in crate::library) fn label(id: &str, row: &TagRow, lang: &str) -> TagLabel {
    let names = crate::library::source_names::compose(&row.names, &row.source_names, &[]);
    display_label(id, row.namespace, &names, &row.external, lang)
}

/// 同 [`label`]，供 Search 按词表快照显示标签。
pub(crate) fn display_label(
    id: &str,
    namespace: TagNamespace,
    names: &[LocalizedName],
    external: &[String],
    lang: &str,
) -> TagLabel {
    let pick = names
        .iter()
        .find(|n| n.lang.eq_ignore_ascii_case(lang))
        .or_else(|| {
            names
                .iter()
                .find(|n| primary(&n.lang).eq_ignore_ascii_case(primary(lang)))
        })
        // 未注明语言的名称排在其他语言之后。
        .or_else(|| {
            names
                .iter()
                .find(|n| n.lang != crate::library::source_names::UND)
        })
        .or_else(|| names.first());
    let (name, untranslated) = match pick {
        Some(n) => (n.name.clone(), false),
        None => (
            external
                .first()
                .map(|e| e.replace('_', " "))
                .unwrap_or_else(|| id.to_owned()),
            true,
        ),
    };
    TagLabel {
        id: id.to_owned(),
        namespace,
        name,
        untranslated,
        has_external: !external.is_empty(),
    }
}

pub(super) fn sort_labels(labels: &mut [TagLabel]) {
    labels.sort_by(|a, b| (a.namespace, &a.name, &a.id).cmp(&(b.namespace, &b.name, &b.id)));
}

pub(in crate::library) fn image_tags(
    inner: &Inner,
    image_id: &str,
    lang: &str,
) -> Result<identity::EffectiveImage, Error> {
    let conn = inner.readers.get();
    inner.require_visible(&conn, image_id)?;

    let mut origins: BTreeMap<String, Vec<TagOrigin>> = BTreeMap::new();
    // 分享包在 package_import.group_id 记来源图库，参考组包记组。只改显示用的出处，
    // 不改事实的身份；旧库缺导入记录时保留原出处。按包主键查，避免扫描全部导入记录。
    let mut facts = conn.prepare_cached(
        "SELECT f.tag_id, f.source, f.score, p.group_id
         FROM tag_fact f LEFT JOIN package_import p
           ON f.source GLOB 'package:*:*:*'
          AND p.package_id = substr(f.source, 9, instr(substr(f.source, 9), ':') - 1)
         WHERE f.image_id = ?1 ORDER BY f.source",
    )?;
    for row in facts.query_map([image_id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<f64>>(2)?,
            r.get::<_, Option<String>>(3)?,
        ))
    })? {
        let (tag_id, mut source, score, group) = row?;
        if let Some(group) = group {
            let kind = if source.split(':').nth(2) == Some(group.as_str()) {
                "libraryFile"
            } else {
                "groupPackage"
            };
            source.replace_range(.."package".len(), kind);
        }
        origins.entry(tag_id).or_default().push(TagOrigin::Source {
            source,
            score: score.map(|s| s as f32),
        });
    }
    let mut rejected = Vec::new();
    let mut decisions =
        conn.prepare_cached("SELECT tag_id, decision FROM tag_decision WHERE image_id = ?1")?;
    for row in decisions.query_map([image_id], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })? {
        let (tag_id, decision) = row?;
        match decision.as_str() {
            "add" => origins.entry(tag_id).or_default().push(TagOrigin::Manual),
            "conflict" => origins.entry(tag_id).or_default().push(TagOrigin::Conflict),
            _ => {
                origins.remove(&tag_id);
                rejected.push(tag_id);
            }
        }
    }
    let rows = load_tags(
        &conn,
        origins.keys().cloned().chain(rejected.iter().cloned()),
    )?;
    let mut tags: Vec<ImageTag> = origins
        .into_iter()
        .map(|(id, origins)| ImageTag {
            tag: label(&id, &rows[&id], lang),
            origins,
        })
        .collect();
    let installed = inner.translations();
    // Detached workspace readers do not install a writer's initial-name table.
    let index = if installed.is_empty() {
        TranslationIndex::bundled()
    } else {
        &installed
    };
    let owners = tags
        .iter()
        .filter_map(|item| {
            let row = &rows[&item.tag.id];

            Some((
                item.tag.id.clone(),
                index.automatic_owner(row.namespace, &row.external, &row.source_names)?,
            ))
        })
        .collect();
    tags.sort_by(|a, b| {
        (a.tag.namespace, &a.tag.name, &a.tag.id).cmp(&(b.tag.namespace, &b.tag.name, &b.tag.id))
    });
    let mut rejected: Vec<TagLabel> = rejected
        .iter()
        .map(|id| label(id, &rows[id], lang))
        .collect();
    sort_labels(&mut rejected);
    Ok(identity::EffectiveImage {
        image: ImageTags {
            image_id: image_id.to_owned(),
            tags,
            rejected,
        },
        owners,
    })
}

/// 每个标签的有效张数，只算浏览视角下可见的图（不含回收站与被封印的图）。
pub(in crate::library) fn counts(
    inner: &Inner,
    conn: &rusqlite::Connection,
) -> Result<HashMap<String, u32>, Error> {
    counts_in(conn, inner.safe())
}

/// 视角 `safe` 下每个标签的有效张数。
fn counts_in(conn: &rusqlite::Connection, safe: SafeMode) -> Result<HashMap<String, u32>, Error> {
    let mut stmt = conn.prepare_cached(&format!(
        "SELECT e.tag_id, COUNT(*) FROM effective_tag_mat e
         JOIN image ON image.id = e.image_id WHERE {LIVE} AND {} GROUP BY e.tag_id",
        lens::lens_filter(safe)
    ))?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[derive(Default)]
pub(in crate::library) struct VocabularyCache {
    projected: Option<(i64, SafeMode, Arc<Vocabulary>)>,
    definitions: Option<(i64, Arc<Definitions>)>,
}

struct Definitions {
    tags: Vec<VocabularyTag>,
    approx: Vec<PersonalApprox>,
}

impl crate::Library {
    pub(crate) fn shared_vocabulary(&self) -> Result<Arc<Vocabulary>, Error> {
        shared_vocabulary_in(&self.inner, self.inner.safe())
    }

    pub(crate) fn catalog_input_revision(&self) -> Result<i64, Error> {
        let mut conn = self.inner.readers.get();
        let tx = conn.transaction()?;
        let sql = if crate::library::store::has_catalog_revision(&tx)? {
            "SELECT token FROM catalog_input_revision"
        } else {
            "SELECT value FROM vocabulary_revision"
        };
        Ok(tx.query_row(sql, [], |r| r.get(0))?)
    }
}

type TagCounts = (HashMap<String, u32>, std::collections::HashSet<String>);

fn vocabulary_counts(conn: &rusqlite::Connection, safe: SafeMode) -> Result<TagCounts, Error> {
    if !crate::library::store::has_tag_usage(conn)? {
        return Ok((counts_in(conn, safe)?, lens::sealed_only_tags(conn, safe)?));
    }
    let mut counts = HashMap::new();
    let mut hidden = std::collections::HashSet::new();
    let mut stmt = conn.prepare_cached(
        "SELECT tag_id, sum(CASE WHEN rank < ?1 AND live THEN n ELSE 0 END),
                        max(rank < ?1)
         FROM tag_usage GROUP BY tag_id",
    )?;
    let threshold = if safe.on {
        safe.scope.start().rank()
    } else {
        i64::MAX
    };
    let mut rows = stmt.query([threshold])?;
    while let Some(row) = rows.next()? {
        let id = row.get(0)?;
        if row.get::<_, bool>(2)? {
            counts.insert(id, row.get(1)?);
        } else {
            hidden.insert(id);
        }
    }
    Ok((counts, hidden))
}

pub(in crate::library) fn revision(inner: &Inner) -> Result<i64, Error> {
    let conn = inner.readers.get();
    Ok(conn.query_row("SELECT value FROM vocabulary_revision", [], |r| r.get(0))?)
}

pub(in crate::library) fn vocabulary(inner: &Inner) -> Result<Vocabulary, Error> {
    vocabulary_in(inner, inner.safe())
}

/// 视角 `safe` 下的词表快照；句柄自己的视角不变。
pub(in crate::library) fn vocabulary_in(
    inner: &Inner,
    safe: SafeMode,
) -> Result<Vocabulary, Error> {
    Ok(shared_vocabulary_in(inner, safe)?.as_ref().clone())
}

fn shared_vocabulary_in(inner: &Inner, safe: SafeMode) -> Result<Arc<Vocabulary>, Error> {
    let mut conn = inner.readers.first();
    // 修订号与内容取自同一个读事务，保证快照一致。
    let tx = conn.transaction()?;
    let version: i64 = tx.query_row("PRAGMA main.data_version", [], |r| r.get(0))?;
    let mut cache = inner
        .readers
        .vocabulary
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if let Some((cached_version, lens, value)) = cache.projected.as_ref()
        && *cached_version == version
        && *lens == safe
    {
        return Ok(value.clone());
    }
    let revision: i64 = tx.query_row("SELECT value FROM vocabulary_revision", [], |r| r.get(0))?;
    let (counts, hidden) = vocabulary_counts(&tx, safe)?;
    let token = if crate::library::store::has_catalog_revision(&tx)? {
        Some(
            tx.query_row("SELECT token FROM catalog_input_revision", [], |r| {
                r.get::<_, i64>(0)
            })?,
        )
    } else {
        None
    };
    let definitions = match &cache.definitions {
        Some((at, known)) if token == Some(*at) => known.clone(),
        _ => Arc::new(read_definitions(&tx)?),
    };
    tx.finish()?;
    let tags = definitions
        .tags
        .iter()
        .filter(|tag| !hidden.contains(&tag.id))
        .cloned()
        .map(|mut tag| {
            tag.count = counts.get(&tag.id).copied().unwrap_or(0);
            tag
        })
        .collect();
    let personal_approx = definitions
        .approx
        .iter()
        .filter(|e| !hidden.contains(&e.a) && !hidden.contains(&e.b))
        .cloned()
        .collect();
    let vocabulary = Arc::new(Vocabulary {
        revision,
        tags,
        personal_approx,
        safe_mode: safe.on,
        safe_mode_scope: safe.scope,
    });
    cache.definitions = token.map(|at| (at, definitions));
    cache.projected = Some((version, safe, vocabulary.clone()));
    Ok(vocabulary)
}

fn read_definitions(tx: &rusqlite::Connection) -> Result<Definitions, Error> {
    let mut tags: BTreeMap<String, VocabularyTag> = BTreeMap::new();
    {
        let mut stmt = tx.prepare("SELECT id, namespace FROM tag")?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                TagNamespace::parse(&r.get::<_, String>(1)?)?,
            ))
        })? {
            let (id, namespace) = row?;
            tags.insert(
                id.clone(),
                VocabularyTag {
                    count: 0,
                    id,
                    namespace,
                    names: Vec::new(),
                    aliases: Vec::new(),
                    external: Vec::new(),
                    source_names: Vec::new(),
                },
            );
        }
        let mut stmt = tx.prepare("SELECT tag_id, lang, name FROM tag_name ORDER BY lang")?;
        for row in stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?))
        })? {
            let (id, lang, name) = row?;
            if let Some(t) = tags.get_mut(&id) {
                t.names.push(LocalizedName { lang, name });
            }
        }
        let mut stmt = tx.prepare("SELECT tag_id, name, lang FROM tag_alias ORDER BY name")?;
        for row in stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?))
        })? {
            let (id, name, lang) = row?;
            if let Some(t) = tags.get_mut(&id) {
                t.aliases.push(TagAlias { name, lang });
            }
        }
        let mut stmt =
            tx.prepare("SELECT tag_id, lang, name FROM tag_source_name ORDER BY rowid")?;
        for row in stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?))
        })? {
            let (id, lang, name) = row?;
            if let Some(t) = tags.get_mut(&id) {
                t.source_names.push(LocalizedName { lang, name });
            }
        }
        let mut stmt = tx.prepare("SELECT tag_id, name FROM tag_external ORDER BY name")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?)))? {
            let (id, name) = row?;
            if let Some(t) = tags.get_mut(&id) {
                t.external.push(name);
            }
        }
    }
    Ok(Definitions {
        tags: tags.into_values().collect(),
        approx: read_personal_approx(tx)?,
    })
}

#[cfg(test)]
mod vocabulary_cache_tests {
    use super::*;

    #[test]
    fn usage_tracks_rejections_trash_and_every_seal_threshold() {
        let temp = tempfile::tempdir().unwrap();
        let lib = crate::Library::create(&temp.path().join("lib"), "test").unwrap();
        let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
        db.execute_batch("INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
            VALUES('a','s',1,'png','a',1,1,1,'a',0),('b','t',1,'png','b',1,1,1,'b',0);
            INSERT INTO tag VALUES('t','general',0);").unwrap();
        for change in [
            "INSERT INTO tag_fact VALUES('a','t','model',NULL)",
            "INSERT INTO tag_fact VALUES('a','t','second',NULL)",
            "UPDATE image SET rating_manual='explicit' WHERE id='a'",
            "INSERT INTO tag_decision VALUES('b','t','add',0)",
            "UPDATE image SET deleted_at=1 WHERE id='b'",
            "INSERT OR REPLACE INTO tag_decision VALUES('b','t','reject',1)",
            "UPDATE image SET rating_manual='sensitive' WHERE id='a'",
            "DELETE FROM tag_fact",
            "DELETE FROM tag_decision",
        ] {
            db.execute_batch(change).unwrap();
            for scope in SafeModeScope::ALL {
                for on in [false, true] {
                    let safe = SafeMode::new(on, scope);
                    let expected = counts_in(&db, safe).unwrap();
                    let hidden = lens::sealed_only_tags(&db, safe).unwrap();
                    let got = vocabulary_in(&lib.inner, safe).unwrap();
                    let tag = got.tags.iter().find(|tag| tag.id == "t");
                    assert_eq!(tag.is_none(), hidden.contains("t"), "{change}");
                    if let Some(tag) = tag {
                        assert_eq!(
                            tag.count,
                            expected.get("t").copied().unwrap_or(0),
                            "{change}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn external_commit_and_visibility_change_refresh_the_projection() {
        let temp = tempfile::tempdir().unwrap();
        let lib = crate::Library::create(&temp.path().join("lib"), "test").unwrap();
        let lens = SafeMode::default();
        let before = vocabulary_in(&lib.inner, lens).unwrap();
        let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
        db.execute(
            "INSERT INTO tag(id,namespace,created_at) VALUES('external','general',0)",
            [],
        )
        .unwrap();
        let updated = vocabulary_in(&lib.inner, lens).unwrap();
        assert_eq!(updated.tags.len(), before.tags.len() + 1);
        assert_eq!(vocabulary_in(&lib.inner, lens).unwrap(), updated);
        assert_ne!(
            vocabulary_in(&lib.inner, SafeMode::new(!lens.on, lens.scope))
                .unwrap()
                .safe_mode,
            updated.safe_mode
        );
    }
}
