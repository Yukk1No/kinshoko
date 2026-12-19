//! Derived aliases for browsing. Neither the catalog nor saved conditions are rewritten.
use super::*;
use crate::library::TranslationIndex;
use crate::tag_catalog::CatalogMatchBasis;
use std::sync::Arc;

pub(in crate::workspace) fn project_catalog(
    original: &Arc<CatalogInspection>,
    providers: &[Arc<Provider>],
    readers: &BTreeMap<String, Arc<crate::Library>>,
) -> Result<Arc<CatalogInspection>, CatalogError> {
    let index = TranslationIndex::bundled();
    let mut projected = original.clone();
    let mut positions = FastMap::default();
    for (i, m) in original.mappings.iter().enumerate() {
        positions.insert((&m.library_id, &m.local_tag_id), i);
    }
    for provider in providers {
        let library = &provider.registration.library.id;
        let Some(vocabulary) = &provider.vocabulary else {
            continue;
        };
        let mut groups = FastMap::<_, Vec<_>>::default();
        for tag in &vocabulary.tags {
            if !provider.images.tags().used(&tag.id) {
                continue;
            }
            let Some(&pos) = positions.get(&(library, &tag.id)) else {
                continue;
            };
            let m = &original.mappings[pos];
            if matches!(
                m.basis,
                CatalogMatchBasis::Corrected | CatalogMatchBasis::ConflictingExternal
            ) {
                continue;
            }
            let names = if tag.source_names.is_empty() {
                &tag.names
            } else {
                &tag.source_names
            };
            if let Some(owner) = index.automatic_owner(tag.namespace, &tag.external, names) {
                groups
                    .entry(owner)
                    .or_default()
                    .push((tag.external.is_empty(), &tag.id, pos));
            }
        }
        groups.retain(|_, v| v.len() > 1);
        if groups.is_empty() {
            continue;
        }
        let protected = readers
            .get(library)
            .ok_or(Error::CursorExpired)?
            .protected_tags((provider.list, provider.revision))?;
        for group in groups.values_mut() {
            group.retain(|(_, id, _)| !protected.contains(*id));
            group.sort_unstable();
            let Some(((_, _, first), others)) = group.split_first() else {
                continue;
            };
            let target = &original.mappings[*first].catalog_id;
            for (_, _, pos) in others {
                if original.mappings[*pos].catalog_id != *target {
                    Arc::make_mut(&mut projected).mappings[*pos]
                        .catalog_id
                        .clone_from(target);
                }
            }
        }
    }
    Ok(projected)
}

impl Snapshot {
    pub(in crate::workspace) fn query_catalog(&self, safe: bool) -> &CatalogInspection {
        if Arc::ptr_eq(&self.catalog, &self.projected) || !safe {
            return &self.projected;
        }
        self.safe_projected.get_or_init(|| {
            let visible = visible_mappings(self, true);
            let mut result = self.projected.clone();
            let visible_targets = self
                .catalog
                .mappings
                .iter()
                .filter(|m| visible.contains(&(m.library_id.as_str(), m.local_tag_id.as_str())))
                .map(|m| (&m.library_id, &m.catalog_id))
                .collect::<BTreeSet<_>>();
            for (i, (raw, m)) in self
                .catalog
                .mappings
                .iter()
                .zip(&self.projected.mappings)
                .enumerate()
            {
                if raw.catalog_id != m.catalog_id
                    && !visible_targets.contains(&(&m.library_id, &m.catalog_id))
                {
                    Arc::make_mut(&mut result).mappings[i]
                        .catalog_id
                        .clone_from(&raw.catalog_id);
                }
            }
            result
        })
    }

    /// Keep the original local IDs for previously saved conditions as well.
    pub(in crate::workspace) fn conditions_for(
        &self,
        tree: &ConditionTree,
        library: &str,
        safe: bool,
    ) -> ConditionTree {
        local_tree(tree, &self.catalog, self.query_catalog(safe), library)
    }
}
