use super::*;

impl CatalogInspection {
    /// Only the definitions needed to warn while editing a local tag's names.
    pub fn name_conflict_tags(
        &self,
        library_id: &str,
        local_tag_id: &str,
    ) -> Result<Vec<CatalogTag>, CatalogError> {
        let mapping = self
            .mappings
            .iter()
            .find(|m| m.library_id == library_id && m.local_tag_id == local_tag_id)
            .ok_or(CatalogError::UnknownMapping)?;
        let tag = self
            .tags
            .iter()
            .find(|t| t.id == mapping.catalog_id)
            .ok_or(CatalogError::UnknownTag)?;
        Ok(self
            .tags
            .iter()
            .filter(|other| other.id != tag.id && other.namespace == tag.namespace)
            .map(|other| {
                let mut other = other.clone();
                for mapping in self.mappings.iter().filter(|mapping| {
                    mapping.catalog_id == other.id
                        && mapping.name_provenance == TagNameProvenance::Pending
                }) {
                    for alias in mapping.legacy.aliases.iter().cloned().chain(
                        mapping.legacy.names.iter().map(|name| TagAlias {
                            name: name.name.clone(),
                            lang: Some(name.lang.clone()),
                        }),
                    ) {
                        if !other.aliases.contains(&alias) {
                            other.aliases.push(alias);
                        }
                    }
                }
                other
            })
            .collect())
    }

    /// Resolve a visible provider label without changing its local ID or namespace.
    pub fn display_label(&self, library_id: &str, label: &TagLabel, lang: &str) -> TagLabel {
        let Some(mapping) = self.mappings.iter().find(|mapping| {
            mapping.library_id == library_id
                && mapping.local_tag_id == label.id
                && mapping.name_provenance == TagNameProvenance::Catalog
        }) else {
            return label.clone();
        };
        let Some(tag) = self.tags.iter().find(|tag| tag.id == mapping.catalog_id) else {
            return label.clone();
        };
        let external = tag
            .external
            .iter()
            .map(|external| external.name.clone())
            .collect::<Vec<_>>();
        // 单库内：名称偏好 > 本库来源名称 > 默认名称（ADR-0012）。
        let names = crate::library::compose_names(
            &tag.default_names,
            &mapping.source_names,
            &tag.name_preferences,
        );
        crate::library::display_label(&label.id, tag.namespace, &names, &external, lang)
    }
}
