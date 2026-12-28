//! Complete each live inventory's tag facts for the snapshot being built (#147 S24).
//!
//! A full read counts tags from `tag_usage` and lists no row. The vocabulary may count a row from
//! that histogram only when no other row of the snapshot holds the same original: the row is
//! then one original, sealed exactly when its own rating is. Rows whose original repeats, in one
//! library or across libraries (offline ones and the trash included), are listed here with their
//! tags. Local tags of one library merged into one shared tag also get the count of rows carrying
//! any of them. Both are read in a transaction pinned to the provider's revisions; a provider
//! that moved on fails the build, as any change during it does.
//!
//! The rows are listed on their own threads, started once the inventories are in, while the
//! snapshot commits and inspects the catalog; the merged groups, which need the catalog, follow.
use super::*;
use crate::library::provider::TagFacts;
use std::sync::Arc;

type Listed = Result<Option<TagFacts>, crate::library::Error>;

enum Listing {
    Done(Listed),
    Thread(std::thread::JoinHandle<Listed>),
}

/// Rows being listed, per provider position. A build that fails first still waits for them,
/// so no read outlives it.
pub(super) struct Started(Vec<(usize, Listing)>);

impl Drop for Started {
    fn drop(&mut self) {
        for (_, listing) in self.0.drain(..) {
            if let Listing::Thread(thread) = listing {
                let _ = thread.join();
            }
        }
    }
}

/// List the provider's unlisted rows `ids` at its revisions, on the facts it holds.
fn list(provider: &Provider, library: &crate::Library, ids: &[String]) -> Listed {
    let revisions = (provider.list, provider.revision);
    let Some(mut top_up) = library.provider_tags(ids, &[], revisions)? else {
        return Ok(None);
    };
    let mut facts = provider.images.tags().clone();
    for id in ids {
        if let Some(image) = provider.images.by_id(id) {
            facts.list_counted(image, top_up.take(id));
        }
    }
    Ok(Some(facts))
}

pub(super) fn start(
    providers: &[Arc<Provider>],
    readers: &BTreeMap<String, Arc<crate::Library>>,
    prior: Option<&Snapshot>,
) -> Result<Started, CatalogError> {
    let repeated = repeated_rows(providers, prior);
    let mut started = Vec::new();
    for (position, (provider, rows)) in providers.iter().zip(repeated).enumerate() {
        if provider.vocabulary.is_none() {
            continue;
        }
        let facts = provider.images.tags();
        let mut ids: Vec<String> = rows
            .into_iter()
            .filter_map(|seq| provider.images.at_seq(seq))
            .filter(|image| !facts.is_listed(&image.id))
            .map(|image| image.id.clone())
            .collect();
        if ids.is_empty() {
            continue;
        }
        // Neighbouring IDs share index pages.
        ids.sort_unstable();
        let library = readers
            .get(&provider.registration.library.id)
            .ok_or(Error::CursorExpired)?;
        let ids = Arc::new(ids);
        let thread = {
            let (provider, library, ids) = (provider.clone(), library.clone(), ids.clone());
            std::thread::Builder::new().spawn(move || list(&provider, &library, &ids))
        };
        let listing = match thread {
            Ok(thread) => Listing::Thread(thread),
            Err(_) => Listing::Done(list(provider, library, &ids)),
        };
        started.push((position, listing));
    }
    Ok(Started(started))
}

impl Started {
    pub(super) fn finish(
        mut self,
        providers: &mut [Arc<Provider>],
        readers: &BTreeMap<String, Arc<crate::Library>>,
        catalog: &CatalogInspection,
        projected: &CatalogInspection,
    ) -> Result<(), CatalogError> {
        // Every read is joined before any failure returns.
        let results: Vec<_> = std::mem::take(&mut self.0)
            .into_iter()
            .map(|(position, listing)| match listing {
                Listing::Done(result) => (position, result),
                Listing::Thread(thread) => (
                    position,
                    thread
                        .join()
                        .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
                ),
            })
            .collect();
        let mut listed = BTreeMap::new();
        for (position, result) in results {
            listed.insert(position, result?.ok_or(Error::CursorExpired)?);
        }
        for (position, provider) in providers.iter_mut().enumerate() {
            let Some(vocabulary) = &provider.vocabulary else {
                continue;
            };
            let at = (catalog.revision, provider.revision);
            let listed = listed.remove(&position);
            let facts = listed.as_ref().unwrap_or(provider.images.tags());
            // The merged groups depend only on the catalog and the vocabulary. Usage read again
            // forgets the groups together with the revisions they were settled at.
            if listed.is_none() && facts.settled() == Some(at) && std::ptr::eq(catalog, projected) {
                continue;
            }
            let id = &provider.registration.library.id;
            let mut groups = merged_tags(catalog, id, vocabulary);
            if !std::ptr::eq(catalog, projected) {
                groups.extend(merged_tags(projected, id, vocabulary));
                groups.sort_unstable();
                groups.dedup();
            }
            let groups: Vec<_> = groups
                .into_iter()
                .filter(|group| facts.needs_group(group))
                .collect();
            let mut facts = listed.unwrap_or_else(|| provider.images.tags().clone());
            if !groups.is_empty() {
                let library = readers.get(id).ok_or(Error::CursorExpired)?;
                let revisions = (provider.list, provider.revision);
                let mut top_up = library
                    .provider_tags(&[], &groups, revisions)?
                    .ok_or(Error::CursorExpired)?;
                for (group, all) in std::mem::take(&mut top_up.groups) {
                    facts.add_group(group, all, |id| provider.images.by_id(id));
                }
            }
            facts.settle(at);
            *provider = Arc::new(Provider {
                registration: provider.registration.clone(),
                inventory_digest: provider.inventory_digest.clone(),
                images: provider.images.clone().with_tags(facts),
                vocabulary: provider.vocabulary.clone(),
                list: provider.list,
                revision: provider.revision,
                veto: provider.veto.clone(),
                reader: provider.reader.clone(),
                live: provider.live.clone(),
            });
        }
        Ok(())
    }
}

/// Per provider, the sequences of rows whose original another row of the snapshot also holds.
/// A SHA shard every provider still shares with `prior` repeats as it did then, and the rows
/// that repeated were listed then; it is skipped.
fn repeated_rows(providers: &[Arc<Provider>], prior: Option<&Snapshot>) -> Vec<Vec<i64>> {
    let prior = prior.filter(|old| {
        old.providers.len() == providers.len()
            && old.providers.iter().zip(providers).all(|(a, b)| {
                a.registration.library == b.registration.library
                    && a.registration.unavailable == b.registration.unavailable
            })
    });
    let mut rows = vec![Vec::new(); providers.len()];
    let mut prints = Vec::new();
    let mut repeated = Vec::new();
    for shard in 0..images::SHA_SHARDS {
        if let Some(old) = prior
            && providers
                .iter()
                .zip(&old.providers)
                .all(|(new, old)| new.images.same_sha_shard(&old.images, shard))
        {
            continue;
        }
        prints.clear();
        for provider in providers {
            prints.extend(provider.images.sha_entries(shard).iter().map(|&(_, p)| p));
        }
        prints.sort_unstable();
        repeated.clear();
        repeated.extend(prints.windows(2).filter(|w| w[0] == w[1]).map(|w| w[0]));
        if repeated.is_empty() {
            continue;
        }
        repeated.dedup();
        for (provider, rows) in providers.iter().zip(&mut rows) {
            rows.extend(
                provider
                    .images
                    .sha_entries(shard)
                    .iter()
                    .filter(|(_, print)| repeated.binary_search(print).is_ok())
                    .map(|&(seq, _)| seq),
            );
        }
    }
    rows
}
