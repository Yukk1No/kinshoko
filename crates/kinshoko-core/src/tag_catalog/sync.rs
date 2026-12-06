//! 把资料库的标签同步进统一标签目录：建立或纠正库内标签对应，记下来源名称。

use super::*;
use std::collections::{HashMap, HashSet};

impl TagCatalog {
    /// Attach every local definition, whatever the handle's safe mode. Repeated attachment retains
    /// explicit corrections and the original names awaiting migration. A matching name or alias is
    /// never evidence of identity.
    ///
    /// 自上次同步以来词表与目录都没变时不再逐个标签核对，直接读出目录（#335）。
    pub fn synchronize(&mut self, library: &Library) -> Result<CatalogInspection, CatalogError> {
        if self.is_synchronized(library)? {
            return self.inspect();
        }
        let started = std::time::Instant::now();
        // 不按安全模式过滤（#335）：同步写下的对应关系与视角无关，开着安全模式的可写句柄与总是
        // 不过滤的只读句柄（`ImageGate`）共用一次同步。被藏起的标签由各入口按自己的视角投影掉。
        let vocabulary = library.catalog_vocabulary()?;
        let vocabulary_revision = vocabulary.revision;
        let dependencies = library.tag_definition_dependencies()?;
        let dependency_bindings = dependencies
            .iter()
            .map(|b| (b.local_tag_id.as_str(), b))
            .collect::<std::collections::BTreeMap<_, _>>();
        let library_id = &library.info().id;
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let enrolled = tx
            .query_row(
                "SELECT 1 FROM catalog_library_enrollment WHERE library_id=?1",
                [library_id],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !enrolled {
            for id in library.catalog_existing_tag_ids()? {
                tx.prepare_cached("INSERT OR IGNORE INTO catalog_legacy_tag (library_id,local_tag_id) VALUES (?1,?2)")?.execute(params![library_id, id])?;
            }
            tx.execute(
                "INSERT INTO catalog_library_enrollment (library_id) VALUES (?1)",
                [library_id],
            )?;
        }
        let mut index = SyncIndex::load(&tx, library_id, &vocabulary.tags, &dependencies)?;
        let mut changed = false;
        for local in vocabulary.tags {
            let existing = index.mappings.remove(&local.id);
            changed |= record_source_names(
                &tx,
                library_id,
                &local,
                existing.as_ref().and_then(|m| m.sources.as_deref()),
            )?;
            if let Some(mapping) = &existing {
                changed |=
                    drop_copied_source_names(&mut index, &mapping.id, &local, &mapping.legacy)?;
                if mapping.basis == CatalogMatchBasis::Corrected {
                    continue;
                }
            }
            let ns = serde_json::to_string(&local.namespace)?;
            let owners = index.externals.entry(ns.clone()).or_default();
            let candidates: BTreeSet<_> = local
                .external
                .iter()
                .filter_map(|e| owners.get(e).cloned())
                .collect();
            if let Some(mapping) = existing {
                let target = if candidates.len() == 1 {
                    candidates.first().expect("one candidate")
                } else {
                    &mapping.id
                };
                let basis = if candidates.len() > 1 {
                    CatalogMatchBasis::ConflictingExternal
                } else if target != &mapping.id {
                    CatalogMatchBasis::External
                } else {
                    mapping.basis
                };
                let adopt = !mapping.adopted && index.adopted.contains(target);
                if target != &mapping.id || basis != mapping.basis || adopt {
                    tx.prepare_cached("UPDATE library_tag_mapping SET catalog_id=?3,basis=?4,name_provenance=CASE WHEN ?5 THEN 'catalog' ELSE name_provenance END WHERE library_id=?1 AND local_tag_id=?2")?
                      .execute(params![library_id, local.id, target, serde_json::to_string(&basis)?, adopt])?;
                    changed = true;
                }
                if candidates.len() <= 1 {
                    changed |= index.extend(&tx, &ns, target, &local.external)?;
                }
                continue;
            }
            let binding = dependency_bindings.get(local.id.as_str()).copied();
            let authoritative = binding.filter(|b| b.authoritative);
            let (id, basis) = if let Some(binding) = authoritative {
                let definition = &binding.definition;
                // The adapter validates the portable identity, including existing definitions.
                if let Some(existing) = index.definitions.get(&definition.id) {
                    definition
                        .validate()
                        .map_err(CatalogError::InvalidDefinition)?;
                    if existing.namespace != definition.namespace {
                        return Err(CatalogError::NamespaceMismatch);
                    }
                } else {
                    portable::import_definition(&tx, definition)?;
                    let tag = names::raw_tag(&tx, &definition.id)?;
                    for ext in &tag.external {
                        if ext.vocabulary == "danbooru" {
                            index
                                .externals
                                .entry(serde_json::to_string(&tag.namespace)?)
                                .or_default()
                                .entry(ext.name.clone())
                                .or_insert_with(|| tag.id.clone());
                        }
                    }
                    index.definitions.insert(tag.id.clone(), tag);
                }
                (definition.id.clone(), CatalogMatchBasis::Corrected)
            } else if candidates.len() == 1 {
                let id = candidates.into_iter().next().expect("one candidate");
                index.extend(&tx, &ns, &id, &local.external)?;
                (id, CatalogMatchBasis::External)
            } else {
                let conflict = candidates.len() > 1;
                let stable_id = binding
                    .filter(|_| !conflict)
                    .map(|b| b.definition.id.clone());
                let id = stable_id.unwrap_or_else(new_id);
                if let Some(tag) = index.definitions.get(&id) {
                    if tag.namespace != local.namespace {
                        return Err(CatalogError::NamespaceMismatch);
                    }
                } else {
                    let tag = local_definition(id.clone(), &local);
                    tx.prepare_cached("INSERT INTO catalog_tag(id,definition) VALUES (?1,?2)")?
                        .execute(params![id, serde_json::to_string(&tag)?])?;
                    index.definitions.insert(id.clone(), tag);
                    if !conflict {
                        index.extend(&tx, &ns, &id, &local.external)?;
                    }
                }
                (
                    id,
                    if conflict {
                        CatalogMatchBasis::ConflictingExternal
                    } else {
                        CatalogMatchBasis::Independent
                    },
                )
            };
            let adopted = authoritative.is_some()
                || index.adopted.contains(&id)
                || !index.legacy.contains(&local.id);
            tx.prepare_cached("INSERT INTO library_tag_mapping (library_id,local_tag_id,catalog_id,legacy,basis,name_provenance) VALUES (?1,?2,?3,?4,?5,?6)")?
                .execute(params![library_id, local.id, id, serde_json::to_string(&local)?, serde_json::to_string(&basis)?, if adopted {"catalog"} else {"pending"}])?;
            changed = true;
        }
        for id in &index.dirty {
            names::save_tag(&tx, &index.definitions[id])?;
        }
        changed |= merges::follow(&tx, library_id, &library.tag_merges()?)?;
        changed |= groups::migrate(&tx, library)?;
        changed |= approx::migrate(&tx, library, &vocabulary.personal_approx)?;
        if changed {
            tx.execute("UPDATE catalog_revision SET value=value+1", [])?;
        }
        // Bind the marker to the revision inspected under this write lock. A correction
        // committed by another instance after COMMIT must force a fresh synchronization.
        let synchronized_revision =
            tx.query_row("SELECT value FROM catalog_revision", [], |r| r.get(0))?;
        tx.commit()?;
        let inspection = if changed && let Some(table) = self.name_defaults.clone() {
            self.update_name_defaults(&table)?
        } else {
            self.inspect()?
        };
        // 修订号取自同步开始时的词表快照：同步期间词表又变了，下次读仍会重新同步。
        self.remember_synchronized(
            library,
            Synchronized {
                root: library.info().root.clone(),
                vocabulary: vocabulary_revision,
                catalog: synchronized_revision,
            },
        )?;
        self.full_synchronizations += 1;
        crate::diagnostics::took_if_slow(
            "统一标签目录：同步一个资料库",
            started,
            Some(inspection.tags.len()),
        );
        Ok(inspection)
    }

    /// 自上次同步这个资料库以来，它的词表与统一标签目录都没有变化。安全模式不是同步的输入
    /// （见 [`Library::catalog_vocabulary`]）。
    ///
    /// 上次同步记在目录数据库里（#337）：重启后第一次用到也不必整份重新核对。换了程序版本时
    /// 同步规则可能变了，仍重新同步一次。
    pub(super) fn is_synchronized(&mut self, library: &Library) -> Result<bool, CatalogError> {
        let library_id = &library.info().id;
        if !self.synchronized.contains_key(library_id) {
            let saved = self
                .conn
                .query_row(
                    "SELECT root,vocabulary,catalog FROM catalog_library_synchronized
                     WHERE library_id=?1 AND program=?2",
                    params![library_id, PROGRAM],
                    |row| {
                        Ok(Synchronized {
                            root: std::path::PathBuf::from(row.get::<_, String>(0)?),
                            vocabulary: row.get(1)?,
                            catalog: row.get(2)?,
                        })
                    },
                )
                .optional()?;
            let Some(saved) = saved else {
                return Ok(false);
            };
            self.synchronized.insert(library_id.clone(), saved);
        }
        let last = &self.synchronized[library_id];
        Ok(last.root == library.info().root
            && last.vocabulary == library.vocabulary_revision()?
            && last.catalog == self.revision()?)
    }

    fn remember_synchronized(
        &mut self,
        library: &Library,
        synchronized: Synchronized,
    ) -> Result<(), CatalogError> {
        self.conn.execute(
            "INSERT OR REPLACE INTO catalog_library_synchronized
             (library_id,root,vocabulary,catalog,program) VALUES (?1,?2,?3,?4,?5)",
            params![
                library.info().id,
                synchronized.root.to_string_lossy(),
                synchronized.vocabulary,
                synchronized.catalog,
                PROGRAM
            ],
        )?;
        self.synchronized
            .insert(library.info().id.clone(), synchronized);
        Ok(())
    }
}

/// 写下同步记录的程序版本（#337）：升级后同步规则可能变了，旧记录不算数。
const PROGRAM: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests;

fn new_id() -> String {
    uuid::Uuid::now_v7().simple().to_string()
}

fn local_definition(id: String, local: &VocabularyTag) -> CatalogTag {
    CatalogTag {
        id,
        namespace: local.namespace,
        names: local.names.clone(),
        default_names: Vec::new(),
        name_preferences: Vec::new(),
        aliases: local.aliases.clone(),
        external: Vec::new(),
        source_names: Vec::new(),
    }
}

pub(super) fn insert_tag(
    tx: &Transaction<'_>,
    local: &VocabularyTag,
) -> Result<String, CatalogError> {
    let mut tag = local_definition(new_id(), local);
    tx.execute(
        "INSERT INTO catalog_tag(id,definition) VALUES (?1,'{}')",
        [&tag.id],
    )?;
    let ns = serde_json::to_string(&tag.namespace)?;
    for name in &local.external {
        if tx.prepare_cached("INSERT OR IGNORE INTO catalog_external(namespace,vocabulary,name,catalog_id) VALUES (?1,'danbooru',?2,?3)")?
            .execute(params![ns,name,tag.id])? == 1 {
            tag.external.push(ExternalTagIdentity { vocabulary: "danbooru".into(), name: name.clone() });
        }
    }
    names::save_tag(tx, &tag)?;
    Ok(tag.id)
}

struct Mapping {
    id: String,
    basis: CatalogMatchBasis,
    legacy: VocabularyTag,
    adopted: bool,
    sources: Option<String>,
}

struct SyncIndex {
    mappings: HashMap<String, Mapping>,
    externals: HashMap<String, HashMap<String, String>>,
    legacy: HashSet<String>,
    adopted: HashSet<String>,
    definitions: HashMap<String, CatalogTag>,
    dirty: HashSet<String>,
}

impl SyncIndex {
    fn load(
        tx: &Transaction<'_>,
        library_id: &str,
        tags: &[VocabularyTag],
        bindings: &[crate::portable_tags::PortableTagBinding],
    ) -> Result<Self, CatalogError> {
        let mut ids: HashSet<String> = bindings.iter().map(|b| b.definition.id.clone()).collect();
        let mut mappings = HashMap::new();
        let mut stmt = tx.prepare("SELECT m.local_tag_id,m.catalog_id,m.basis,m.legacy,m.name_provenance='catalog',s.names
            FROM library_tag_mapping m LEFT JOIN library_tag_source_name s USING(library_id,local_tag_id)
            WHERE m.library_id=?1")?;
        let mut rows = stmt.query([library_id])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(1)?;
            ids.insert(id.clone());
            mappings.insert(
                row.get(0)?,
                Mapping {
                    id,
                    basis: serde_json::from_str(&row.get::<_, String>(2)?)?,
                    legacy: serde_json::from_str(&row.get::<_, String>(3)?)?,
                    adopted: row.get(4)?,
                    sources: row.get(5)?,
                },
            );
        }
        let mut keys = BTreeSet::new();
        for tag in tags {
            let ns = serde_json::to_string(&tag.namespace)?;
            keys.extend(tag.external.iter().map(|name| (ns.clone(), name)));
        }
        let mut externals: HashMap<String, HashMap<String, String>> = HashMap::new();
        let mut stmt = tx.prepare("SELECT e.namespace,e.name,e.catalog_id FROM json_each(?1) k
            JOIN catalog_external e ON e.namespace=json_extract(k.value,'$[0]') AND e.vocabulary='danbooru' AND e.name=json_extract(k.value,'$[1]')")?;
        let mut rows = stmt.query([serde_json::to_string(&keys)?])?;
        while let Some(row) = rows.next()? {
            let owner: String = row.get(2)?;
            ids.insert(owner.clone());
            externals
                .entry(row.get(0)?)
                .or_default()
                .insert(row.get(1)?, owner);
        }
        let ids = serde_json::to_string(&ids)?;
        let mut definitions = HashMap::new();
        let mut adopted = HashSet::new();
        let mut stmt = tx.prepare("SELECT t.definition, a.catalog_id IS NOT NULL FROM catalog_tag t
            LEFT JOIN catalog_name_adoption a ON a.catalog_id=t.id WHERE t.id IN (SELECT value FROM json_each(?1))")?;
        let mut rows = stmt.query([ids])?;
        while let Some(row) = rows.next()? {
            let tag: CatalogTag = serde_json::from_str(&row.get::<_, String>(0)?)?;
            if row.get(1)? {
                adopted.insert(tag.id.clone());
            }
            definitions.insert(tag.id.clone(), tag);
        }
        let legacy = tx
            .prepare("SELECT local_tag_id FROM catalog_legacy_tag WHERE library_id=?1")?
            .query_map([library_id], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        Ok(Self {
            mappings,
            externals,
            legacy,
            adopted,
            definitions,
            dirty: HashSet::new(),
        })
    }

    fn extend(
        &mut self,
        tx: &Transaction<'_>,
        ns: &str,
        id: &str,
        names: &[String],
    ) -> Result<bool, CatalogError> {
        let owners = self.externals.get_mut(ns).expect("local namespace");
        let tag = self
            .definitions
            .get_mut(id)
            .ok_or(CatalogError::UnknownTag)?;
        let mut changed = false;
        for name in names {
            if !owners.contains_key(name) {
                tx.prepare_cached("INSERT INTO catalog_external(namespace,vocabulary,name,catalog_id) VALUES (?1,'danbooru',?2,?3)")?
                    .execute(params![ns,name,id])?;
                owners.insert(name.clone(), id.to_owned());
                tag.external.push(ExternalTagIdentity {
                    vocabulary: "danbooru".into(),
                    name: name.clone(),
                });
                changed = true;
            }
        }
        if changed {
            tag.external.sort();
            self.dirty.insert(id.to_owned());
        }
        Ok(changed)
    }
}

/// beta1 把 Eagle 原文当作名称同步成了默认名称（#217）。资料库把它改为来源名称或别名后，
/// 从首次同步时抄来的默认名称里去掉，让默认名称回到翻译表。
fn drop_copied_source_names(
    index: &mut SyncIndex,
    catalog_id: &str,
    local: &VocabularyTag,
    legacy: &VocabularyTag,
) -> Result<bool, CatalogError> {
    let moved = legacy
        .names
        .iter()
        .filter(|name| {
            // 只认 Eagle 原文的去处：本库的来源名称，或与外部名称写法相同的不分语言别名。
            !local.names.contains(name)
                && (local.source_names.iter().any(|s| s.name == name.name)
                    || local.aliases.iter().any(|a| {
                        a.name == name.name
                            && a.lang.is_none()
                            && local
                                .external
                                .iter()
                                .any(|e| crate::library::same_spelling(e, &a.name))
                    }))
        })
        .collect::<Vec<_>>();
    if moved.is_empty() {
        return Ok(false);
    }
    let tag = index
        .definitions
        .get_mut(catalog_id)
        .ok_or(CatalogError::UnknownTag)?;
    let before = tag.names.len();
    tag.names.retain(|name| !moved.contains(&name));
    if tag.names.len() == before {
        return Ok(false);
    }
    index.dirty.insert(catalog_id.to_owned());
    Ok(true)
}

/// 记下库内标签现在的来源名称；有变化时返回真。
fn record_source_names(
    tx: &Transaction<'_>,
    library_id: &str,
    local: &VocabularyTag,
    old: Option<&str>,
) -> Result<bool, CatalogError> {
    let names = serde_json::to_string(&local.source_names)?;
    if old == Some(names.as_str()) || (old.is_none() && local.source_names.is_empty()) {
        return Ok(false);
    }
    tx.prepare_cached("INSERT INTO library_tag_source_name (library_id,local_tag_id,names) VALUES (?1,?2,?3) ON CONFLICT(library_id,local_tag_id) DO UPDATE SET names=excluded.names")?.execute(params![library_id, local.id, names])?;
    Ok(true)
}
