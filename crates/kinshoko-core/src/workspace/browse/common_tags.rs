//! Tags common among the images of one place, for starting a smart folder (Q113).
//! Tallies only rank the tags. Each count and its pictures come from the browse query the
//! condition runs once chosen, so what the artist sees before the click is what they get.
use super::*;
use crate::search::{ConditionInput, TermInput};

/// Pictures shown for one tag.
const PICTURES: u32 = 3;
/// Queries tried per tag asked for: some candidates repeat the images of an earlier one.
const TRIES: usize = 4;

impl Workspace {
    /// At most `limit` tags of `scope`, most images first. Tags on more than four in five of its
    /// images hardly narrow anything and come last. Empty outside a library, and where no
    /// visible image has a tag.
    #[allow(clippy::too_many_arguments)]
    pub fn common_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        scope: &WorkspaceScope,
        lang: &str,
        limit: usize,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<Vec<CommonTag>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let inputs: Vec<_> = self
            .ranked_tags(device, catalog, &snapshot, scope, safe)?
            .into_iter()
            .take(limit.saturating_mul(TRIES))
            .map(|id| SearchInput {
                conditions: vec![ConditionInput {
                    any: vec![TermInput::Tag {
                        id,
                        dismissed: vec![],
                    }],
                    negate: false,
                }],
                exact: false,
            })
            .collect();
        let resolver = self.resolver(&snapshot, catalog, &inputs, lang, safe, builtin)?;
        let mut covered = BTreeSet::new();
        let mut found = Vec::new();
        for input in &inputs {
            if found.len() == limit {
                break;
            }
            let conditions = resolver.resolve(input, None);
            // A tag this lens hides resolves to nothing.
            let Some(Term::Tag { tag, similar }) =
                conditions.conditions.first().and_then(|c| c.any.first())
            else {
                continue;
            };
            if covered.contains(&tag.id) {
                continue;
            }
            let tag = tag.clone();
            covered.insert(tag.id.clone());
            covered.extend(similar.iter().map(|s| s.tag.id.clone()));
            let page = self
                .browse_rows(
                    device,
                    catalog,
                    &WorkspaceQuery {
                        scope: scope.clone(),
                        conditions,
                        cursor: None,
                        limit: PICTURES,
                        known_placeholders: vec![],
                        stack_sets: false,
                    },
                    safe,
                )?
                .uncached();
            let page = self.confirm(device, catalog, page)?;
            if page.total > 0 {
                found.push(CommonTag {
                    tag,
                    count: page.total,
                    cards: page.cards,
                });
            }
        }
        Ok(found)
    }

    /// Shared tags of the visible images in `scope`, best suggestion first.
    fn ranked_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &TagCatalog,
        snapshot: &std::sync::Arc<Snapshot>,
        scope: &WorkspaceScope,
        safe: bool,
    ) -> Result<Vec<String>, CatalogError> {
        let Some(library_id) = scope.library_id() else {
            return Ok(Vec::new());
        };
        let provider = snapshot.addressed_provider(library_id)?;
        let library = self.provider(device, &provider.registration.library)?;
        let query = WorkspaceQuery {
            scope: scope.clone(),
            conditions: ConditionTree::default(),
            cursor: None,
            limit: 1,
            known_placeholders: vec![],
            stack_sets: false,
        };
        let revision = snapshot.status(safe).revision;
        let shown = self
            .matching_rows(device, catalog, snapshot, &revision, &query, safe)?
            .rows;
        let whole = matches!(
            scope,
            WorkspaceScope::Library {
                scope: BrowseScope::All,
                ..
            }
        );
        let local = if whole {
            // The snapshot already counts whole libraries; reading every membership is slow.
            library_tag_counts(snapshot, library_id, safe)
        } else {
            let at = snapshot
                .providers
                .iter()
                .position(|p| p.registration.library.id == library_id);
            library.tag_counts_among(&at.map(|p| shown.image_ids(p)).unwrap_or_default())?
        };
        let mut shared = BTreeMap::<&str, u32>::new();
        for mapping in &snapshot.query_catalog(safe).mappings {
            if mapping.library_id == library_id
                && let Some(count) = local.get(&mapping.local_tag_id)
            {
                *shared.entry(mapping.catalog_id.as_str()).or_default() += count;
            }
        }
        let mut ranked: Vec<_> = shared.into_iter().collect();
        let images = shown.images() as u64;
        ranked.sort_unstable_by_key(|&(id, count)| {
            let broad = u64::from(count) * 5 > images * 4;
            (broad, std::cmp::Reverse(count), id)
        });
        Ok(ranked.into_iter().map(|(id, _)| id.to_owned()).collect())
    }
}

#[cfg(test)]
mod tests;
