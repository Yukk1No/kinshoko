//! Reusable portable-definition adapter. Content import never edits existing app settings.
use super::*;
use crate::portable_tags::PortableTagDefinition;

pub(crate) fn content_definition(tag: &CatalogTag) -> PortableTagDefinition {
    PortableTagDefinition {
        id: tag.id.clone(),
        namespace: tag.namespace,
        default_names: tag.default_names.clone(),
        aliases: tag.aliases.clone(),
        external: tag.external.clone(),
    }
}

pub(super) fn import_definition(
    tx: &Transaction<'_>,
    definition: &PortableTagDefinition,
) -> Result<(), CatalogError> {
    definition
        .validate()
        .map_err(CatalogError::InvalidDefinition)?;
    if let Some(raw) = tx
        .query_row(
            "SELECT definition FROM catalog_tag WHERE id=?1",
            [&definition.id],
            |r| r.get::<_, String>(0),
        )
        .optional()?
    {
        let existing: CatalogTag = serde_json::from_str(&raw)?;
        if existing.namespace != definition.namespace {
            return Err(CatalogError::NamespaceMismatch);
        }
        // Existing defaults, alias deletions, preferences and personal rules have priority.
        return Ok(());
    }
    let tag = CatalogTag {
        id: definition.id.clone(),
        namespace: definition.namespace,
        names: definition.default_names.clone(),
        default_names: Vec::new(),
        name_preferences: Vec::new(),
        aliases: definition.aliases.clone(),
        external: definition.external.clone(),
        source_names: Vec::new(),
    };
    tx.execute(
        "INSERT INTO catalog_tag(id,definition) VALUES (?1,?2)",
        params![tag.id, serde_json::to_string(&tag)?],
    )?;
    let namespace = serde_json::to_string(&tag.namespace)?;
    for external in &tag.external {
        // An external collision does not merge two already explicit stable identities.
        tx.execute("INSERT OR IGNORE INTO catalog_external(namespace,vocabulary,name,catalog_id) VALUES (?1,?2,?3,?4)",params![namespace,external.vocabulary,external.name,tag.id])?;
    }
    Ok(())
}

impl TagCatalog {
    /// Check stable content identities against the destination app before writing any content.
    /// Same names/aliases/external values are allowed; a stable ID with another namespace is not.
    pub fn validate_content_dependencies(
        &self,
        definitions: &[PortableTagDefinition],
    ) -> Result<(), CatalogError> {
        self.inspect()?.validate_content_dependencies(definitions)
    }
}

impl CatalogInspection {
    /// Validate a content dependency batch without changing any target program setting.
    pub fn validate_content_dependencies(
        &self,
        definitions: &[PortableTagDefinition],
    ) -> Result<(), CatalogError> {
        let existing_tags = self
            .tags
            .iter()
            .map(|tag| (&tag.id, tag))
            .collect::<std::collections::HashMap<_, _>>();
        let mut identities = std::collections::BTreeMap::new();
        for definition in definitions {
            definition
                .validate()
                .map_err(CatalogError::InvalidDefinition)?;
            if let Some(prior) = identities.insert(&definition.id, definition)
                && prior != definition
            {
                return Err(CatalogError::ConflictingDefinitions);
            }
            if let Some(existing) = existing_tags.get(&definition.id)
                && existing.namespace != definition.namespace
            {
                return Err(CatalogError::NamespaceMismatch);
            }
        }
        Ok(())
    }
    /// Current pure definitions for a fixed content snapshot. Raw sealed dependencies stay intact.
    pub(crate) fn content_bindings(
        &self,
        library_id: &str,
        dependencies: Vec<crate::portable_tags::PortableTagBinding>,
    ) -> Result<Vec<crate::portable_tags::PortableTagBinding>, CatalogError> {
        let definitions = self
            .tags
            .iter()
            .map(|tag| (tag.id.as_str(), content_definition(tag)))
            .collect::<std::collections::BTreeMap<_, _>>();
        let mut bindings = dependencies
            .into_iter()
            .map(|mut binding| {
                if binding.authoritative
                    && let Some(definition) = definitions.get(binding.definition.id.as_str())
                {
                    binding.definition = definition.clone();
                }
                (binding.local_tag_id.clone(), binding)
            })
            .collect::<std::collections::BTreeMap<_, _>>();
        for mapping in self
            .mappings
            .iter()
            .filter(|mapping| mapping.library_id == library_id)
        {
            bindings.insert(
                mapping.local_tag_id.clone(),
                crate::portable_tags::PortableTagBinding {
                    local_tag_id: mapping.local_tag_id.clone(),
                    definition: definitions
                        .get(mapping.catalog_id.as_str())
                        .ok_or(CatalogError::UnknownTag)?
                        .clone(),
                    authoritative: true,
                },
            );
        }
        Ok(bindings.into_values().collect())
    }

    /// Replace provider-local snapshot labels with the current portable content definitions.
    /// Uses the complete catalog, never a UI-filtered view or resolved name preferences.
    /// Legacy tags without an application mapping keep the library snapshot dependency.
    pub fn apply_content_definitions(
        &self,
        library_id: &str,
        snapshot: &mut crate::library::ImageSnapshot,
    ) -> Result<(), CatalogError> {
        snapshot
            .tags
            .iter_mut()
            .try_for_each(self.content_resolver(library_id))
    }

    pub(crate) fn content_resolver(
        &self,
        library_id: &str,
    ) -> impl FnMut(&mut crate::library::SnapshotTag) -> Result<(), CatalogError> + '_ {
        let mappings = self
            .mappings
            .iter()
            .filter(|m| m.library_id == library_id)
            .map(|m| (m.local_tag_id.as_str(), m))
            .collect::<std::collections::HashMap<_, _>>();
        let tags = self
            .tags
            .iter()
            .map(|t| (t.id.as_str(), t))
            .collect::<std::collections::HashMap<_, _>>();
        move |tag| {
            if let Some(mapping) = tag.local_tag_id.as_deref().and_then(|id| mappings.get(id)) {
                let shared = tags
                    .get(mapping.catalog_id.as_str())
                    .ok_or(CatalogError::UnknownTag)?;
                let definition = content_definition(shared);
                tag.namespace = definition.namespace;
                // 定义没有默认名称时（只有来源名称的标签，#217）带上本库的来源名称，目标库才叫得出它。
                tag.names = if definition.default_names.is_empty() {
                    mapping.source_names.clone()
                } else {
                    definition.default_names.clone()
                };
                tag.external = definition
                    .external
                    .iter()
                    .filter(|external| external.vocabulary == "danbooru")
                    .map(|external| external.name.clone())
                    .collect();
                tag.definition = Some(definition);
            }
            Ok(())
        }
    }
}
