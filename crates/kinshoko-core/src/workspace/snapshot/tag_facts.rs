//! Complete each live inventory's tag facts for the snapshot being built (#147 S24).
//!
//! A full read counts tags from `tag_usage` and lists no row. The vocabulary may count a row from
//! that histogram only when no other row of the snapshot holds the same original: the row is
//! then one original, sealed exactly when its own rating is. Rows whose original repeats, in one
//! library or across libraries (offline ones and the trash included), are listed here with their
//! tags. Local tags of one library merged into one shared tag also get the count of rows carrying
//! any of them. Both are read in a transaction pinned to the provider's revisions; a provider
//! that moved on fails the build, as any change during it does.
use super::*;
use crate::library::provider::TagTopUp;
use std::sync::Arc;

/// Rows of one provider to list and merged tag groups to count.
struct Read {
    position: usize,
    library: Arc<crate::Library>,
    ids: Vec<String>,
    groups: Vec<Vec<String>>,
    revisions: (i64, i64),
}

pub(super) fn complete(
    providers: &mut [Arc<Provider>],
    readers: &BTreeMap<String, Arc<crate::Library>>,
    catalog: &CatalogInspection,
    prior: Option<&Snapshot>,
) -> Result<(), CatalogError> {
    let __t = std::time::Instant::now();
    let repeated = repeated_rows(providers, prior);
    prof!(__t, "tf.repeated_rows");
    let mut reads = Vec::new();
    for (position, (provider, rows)) in providers.iter().zip(repeated).enumerate() {
        let Some(vocabulary) = &provider.vocabulary else {
            continue;
        };
        let facts = provider.images.tags();
        let ids: Vec<String> = rows
            .into_iter()
            .filter_map(|seq| provider.images.at_seq(seq))
            .filter(|image| !facts.is_listed(&image.id))
            .map(|image| image.id.clone())
            .collect();
        let id = &provider.registration.library.id;
        let groups: Vec<_> = merged_tags(catalog, id, vocabulary)
            .into_iter()
            .filter(|group| facts.needs_group(group))
            .collect();
        if ids.is_empty() && groups.is_empty() {
            continue;
        }
        let library = readers.get(id).ok_or(Error::CursorExpired)?;
        reads.push(Read {
            position,
            library: library.clone(),
            ids,
            groups,
            revisions: (provider.list, provider.revision),
        });
    }
    prof!(__t, "tf.collect");
    let __results = read_all(&reads);
    for r in &reads {
        eprintln!(
            "S24PROF tf.read ids={} groups={}",
            r.ids.len(),
            r.groups.len()
        );
    }
    prof!(__t, "tf.read_all");
    for (read, result) in reads.iter().zip(__results) {
        let mut top_up = result?.ok_or(Error::CursorExpired)?;
        let provider = &providers[read.position];
        let mut facts = provider.images.tags().clone();
        for id in &read.ids {
            if let Some(image) = provider.images.by_id(id) {
                facts.list_counted(image, top_up.take(id));
            }
        }
        for (group, all) in std::mem::take(&mut top_up.groups) {
            facts.add_group(group, all, |id| provider.images.by_id(id));
        }
        let completed = Arc::new(Provider {
            registration: provider.registration.clone(),
            inventory_digest: provider.inventory_digest.clone(),
            images: provider.images.clone().with_tags(facts),
            vocabulary: provider.vocabulary.clone(),
            list: provider.list,
            revision: provider.revision,
            veto: provider.veto.clone(),
            live: provider.live.clone(),
        });
        providers[read.position] = completed;
    }
    prof!(__t, "tf.apply");
    Ok(())
}

type TopUp = Result<Option<TagTopUp>, crate::library::Error>;

/// The reads of several libraries run side by side.
fn read_all(reads: &[Read]) -> Vec<TopUp> {
    let one = |read: &Read| {
        read.library
            .provider_tags(&read.ids, &read.groups, read.revisions)
    };
    let Some((first, rest)) = reads.split_first() else {
        return Vec::new();
    };
    std::thread::scope(|scope| {
        let peers: Vec<_> = rest
            .iter()
            .map(|read| {
                std::thread::Builder::new()
                    .spawn_scoped(scope, move || one(read))
                    .map_err(|_| read)
            })
            .collect();
        let mut results = vec![one(first)];
        for peer in peers {
            results.push(match peer {
                Ok(handle) => handle
                    .join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
                Err(read) => one(read),
            });
        }
        results
    })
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
