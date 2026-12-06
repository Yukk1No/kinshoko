//! 把资料库的标签同步进统一标签目录：建立或纠正库内标签对应，记下来源名称。

use super::*;
use std::collections::HashMap;

use index::{SyncIndex, drop_copied_source_names};

impl TagCatalog {
    /// Attach every local definition, whatever the handle's safe mode. Repeated attachment retains
    /// explicit corrections and the original names awaiting migration. A matching name or alias is
    /// never evidence of identity.
    ///
    /// 自上次同步以来词表与目录都没变时不再逐个标签核对，直接读出目录（#335）。
    pub fn synchronize(&mut self, library: &Library) -> Result<CatalogInspection, CatalogError> {
        self.synchronize_definitions(library)?;
        self.inspect()
    }

    pub(crate) fn synchronize_definitions(
        &mut self,
        library: &Library,
    ) -> Result<(), CatalogError> {
        let input_revision = library.catalog_input_revision()?;
        if self.matches_input(library, input_revision)? {
            return Ok(());
        }
        let started = std::time::Instant::now();
        // 不按安全模式过滤（#335）：同步写下的对应关系与视角无关，开着安全模式的可写句柄与总是
        // 不过滤的只读句柄（`ImageGate`）共用一次同步。被藏起的标签由各入口按自己的视角投影掉。
        let vocabulary = library.catalog_vocabulary()?;
        let tag_count = vocabulary.tags.len();
        let dependencies = library.tag_definition_dependencies()?;
        let dependency_bindings = dependencies
            .iter()
            .map(|b| (b.local_tag_id.as_str(), b))
            .collect::<HashMap<_, _>>();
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
            // 一条语句记下登记时已有的全部库内标签，不逐个插入（#147 S25）。
            let existing = serde_json::to_string(&library.catalog_existing_tag_ids()?)?;
            tx.execute(
                "INSERT OR IGNORE INTO catalog_legacy_tag (library_id,local_tag_id)
                 SELECT ?1,value FROM json_each(?2)",
                params![library_id, existing],
            )?;
            tx.execute(
                "INSERT INTO catalog_library_enrollment (library_id) VALUES (?1)",
                [library_id],
            )?;
        }
        let mut index = SyncIndex::load(&tx, library_id, &vocabulary.tags, &dependencies)?;
        let mut changed = false;
        for local in &vocabulary.tags {
            let existing = index.mappings.remove(&local.id);
            changed |= record_source_names(
                &tx,
                library_id,
                local,
                existing.as_ref().and_then(|m| m.sources.as_deref()),
            )?;
            if let Some(mapping) = &existing {
                changed |=
                    drop_copied_source_names(&mut index, &tx, &mapping.id, local, &mapping.legacy)?;
                if mapping.basis == CatalogMatchBasis::Corrected {
                    continue;
                }
            }
            let ns = index.namespace(local.namespace)?;
            let candidates: BTreeSet<_> = match index.externals.get(&ns) {
                Some(owners) => local
                    .external
                    .iter()
                    .filter_map(|e| owners.get(e).cloned())
                    .collect(),
                None => BTreeSet::new(),
            };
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
                // Preserve existing definitions when importing a stable ID.
                if index.contains(&definition.id) {
                    definition
                        .validate()
                        .map_err(CatalogError::InvalidDefinition)?;
                    if index.tag(&tx, &definition.id)?.namespace != definition.namespace {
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
                    index.insert(tag);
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
                if index.contains(&id) {
                    if index.tag(&tx, &id)?.namespace != local.namespace {
                        return Err(CatalogError::NamespaceMismatch);
                    }
                } else {
                    // 新标签的外部名称随定义一次写下，不必插入后再整份改写一遍（#147 S25）。
                    let claimed = if conflict {
                        Vec::new()
                    } else {
                        index.unclaimed(&ns, &local.external)
                    };
                    let mut tag = local_definition(id.clone(), local);
                    tag.external = claimed
                        .iter()
                        .map(|name| ExternalTagIdentity {
                            vocabulary: "danbooru".into(),
                            name: (*name).clone(),
                        })
                        .collect();
                    tag.external.sort();
                    tx.prepare_cached("INSERT INTO catalog_tag(id,definition) VALUES (?1,?2)")?
                        .execute(params![id, serde_json::to_string(&tag)?])?;
                    index.insert(tag);
                    index.claim(&tx, &ns, &id, &claimed)?;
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
                || !index.is_legacy(&tx, library_id, &local.id)?;
            tx.prepare_cached("INSERT INTO library_tag_mapping (library_id,local_tag_id,catalog_id,legacy,basis,name_provenance) VALUES (?1,?2,?3,?4,?5,?6)")?
                .execute(params![library_id, local.id, id, serde_json::to_string(local)?, serde_json::to_string(&basis)?, if adopted {"catalog"} else {"pending"}])?;
            changed = true;
        }
        for tag in index.changed() {
            names::save_tag(&tx, tag)?;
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
        if changed && let Some(table) = self.name_defaults.clone() {
            self.update_name_defaults(&table)?;
        }
        // 修订号取自同步开始时的词表快照：同步期间词表又变了，下次读仍会重新同步。
        self.remember_synchronized(
            library,
            Synchronized {
                root: library.info().root.clone(),
                vocabulary: input_revision,
                catalog: synchronized_revision,
            },
        )?;
        self.full_synchronizations += 1;
        crate::diagnostics::took_if_slow("统一标签目录：同步一个资料库", started, Some(tag_count));
        Ok(())
    }
}

mod index;
mod revision;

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

/// 记下库内标签现在的来源名称；有变化时返回真。
fn record_source_names(
    tx: &Transaction<'_>,
    library_id: &str,
    local: &VocabularyTag,
    old: Option<&str>,
) -> Result<bool, CatalogError> {
    // 从没有来源名称、现在也没有：不必序列化比对（#147 S25）。
    if old.is_none() && local.source_names.is_empty() {
        return Ok(false);
    }
    let names = serde_json::to_string(&local.source_names)?;
    if old == Some(names.as_str()) {
        return Ok(false);
    }
    tx.prepare_cached("INSERT INTO library_tag_source_name (library_id,local_tag_id,names) VALUES (?1,?2,?3) ON CONFLICT(library_id,local_tag_id) DO UPDATE SET names=excluded.names")?.execute(params![library_id, local.id, names])?;
    Ok(true)
}
