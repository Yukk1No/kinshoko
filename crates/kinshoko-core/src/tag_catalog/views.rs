//! 按统一标签目录显示一份资料库的词表与一张图的标签。

use super::*;
use crate::search::fast_hash::{FastHasher, FastMap};

impl CatalogInspection {
    /// A compatibility view: local IDs/primary labels remain usable for Library actions;
    /// the corrected shared definition supplies additional search words and external mappings.
    pub fn search_vocabulary(&self, library_id: &str, vocabulary: &Vocabulary) -> Vocabulary {
        let mappings = self
            .mappings
            .iter()
            .filter(|m| m.library_id == library_id)
            .map(|m| (m.local_tag_id.as_str(), m))
            .collect::<FastMap<_, _>>();
        let definitions = self
            .tags
            .iter()
            .map(|tag| (tag.id.as_str(), tag))
            .collect::<FastMap<_, _>>();
        let mut view = vocabulary.clone();
        for local in &mut view.tags {
            let Some(mapping) = mappings.get(local.id.as_str()) else {
                continue;
            };
            let Some(shared) = definitions.get(mapping.catalog_id.as_str()) else {
                continue;
            };
            // 单库内：名称偏好 > 本库来源名称 > 默认名称（ADR-0012）。来源名称也都能查到。
            if mapping.name_provenance == TagNameProvenance::Catalog {
                local.names = crate::library::compose_names(
                    &shared.default_names,
                    &local.source_names,
                    &shared.name_preferences,
                );
                local.aliases = shared.aliases.clone();
            } else {
                local.names = crate::library::compose_names(&local.names, &local.source_names, &[]);
            }
            let mut aliases = Aliases::new(&mut local.aliases);
            for source in std::mem::take(&mut local.source_names) {
                // 未注明语言的来源名称是不分语言的叫法。
                let lang = (source.lang != crate::library::UND).then_some(source.lang);
                aliases.add(source.name, lang);
            }
            for alias in &shared.aliases {
                aliases.add_ref(&alias.name, alias.lang.as_deref());
            }
            for name in &shared.names {
                aliases.add_ref(&name.name, Some(&name.lang));
            }
            local.external = shared
                .external
                .iter()
                .filter(|e| e.vocabulary == "danbooru")
                .map(|e| e.name.clone())
                .collect();
        }
        view
    }
}

/// 往标签的别名表里补别名，已有的不重复加，次序不变。每个标签通常只有几条别名，逐条比较最快；
/// 条数多时改按散列查，不退化成平方复杂度（#147 S25）。只在要加进去时才复制文字。
struct Aliases<'a> {
    list: &'a mut Vec<TagAlias>,
    /// 名称与语言的散列 → 第一条这样的别名的位置；条数超过 [`Self::LINEAR`] 时才建。
    index: Option<FastMap<u64, usize>>,
}

impl<'a> Aliases<'a> {
    const LINEAR: usize = 16;

    fn new(list: &'a mut Vec<TagAlias>) -> Self {
        Self { list, index: None }
    }

    fn add(&mut self, name: String, lang: Option<String>) {
        if !self.contains(&name, lang.as_deref()) {
            self.push(TagAlias { name, lang });
        }
    }

    fn add_ref(&mut self, name: &str, lang: Option<&str>) {
        if !self.contains(name, lang) {
            self.push(TagAlias {
                name: name.to_owned(),
                lang: lang.map(str::to_owned),
            });
        }
    }

    fn contains(&mut self, name: &str, lang: Option<&str>) -> bool {
        let same = |alias: &TagAlias| alias.name == name && alias.lang.as_deref() == lang;
        if self.list.len() <= Self::LINEAR {
            return self.list.iter().any(same);
        }
        let list = &*self.list;
        let index = self.index.get_or_insert_with(|| {
            let mut index = FastMap::default();
            for (at, alias) in list.iter().enumerate() {
                index
                    .entry(alias_key(&alias.name, alias.lang.as_deref()))
                    .or_insert(at);
            }
            index
        });
        match index.get(&alias_key(name, lang)) {
            None => false,
            Some(&at) if same(&list[at]) => true,
            // 散列相同而内容不同：逐条比较，不会把没有的当成有。
            Some(_) => list.iter().any(same),
        }
    }

    fn push(&mut self, alias: TagAlias) {
        if let Some(index) = &mut self.index {
            index
                .entry(alias_key(&alias.name, alias.lang.as_deref()))
                .or_insert(self.list.len());
        }
        self.list.push(alias);
    }
}

fn alias_key(name: &str, lang: Option<&str>) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut hasher = FastHasher::default();
    name.hash(&mut hasher);
    lang.hash(&mut hasher);
    hasher.finish()
}

impl TagCatalog {
    /// Identity inspection for effective and rejected image tags; manual actions continue to use
    /// each local ID and its original display label.
    pub fn image_tags(
        &mut self,
        library: &Library,
        image_id: &str,
        lang: &str,
    ) -> Result<CatalogImageTags, CatalogError> {
        self.resolved_image_tags(library, image_id, lang, true)
    }

    pub(crate) fn resolved_image_tags(
        &mut self,
        library: &Library,
        image_id: &str,
        lang: &str,
        collapse: bool,
    ) -> Result<CatalogImageTags, CatalogError> {
        // 选中一张图就读一次（#158）：词表与目录都没变时只查这张图自己的标签对应。
        if !self.is_synchronized(library)? {
            self.synchronize_definitions(library)?;
        }
        let mut effective = library.effective_image_tags(image_id, lang)?;
        let image = &mut effective.image;
        let library_id = &library.info().id;
        let mut mapping = self.conn.prepare_cached(
            "SELECT m.catalog_id,m.name_provenance,coalesce(s.names,'[]'),m.basis FROM library_tag_mapping m
             LEFT JOIN library_tag_source_name s ON s.library_id=m.library_id AND s.local_tag_id=m.local_tag_id
             WHERE m.library_id=?1 AND m.local_tag_id=?2",
        )?;
        let mut definition = self
            .conn
            .prepare_cached("SELECT definition FROM catalog_tag WHERE id=?1")?;
        let mut identities = Vec::new();
        for label in image
            .tags
            .iter_mut()
            .map(|t| &mut t.tag)
            .chain(image.rejected.iter_mut())
        {
            let Some((catalog_id, provenance, sources, basis)) = mapping
                .query_row(params![library_id, label.id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, String>(3)?,
                    ))
                })
                .optional()?
            else {
                continue;
            };
            if matches!(
                serde_json::from_str::<CatalogMatchBasis>(&basis)?,
                CatalogMatchBasis::Corrected | CatalogMatchBasis::ConflictingExternal
            ) {
                effective.owners.remove(&label.id);
            }
            let sources: Vec<LocalizedName> = serde_json::from_str(&sources)?;
            let Some(text) = definition
                .query_row([&catalog_id], |row| row.get::<_, String>(0))
                .optional()?
            else {
                continue;
            };
            let mut shared: CatalogTag = serde_json::from_str(&text)?;
            names::resolve(&self.conn, &mut shared)?;
            let external = shared
                .external
                .iter()
                .map(|e| e.name.clone())
                .collect::<Vec<_>>();
            if provenance == "catalog" {
                *label = crate::library::display_label(
                    &label.id,
                    shared.namespace,
                    &crate::library::compose_names(
                        &shared.default_names,
                        &sources,
                        &shared.name_preferences,
                    ),
                    &external,
                    lang,
                );
            }
            identities.push(ResolvedTagIdentity {
                local_tag_id: label.id.clone(),
                catalog_id: shared.id.clone(),
                tag: crate::library::display_label(
                    &shared.id,
                    shared.namespace,
                    &shared.names,
                    &external,
                    lang,
                ),
            });
        }
        if !collapse {
            return Ok(CatalogImageTags {
                image: effective.image,
                identities,
            });
        }
        let mut image = effective.collapse();
        let shared = identities
            .iter()
            .map(|i| (i.local_tag_id.as_str(), i.catalog_id.as_str()))
            .collect::<FastMap<_, _>>();
        crate::library::collapse_by(&mut image.tags, |entry| {
            shared.get(entry.tag.id.as_str()).copied()
        });
        Ok(CatalogImageTags { image, identities })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alias(name: &str, lang: Option<&str>) -> TagAlias {
        TagAlias {
            name: name.into(),
            lang: lang.map(Into::into),
        }
    }

    #[test]
    fn many_aliases_keep_their_order_and_skip_repeats() {
        let mut list: Vec<_> = (0..20).map(|i| alias(&format!("a{i}"), None)).collect();
        let mut aliases = Aliases::new(&mut list);
        aliases.add_ref("a3", None);
        aliases.add_ref("a3", Some("en"));
        aliases.add("new".into(), None);
        aliases.add_ref("new", None);
        aliases.add_ref("a19", None);
        aliases.add_ref("a3", Some("en"));
        assert_eq!(list[20..], [alias("a3", Some("en")), alias("new", None)]);
    }
}
