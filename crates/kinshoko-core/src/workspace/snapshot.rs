//! 工作区快照：各提供方的清单、标签计数与安全索引，提供方与标签目录的修订号不变时复用。
use super::*;
use std::sync::Weak;

mod delta;
mod images;
mod order;
pub(super) use order::WallOrder;
mod sources;
mod tag_facts;
use delta::{LiveRead, Online, read_inventory};
pub(super) use delta::{Seals, Veto};
pub(super) use images::Images;
pub(super) use sources::Sources;
#[cfg(test)]
mod tests;

enum Inventory {
    Reuse(std::sync::Arc<Provider>),
    Online(Box<Online>),
    Offline,
}

type LiveInventories = Result<Vec<(usize, Inventory)>, CatalogError>;

fn finish_live_reads(
    peer: std::io::Result<std::thread::ScopedJoinHandle<'_, LiveInventories>>,
    first: impl FnOnce() -> LiveInventories,
    second: impl FnOnce() -> LiveInventories,
) -> LiveInventories {
    let mut result = first()?;
    let remaining = match peer {
        Ok(handle) => handle
            .join()
            .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
        Err(_) => second(),
    };
    result.extend(remaining?);
    Ok(result)
}

/// Work only on detached library handles. The coordinator owns catalog writes and
/// the workspace transaction; a worker never holds either while waiting for a peer.
fn read_live(
    reads: &[LiveRead<'_>],
    on_read: impl Fn() + Sync,
) -> Result<Vec<(usize, Inventory)>, CatalogError> {
    let collect = |batch: &[LiveRead<'_>]| -> Result<Vec<_>, CatalogError> {
        batch
            .iter()
            .map(|read| {
                on_read();
                let online = read_inventory(read)?;
                Ok((read.position, Inventory::Online(Box::new(online))))
            })
            .collect()
    };
    let (first, second) = reads.split_at(reads.len().div_ceil(2));
    if second.is_empty() {
        return collect(first);
    }
    std::thread::scope(|scope| {
        let peer = std::thread::Builder::new().spawn_scoped(scope, || collect(second));
        finish_live_reads(peer, || collect(first), || collect(second))
    })
}

impl Snapshot {
    pub(super) fn confirm_revision(&self, current: &Snapshot) -> Result<(), Error> {
        if self.status.revision != current.status.revision {
            return Err(Error::CursorExpired);
        }
        Ok(())
    }

    // Providers follow the sorted fingerprint order, independent of display order.
    pub(super) fn provider_index(&self, id: &str) -> Option<usize> {
        self.providers
            .binary_search_by_key(&id, |p| p.registration.library.id.as_str())
            .ok()
    }

    pub(super) fn provider(&self, id: &str) -> Option<&std::sync::Arc<Provider>> {
        Some(&self.providers[self.provider_index(id)?])
    }
}

impl Workspace {
    /// Cache hits check the registry, readers, provider/catalog revisions and availability.
    /// Inventory, tag counts and source safety indexes rebuild only after those facts change.
    /// 提供方经长期打开的只读句柄读（[`ImageGate`]，#313），修订号每次都读，复用的句柄不掩盖变化。
    /// 取到的快照发布给缩略图请求的放行。
    pub(super) fn snapshot(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
    ) -> Result<std::sync::Arc<Snapshot>, CatalogError> {
        let (snapshot, registry) = self
            .build_snapshot(device, catalog, || {}, || {})
            .inspect_err(|_| {
                // A failed offline verification also invalidates the last online inventory.
                // On reconnect the live source must compare and repair the bytes on disk.
                self.cache = None;
                self.verified_facts.clear();
                self.browse_cache.clear_results();
                self.gate.clear();
            })?;
        self.gate.publish(snapshot.clone(), registry);
        Ok(snapshot)
    }
    fn build_snapshot(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        before_live_read: impl Fn() + Sync,
        before_inventory_transaction: impl FnOnce(),
    ) -> Result<(std::sync::Arc<Snapshot>, crate::device::RegistrationVersion), CatalogError> {
        let registry = device.registration_version();
        let confirm_registry = || -> Result<(), CatalogError> {
            if registry.is_current()? {
                Ok(())
            } else {
                Err(Error::CursorExpired.into())
            }
        };
        let scope = device.safe_mode_scope();
        let registrations = device.libraries();
        let opened = self.gate.readers(registrations, scope);
        let revision = catalog.revision()?;
        // Compare all fingerprint inputs directly for live hits. Offline hits still
        // need projected failures and the data_version proof below.
        let candidate = self.cache.as_ref().filter(|cache| {
            cache.scope == scope
                && cache.catalog.revision == revision
                && cache.status.libraries.len() == registrations.len()
                && registrations
                    .iter()
                    .zip(&cache.status.libraries)
                    .zip(&opened)
                    .all(|((r, old), result)| {
                        r == &old.library
                            && r.root.as_os_str() == old.library.root.as_os_str()
                            && match result {
                                Ok((reader, versions)) => cache.provider(&r.id).is_some_and(|p| {
                                    old.unavailable.is_none()
                                        && p.same_reader(reader)
                                        && (p.list, p.revision) == *versions
                                }),
                                Err(_) => old.unavailable.is_some(),
                            }
                    })
        });
        let offline = opened.iter().any(Result::is_err);
        if !offline && let Some(cache) = candidate {
            confirm_registry()?;
            return Ok((cache.clone(), registry));
        }
        let mut readers = BTreeMap::new();
        let mut observed = Vec::with_capacity(registrations.len());
        for (registration, result) in registrations.iter().zip(opened) {
            match result {
                Ok((library, (list, revision))) => {
                    readers.insert(registration.id.clone(), library);
                    observed.push((registration, None, list, revision));
                }
                // Project only while assembling the provider's status and revision fingerprint.
                Err(error) => observed.push((
                    registration,
                    Some(crate::error_projection::Failure::project(error)),
                    -1,
                    -1,
                )),
            }
        }
        observed.sort_unstable_by(|a, b| a.0.id.cmp(&b.0.id));
        // 安全模式范围变了，被封印的图跟着变：修订号不同，旧游标与界面的结果都作废（#223）。
        let fingerprint = |revision| -> Result<String, CatalogError> {
            Ok(digest(&serde_json::to_vec(&(revision, &observed, scope))?))
        };

        if let Some(cache) = candidate
            && cache.observed_revision == fingerprint(revision)?
        {
            let mut current = true;
            {
                let tx = self.conn.transaction()?;
                let version = tx.query_row("PRAGMA data_version", [], |r| r.get(0))?;
                if self.offline_version != Some(version) {
                    for p in cache
                        .providers
                        .iter()
                        .filter(|p| p.registration.unavailable.is_some())
                    {
                        let (_, proof) = wall_index::offline(&tx, &p.registration.library.id)?;
                        if proof != p.inventory_digest {
                            current = false;
                            break;
                        }
                    }
                    if current {
                        self.offline_version = Some(version);
                    }
                }
            }
            if current {
                confirm_registry()?;
                return Ok((cache.clone(), registry));
            }
        }

        let mut inventories = Vec::with_capacity(observed.len());
        let mut live = Vec::new();
        for (position, (registration, _, list, revision)) in observed.iter().enumerate() {
            let Some(library) = readers.get(&registration.id) else {
                inventories.push((position, Inventory::Offline));
                continue;
            };
            // Both direct reuse and a delta must continue the same reader's inventory.
            let prior = self.cache.as_ref().and_then(|cache| {
                cache
                    .provider(&registration.id)
                    .filter(|p| p.registration.library == **registration && p.same_reader(library))
            });
            if let Some(prior) = prior
                && prior.list == *list
                && prior.revision == *revision
            {
                inventories.push((position, Inventory::Reuse(prior.clone())));
                continue;
            }
            // Detached reader only, always unfiltered (see `ImageGate`).
            catalog.synchronize_definitions(library)?;
            live.push(LiveRead {
                position,
                library,
                revisions: (*list, *revision),
                prior: prior.cloned(),
            });
        }
        // The catalog is inspected beside the live reads, unless the prior snapshot holds it.
        let catalog_now = catalog.revision()?;
        let known = self
            .cache
            .as_ref()
            .is_some_and(|c| c.catalog.revision == catalog_now);
        let (read, early) = std::thread::scope(|scope| {
            let inspecting = &mut *catalog;
            let early = (!known)
                .then(|| {
                    std::thread::Builder::new().spawn_scoped(scope, move || inspecting.inspect())
                })
                .and_then(Result::ok);
            let read = read_live(&live, before_live_read);
            let early = early.map(|thread| {
                thread
                    .join()
                    .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
            });
            (read, early)
        });
        inventories.extend(read?);
        inventories.sort_unstable_by_key(|(position, _)| *position);

        // Serialize publishers across Workspace instances. Offline reads, pruning and
        // every replacement roll back together if a source changed while we staged it.
        before_inventory_transaction();
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let workspace_version = tx.query_row("PRAGMA data_version", [], |r| r.get(0))?;
        let ids: BTreeSet<_> = observed.iter().map(|(r, ..)| r.id.as_str()).collect();
        let cached_ids = {
            let mut stmt = tx.prepare("SELECT library_id FROM provider_facts")?;
            stmt.query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        for id in cached_ids {
            if !ids.contains(id.as_str()) {
                wall_index::forget(&tx, &id)?;
            }
        }
        // Groups left behind by a writer that knew only the whole-inventory format.
        tx.execute(
            "DELETE FROM provider_fact_chunk
             WHERE library_id NOT IN (SELECT library_id FROM provider_facts)",
            [],
        )?;
        let mut providers = Vec::with_capacity(inventories.len());
        let mut remembered = Vec::new();
        let mut patched = 0;
        let mut same_order = true;
        for ((registration, unavailable, list, revision), (_, inventory)) in
            observed.iter().zip(inventories)
        {
            let (images, vocabulary, inventory_digest, veto, reader, live) = match inventory {
                Inventory::Reuse(prior) => {
                    providers.push(prior);
                    continue;
                }
                Inventory::Online(online) => {
                    let Online {
                        images,
                        vocabulary,
                        chunks,
                        veto,
                        cursor,
                        reader,
                        patched: from_delta,
                        same_order: provider_order_unchanged,
                    } = *online;
                    same_order &= provider_order_unchanged;
                    let verify = !self.verified_facts.contains(&registration.id);
                    let proof =
                        wall_index::remember(&tx, &registration.id, &chunks, &images, verify)?;
                    remembered.push(registration.id.clone());
                    patched += usize::from(from_delta);
                    let live = cursor.map(|cursor| Live {
                        cursor,
                        chunks: chunks.chunks,
                    });
                    (images, Some(vocabulary), proof, veto, reader, live)
                }
                Inventory::Offline => {
                    if let Some(cache) = &self.cache
                        && self.offline_version == Some(workspace_version)
                        && let Some(prior) = cache.provider(&registration.id).filter(|p| {
                            p.registration.library == **registration
                                && p.registration.unavailable == *unavailable
                        })
                    {
                        providers.push(prior.clone());
                        continue;
                    }
                    same_order = false;
                    let (images, proof) = wall_index::offline(&tx, &registration.id)?;
                    if images.windows(2).any(|w| w[0].seq <= w[1].seq) {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::InvalidData,
                            "unordered offline provider inventory",
                        )
                        .into());
                    }
                    let veto = Veto::of(&images);
                    (Images::new(images), None, proof, veto, Weak::new(), None)
                }
            };
            providers.push(std::sync::Arc::new(Provider {
                inventory_digest,
                registration: LibraryRegistration {
                    library: (*registration).clone(),
                    unavailable: unavailable.clone(),
                },
                images,
                vocabulary,
                list: *list,
                revision: *revision,
                veto,
                reader,
                live,
            }));
        }
        // List repeated originals on the spare reader while the primary reader rechecks the
        // revisions. Both the listing and the wall order can overlap the workspace commit.
        let order = order::Building::start(&providers, self.cache.as_deref(), same_order);
        let listing = tag_facts::start(&providers, &readers, self.cache.as_deref())?;
        // Reject an inventory assembled across a provider change.
        for (r, _, list, revision) in &observed {
            if let Some(reader) = readers.get(&r.id)
                && reader.provider_revision()? != (*list, *revision)
            {
                return Err(Error::CursorExpired.into());
            }
        }
        // 所有资料库的旧分组都迁过一遍以后，才决定要不要预置“发色”“瞳色”（#484）。
        // 有资料库打不开时，它的旧分组还不知道，只当作“还没迁完”：已有分组的决定照样记下。
        let pending = offline
            || readers.values().any(|l| {
                l.tag_group_definitions()
                    .map(|g| !g.is_empty())
                    .unwrap_or(true)
            });
        // Staged readers can predate another process adding a library. Check the
        // persisted registrations while this writer can still roll back its prune.
        confirm_registry()?;
        let generation = tx.query_row(
            "INSERT INTO snapshot_generation(only,store,seq) VALUES (1,lower(hex(randomblob(16))),1)
             ON CONFLICT(only) DO UPDATE SET seq=seq+1 RETURNING store,seq",
            [],
            |r| {
                Ok(Generation {
                    store: r.get(0)?,
                    seq: r.get(1)?,
                })
            },
        )?;
        tx.commit()?;
        self.verified_facts.extend(remembered);
        self.snapshot_patches += patched;
        catalog.ensure_preset_groups(pending)?;
        let catalog_revision = catalog.revision()?;
        let inspection = match (&self.cache, early) {
            (_, Some(Ok(early))) if early.revision == catalog_revision => {
                std::sync::Arc::new(early)
            }
            (Some(previous), _) if previous.catalog.revision == catalog_revision => {
                previous.catalog.clone()
            }
            _ => std::sync::Arc::new(catalog.inspect()?),
        };
        // Tags of repeated originals and merged tag groups, which `tag_usage` cannot count.
        let projected = project_catalog(&inspection, &providers, &readers)?;
        listing.finish(&mut providers, &readers, &inspection, &projected)?;
        let key = fingerprint(inspection.revision)?;
        // Revisions alone can repeat on different branches of a restored backup.
        // Bind both index kinds to the live facts, in the same order as their coordinates.
        let inventories: Vec<_> = providers.iter().map(|p| &p.inventory_digest).collect();
        let wall_proof = digest(&serde_json::to_vec(&("wall-order-v1", &key, inventories))?);
        wall_index::discard_stale(&self.conn, &wall_proof);
        // OR over every source, offline and trashed ones included: see `Veto`.
        let adult = Seals::collect(&providers, scope, self.cache.as_deref());
        let registration_order: Vec<_> = device.libraries().iter().map(|r| &r.id).collect();
        let registrations: BTreeMap<_, _> = providers
            .iter()
            .map(|p| (&p.registration.library.id, &p.registration))
            .collect();
        let status = WorkspaceStatus {
            // A reopened copy can have the same wall order and different folder members.
            // Bind pending pages and cursors to this snapshot, keeping the durable order reusable.
            revision: digest(&serde_json::to_vec(&(
                &wall_proof,
                &registration_order,
                &generation.store,
                generation.seq,
            ))?),
            libraries: registration_order
                .iter()
                .map(|id| registrations[*id].clone())
                .collect(),
        };
        let order = order.finish();
        let snapshot = std::sync::Arc::new(Snapshot {
            order,
            generation,
            observed_revision: key,
            wall_proof,
            personal_approx: catalog.approx_search_rules()?,
            providers,
            catalog: inspection,
            projected,
            safe_projected: Default::default(),
            local_ids: Default::default(),
            status,
            scope,
            adult,
            safe_vocabulary: std::sync::OnceLock::new(),
            full_vocabulary: std::sync::OnceLock::new(),
            safe_management_vocabulary: std::sync::OnceLock::new(),
            full_management_vocabulary: std::sync::OnceLock::new(),
            safe_search: std::sync::Mutex::new(None),
            full_search: std::sync::Mutex::new(None),
            safe_resolve_search: std::sync::Mutex::new(None),
            full_resolve_search: std::sync::Mutex::new(None),
            by_sha256: std::sync::OnceLock::new(),
        });
        self.browse_cache.clear_results();
        self.offline_version = Some(workspace_version);
        self.cache = Some(snapshot.clone());
        Ok((snapshot, registry))
    }
}
