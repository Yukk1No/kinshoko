//! Tags common among the images of one place, for starting a smart folder (Q113).
//! Rank with shared counts, then match all suggestions against the same unstacked wall.
use super::*;
use crate::search::{ConditionInput, TermInput};

/// Pictures shown for one tag.
const PICTURES: u32 = 3;
/// Candidates tried per tag asked for: some candidates repeat the images of an earlier one.
const TRIES: usize = 4;

impl Workspace {
    /// At most `limit` tags of `scope`, most images first. Tags on more than four in five of its
    /// images hardly narrow anything and come last. Empty outside a library, and where no
    /// visible image has a tag. `exact` is the search the condition will run in: without it,
    /// similar tags count too.
    #[allow(clippy::too_many_arguments)]
    pub fn common_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        scope: &WorkspaceScope,
        lang: &str,
        limit: usize,
        exact: bool,
        safe: bool,
        builtin: &BuiltinApproxTable,
    ) -> Result<Vec<CommonTag>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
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
            ..Default::default()
        };
        let revision = snapshot.status(safe).revision;
        let place = self.matching_rows(device, catalog, &snapshot, &revision, &query, safe)?;
        let shown = &place.rows;
        let whole = matches!(
            scope,
            WorkspaceScope::Library {
                scope: BrowseScope::All,
                ..
            }
        );
        let shared = if whole {
            // The snapshot already counts whole libraries; reading every membership is slow.
            library_shared_counts(&snapshot, library_id, safe)
        } else {
            let at = snapshot
                .providers
                .iter()
                .position(|p| p.registration.library.id == library_id);
            library.shared_tag_counts_among(
                &at.map(|p| shown.image_ids(p)).unwrap_or_default(),
                &shared_ids(snapshot.query_catalog(safe), library_id),
            )?
        };
        let mut ranked: Vec<_> = shared.into_iter().collect();
        let images = shown.images() as u64;
        ranked.sort_unstable_by_key(|&(id, count)| {
            let broad = u64::from(count) * 5 > images * 4;
            (broad, std::cmp::Reverse(count), id)
        });
        let inputs: Vec<_> = ranked
            .into_iter()
            .take(limit.saturating_mul(TRIES))
            .map(|(id, _)| SearchInput {
                conditions: vec![ConditionInput {
                    any: vec![TermInput::Tag {
                        id: id.to_owned(),
                        dismissed: vec![],
                    }],
                    negate: false,
                }],
                exact,
            })
            .collect();
        let resolver = self.resolver(&snapshot, catalog, &inputs, lang, safe, builtin)?;
        #[cfg(test)]
        let before = self.browse_builds();
        let mut covered = BTreeSet::new();
        let mut found = Vec::new();
        let mut targets = std::collections::HashMap::<String, Vec<usize>>::new();
        for input in &inputs {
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
            let local = snapshot.conditions_for(&conditions, library_id, safe);
            for term in &local.conditions[0].any {
                if let Term::Tag { tag, .. } = term {
                    targets.entry(tag.id.clone()).or_default().push(found.len());
                }
            }
            found.push(CommonTag {
                tag,
                count: 0,
                cards: Vec::new(),
            });
        }
        if !targets.is_empty() {
            collect_suggestions(&library, provider, shown, &targets, &mut found)?;
        }
        found.retain(|item| item.count > 0);
        found.truncate(limit);
        fill_pictures(&library, &mut found);
        self.confirm_page(device, catalog, PageProof::new(&snapshot, place.filters))?;
        #[cfg(test)]
        assert_eq!(
            self.browse_builds() - before,
            0,
            "extra candidate walls for {} results",
            found.len()
        );
        Ok(found)
    }
}

fn collect_suggestions(
    library: &crate::Library,
    provider: &Provider,
    shown: &BrowseResult,
    targets: &std::collections::HashMap<String, Vec<usize>>,
    found: &mut [CommonTag],
) -> Result<(), CatalogError> {
    const BATCH: usize = 2048;
    // Bound the temporary memberships even for a whole library. Each row can
    // reach a suggestion through several aliases or similar tags.
    let mut last = vec![None; found.len()];
    for start in (0..shown.len()).step_by(BATCH) {
        let ids: Vec<_> = (start..(start + BATCH).min(shown.len()))
            .map(|row| {
                let (_, i) = shown.source(row);
                provider.images[i].id.clone()
            })
            .collect();
        let mut tags = library
            .provider_tags(&ids, &[], (provider.list, provider.revision))?
            .ok_or(Error::CursorExpired)?;
        for (offset, id) in ids.iter().enumerate() {
            let row = start + offset;
            for local in tags.take(id).iter() {
                let Some(indices) = targets.get(local.as_str()) else {
                    continue;
                };
                for &i in indices {
                    if last[i] == Some(row) {
                        continue;
                    }
                    last[i] = Some(row);
                    let suggestion = &mut found[i];
                    suggestion.count += 1;
                    if suggestion.cards.len() < PICTURES as usize {
                        suggestion.cards.extend(shown.window(row, 1));
                    }
                }
            }
        }
    }

    Ok(())
}

fn fill_pictures(library: &crate::Library, found: &mut [CommonTag]) {
    let shas: Vec<_> = found
        .iter()
        .flat_map(|item| &item.cards)
        .map(|card| byte_id(&card.id))
        .collect();
    if !shas.is_empty()
        && let Ok(placeholders) = library.placeholders(&shas)
    {
        for card in found.iter_mut().flat_map(|item| &mut item.cards) {
            card.placeholder = placeholders.get(byte_id(&card.id)).cloned();
        }
    }
}

#[cfg(test)]
mod tests;
