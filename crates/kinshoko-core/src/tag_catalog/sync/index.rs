//! 同步一个资料库时用到的目录现状：库内标签对应、外部名称归属与涉及的统一标签。
//!
//! 没有变化的重新核对占大多数（#147 S25）：定义与首次同步时的定义都先不解析，
//! 真要改写或比对时才读出。

use super::*;
use std::collections::{HashMap, HashSet};

pub(super) struct Mapping {
    pub(super) id: String,
    pub(super) basis: CatalogMatchBasis,
    /// 首次同步时的定义（JSON），只在要比对来源名称时才解析。
    pub(super) legacy: String,
    pub(super) adopted: bool,
    pub(super) sources: Option<String>,
}

pub(super) struct SyncIndex {
    pub(super) mappings: HashMap<String, Mapping>,
    pub(super) externals: HashMap<String, HashMap<String, String>>,
    /// 首次登记时已有的库内标签；只有新建对应时才需要，用到时才读。
    legacy: Option<HashSet<String>>,
    pub(super) adopted: HashSet<String>,
    /// 涉及的统一标签；`None` 是还没读出定义，大多数标签只需要知道它在。
    definitions: HashMap<String, Option<CatalogTag>>,
    pub(super) dirty: HashSet<String>,
    namespaces: HashMap<TagNamespace, String>,
}

impl SyncIndex {
    pub(super) fn load(
        tx: &Transaction<'_>,
        library_id: &str,
        tags: &[VocabularyTag],
        bindings: &[crate::portable_tags::PortableTagBinding],
    ) -> Result<Self, CatalogError> {
        let mut index = Self {
            mappings: HashMap::new(),
            externals: HashMap::new(),
            legacy: None,
            adopted: HashSet::new(),
            definitions: HashMap::new(),
            dirty: HashSet::new(),
            namespaces: HashMap::new(),
        };
        let mut ids: HashSet<String> = bindings.iter().map(|b| b.definition.id.clone()).collect();
        let mut stmt = tx.prepare_cached("SELECT m.local_tag_id,m.catalog_id,m.basis,m.legacy,m.name_provenance='catalog',s.names
            FROM library_tag_mapping m LEFT JOIN library_tag_source_name s USING(library_id,local_tag_id)
            WHERE m.library_id=?1")?;
        let mut rows = stmt.query([library_id])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(1)?;
            ids.insert(id.clone());
            index.mappings.insert(
                row.get(0)?,
                Mapping {
                    id,
                    basis: serde_json::from_str(&row.get::<_, String>(2)?)?,
                    legacy: row.get(3)?,
                    adopted: row.get(4)?,
                    sources: row.get(5)?,
                },
            );
        }
        for tag in tags {
            if !index.namespaces.contains_key(&tag.namespace) {
                let ns = index.namespace(tag.namespace)?;
                index.externals.entry(ns).or_default();
            }
        }
        let keys = tags
            .iter()
            .flat_map(|tag| {
                let ns = index.namespaces[&tag.namespace].as_str();
                tag.external.iter().map(move |name| (ns, name))
            })
            .collect::<Vec<_>>();
        let mut stmt = tx.prepare_cached("SELECT e.namespace,e.name,e.catalog_id FROM json_each(?1) k
            CROSS JOIN catalog_external e ON e.namespace=json_extract(k.value,'$[0]') AND e.vocabulary='danbooru' AND e.name=json_extract(k.value,'$[1]')")?;
        let mut rows = stmt.query([serde_json::to_string(&keys)?])?;
        while let Some(row) = rows.next()? {
            let owner: String = row.get(2)?;
            ids.insert(owner.clone());
            index
                .externals
                .entry(row.get(0)?)
                .or_default()
                .insert(row.get(1)?, owner);
        }
        let mut stmt = tx.prepare_cached("SELECT t.id, a.catalog_id IS NOT NULL FROM catalog_tag t
            LEFT JOIN catalog_name_adoption a ON a.catalog_id=t.id WHERE t.id IN (SELECT value FROM json_each(?1))")?;
        let mut rows = stmt.query([serde_json::to_string(&ids)?])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            if row.get(1)? {
                index.adopted.insert(id.clone());
            }
            index.definitions.insert(id, None);
        }
        Ok(index)
    }

    /// 命名空间在外部名称表里的写法；每种只序列化一次。
    pub(super) fn namespace(&mut self, namespace: TagNamespace) -> Result<String, CatalogError> {
        if let Some(text) = self.namespaces.get(&namespace) {
            return Ok(text.clone());
        }
        let text = serde_json::to_string(&namespace)?;
        self.namespaces.insert(namespace, text.clone());
        Ok(text)
    }

    pub(super) fn contains(&self, id: &str) -> bool {
        self.definitions.contains_key(id)
    }

    /// 已在目录里的统一标签的定义，第一次用到时读出。
    pub(super) fn tag(
        &mut self,
        tx: &Transaction<'_>,
        id: &str,
    ) -> Result<&mut CatalogTag, CatalogError> {
        let slot = self
            .definitions
            .get_mut(id)
            .ok_or(CatalogError::UnknownTag)?;
        if slot.is_none() {
            *slot = Some(names::raw_tag(tx, id)?);
        }
        slot.as_mut().ok_or(CatalogError::UnknownTag)
    }

    pub(super) fn insert(&mut self, tag: CatalogTag) {
        self.definitions.insert(tag.id.clone(), Some(tag));
    }

    /// 改过、要写回的定义。
    pub(super) fn changed(&self) -> impl Iterator<Item = &CatalogTag> {
        self.dirty
            .iter()
            .filter_map(|id| self.definitions.get(id).and_then(Option::as_ref))
    }

    /// 这个库内标签在首次登记时就已存在。
    pub(super) fn is_legacy(
        &mut self,
        tx: &Transaction<'_>,
        library_id: &str,
        local_tag_id: &str,
    ) -> Result<bool, CatalogError> {
        if self.legacy.is_none() {
            let ids = tx
                .prepare_cached("SELECT local_tag_id FROM catalog_legacy_tag WHERE library_id=?1")?
                .query_map([library_id], |row| row.get(0))?
                .collect::<Result<_, _>>()?;
            self.legacy = Some(ids);
        }
        Ok(self
            .legacy
            .as_ref()
            .is_some_and(|ids| ids.contains(local_tag_id)))
    }

    /// 还没有归属的外部名称，按出现次序，去掉重复。
    pub(super) fn unclaimed<'a>(&self, ns: &str, names: &'a [String]) -> Vec<&'a String> {
        let owners = self.externals.get(ns);
        let mut seen = HashSet::new();
        names
            .iter()
            .filter(|name| owners.is_none_or(|owners| !owners.contains_key(*name)))
            .filter(|name| seen.insert(*name))
            .collect()
    }

    /// 把外部名称记到统一标签 `id` 名下；只写对应表，不改定义。
    pub(super) fn claim(
        &mut self,
        tx: &Transaction<'_>,
        ns: &str,
        id: &str,
        names: &[&String],
    ) -> Result<(), CatalogError> {
        let owners = self.externals.entry(ns.to_owned()).or_default();
        for name in names {
            tx.prepare_cached("INSERT INTO catalog_external(namespace,vocabulary,name,catalog_id) VALUES (?1,'danbooru',?2,?3)")?
                .execute(params![ns, name, id])?;
            owners.insert((*name).clone(), id.to_owned());
        }
        Ok(())
    }

    pub(super) fn extend(
        &mut self,
        tx: &Transaction<'_>,
        ns: &str,
        id: &str,
        names: &[String],
    ) -> Result<bool, CatalogError> {
        if !self.contains(id) {
            return Err(CatalogError::UnknownTag);
        }
        let added = self.unclaimed(ns, names);
        if added.is_empty() {
            return Ok(false);
        }
        self.claim(tx, ns, id, &added)?;
        let tag = self.tag(tx, id)?;
        tag.external
            .extend(added.into_iter().map(|name| ExternalTagIdentity {
                vocabulary: "danbooru".into(),
                name: name.clone(),
            }));
        tag.external.sort();
        self.dirty.insert(id.to_owned());
        Ok(true)
    }
}

/// beta1 把 Eagle 原文当作名称同步成了默认名称（#217）。资料库把它改为来源名称或别名后，
/// 从首次同步时抄来的默认名称里去掉，让默认名称回到翻译表。
pub(super) fn drop_copied_source_names(
    index: &mut SyncIndex,
    tx: &Transaction<'_>,
    catalog_id: &str,
    local: &VocabularyTag,
    legacy: &str,
) -> Result<bool, CatalogError> {
    // 本库没有来源名称也没有别名时，原文无处可去，不必解析首次同步时的定义。
    if local.source_names.is_empty() && local.aliases.is_empty() {
        return Ok(false);
    }
    let legacy: VocabularyTag = serde_json::from_str(legacy)?;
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
    let tag = index.tag(tx, catalog_id)?;
    let before = tag.names.len();
    tag.names.retain(|name| !moved.contains(&name));
    if tag.names.len() == before {
        return Ok(false);
    }
    index.dirty.insert(catalog_id.to_owned());
    Ok(true)
}
