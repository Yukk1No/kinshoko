//! 工作区快照：各提供方的清单、标签计数与安全索引，提供方与标签目录的修订号不变时复用。
use super::*;
macro_rules! prof {
    ($t:ident, $n:literal) => {
        eprintln!(
            concat!("S24PROF ", $n, " {:.3}"),
            $t.elapsed().as_secs_f64() * 1e3
        );
        let $t = std::time::Instant::now();
    };
}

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

impl Workspace {
    /// Cache hits check the authoritative registry, provider/catalog revisions and availability.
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
        let __t = std::time::Instant::now();
        self.gate.publish(snapshot.clone(), registry);
        prof!(__t, "publish");
        Ok(snapshot)
    }
    fn build_snapshot(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        before_live_read: impl Fn() + Sync,
        before_inventory_transaction: impl FnOnce(),
    ) -> Result<(std::sync::Arc<Snapshot>, crate::device::RegistrationVersion), CatalogError> {
        let __all = std::time::Instant::now();
        let __t = std::time::Instant::now();
        let registry = device.registration_version();
        let confirm_registry = || -> Result<(), CatalogError> {
            if registry.is_current()? {
                Ok(())
            } else {
                Err(Error::CursorExpired.into())
            }
        };
        let mut readers = BTreeMap::new();
        let mut observed = Vec::new();
        let scope = device.safe_mode_scope();
        for registration in device.libraries() {
            let result = self.gate.reader(registration, scope).and_then(|library| {
                let revisions = library
                    .provider_revision()
                    .map_err(crate::DeviceLibraryError::Library)?;
                Ok((library, revisions))
            });
            match result {
                Ok((library, (list, revision))) => {
                    readers.insert(registration.id.clone(), library);
                    observed.push((registration.clone(), None, list, revision));
                }
                // Project only while assembling the provider's status and revision fingerprint.
                Err(error) => observed.push((
                    registration.clone(),
                    Some(crate::error_projection::Failure::project(error)),
                    -1,
                    -1,
                )),
            }
        }
        observed.sort_by(|a, b| a.0.id.cmp(&b.0.id));
        prof!(__t, "readers");
        // 安全模式范围变了，被封印的图跟着变：修订号不同，旧游标与界面的结果都作废（#223）。
        let fingerprint = |revision| -> Result<String, CatalogError> {
            Ok(digest(&serde_json::to_vec(&(revision, &observed, scope))?))
        };
        let key = fingerprint(catalog.revision()?)?;
        if let Some(cache) = &self.cache
            && cache.observed_revision == key
        {
            let mut current = true;
            if observed.iter().any(|entry| entry.1.is_some()) {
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

        prof!(__t, "cache_check");
        let mut inventories = Vec::with_capacity(observed.len());
        let mut live = Vec::new();
        for (position, (registration, unavailable, list, revision)) in observed.iter().enumerate() {
            let previous = self.cache.as_ref().and_then(|cache| {
                cache.providers.iter().find(|p| {
                    p.registration.library == *registration && p.registration.unavailable.is_none()
                })
            });
            if let Some(prior) = previous
                && unavailable.is_none()
                && prior.list == *list
                && prior.revision == *revision
            {
                inventories.push((position, Inventory::Reuse(prior.clone())));
                continue;
            }
            if let Some(library) = readers.get(&registration.id) {
                // Detached reader only, always unfiltered (see `ImageGate`).
                catalog.synchronize_definitions(library)?;
                // A delta continues only the inventory this same handle read. A replaced
                // file or a reopened handle starts again from a full read.
                let prior = previous
                    .filter(|p| {
                        p.live.as_ref().is_some_and(|live| {
                            std::ptr::eq(live.reader.as_ptr(), std::sync::Arc::as_ptr(library))
                        })
                    })
                    .cloned();
                live.push(LiveRead {
                    position,
                    library,
                    revisions: (*list, *revision),
                    prior,
                });
            } else {
                inventories.push((position, Inventory::Offline));
            }
        }
        prof!(__t, "sync_defs");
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
        prof!(__t, "read_live");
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
        prof!(__t, "tx_prep");
        let mut providers = Vec::with_capacity(inventories.len());
        let mut remembered = Vec::new();
        let mut patched = 0;
        let mut same_order = true;
        for ((registration, unavailable, list, revision), (_, inventory)) in
            observed.iter().zip(inventories)
        {
            let (images, vocabulary, inventory_digest, veto, live) = match inventory {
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
                    let __r = std::time::Instant::now();
                    let proof =
                        wall_index::remember(&tx, &registration.id, &chunks, &images, verify)?;
                    eprintln!(
                        "S24PROF remember({verify}) {:.3}",
                        __r.elapsed().as_secs_f64() * 1000.0
                    );
                    remembered.push(registration.id.clone());
                    patched += usize::from(from_delta);
                    let live = cursor.map(|cursor| Live {
                        cursor,
                        reader,
                        chunks: chunks.chunks,
                    });
                    (images, Some(vocabulary), proof, veto, live)
                }
                Inventory::Offline => {
                    if let Some(cache) = &self.cache
                        && self.offline_version == Some(workspace_version)
                        && let Some(prior) = cache.providers.iter().find(|p| {
                            p.registration.library == *registration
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
                    (Images::new(images), None, proof, veto, None)
                }
            };
            providers.push(std::sync::Arc::new(Provider {
                inventory_digest,
                registration: LibraryRegistration {
                    library: registration.clone(),
                    unavailable: unavailable.clone(),
                },
                images,
                vocabulary,
                list: *list,
                revision: *revision,
                veto,
                live,
            }));
        }
        prof!(__t, "providers_loop");
        // Reject an inventory assembled across a provider change.
        for (id, reader) in &readers {
            let (_, _, list, revision) = observed
                .iter()
                .find(|(r, _, _, _)| &r.id == id)
                .expect("registered reader");
            if reader.provider_revision()? != (*list, *revision) {
                return Err(Error::CursorExpired.into());
            }
        }
        // 所有资料库的旧分组都迁过一遍以后，才决定要不要预置“发色”“瞳色”（#484）。
        // 有资料库打不开时，它的旧分组还不知道，只当作“还没迁完”：已有分组的决定照样记下。
        let pending = observed.iter().any(|o| o.1.is_some())
            || readers.values().any(|l| {
                l.tag_group_definitions()
                    .map(|g| !g.is_empty())
                    .unwrap_or(true)
            });
        // A read-only library has one reader connection; the reads above come first.
        // The wall order and the listed tags need only the rows: they are built on their own
        // threads beside the commit and the catalog.
        let order = order::Building::start(&providers, self.cache.as_deref(), same_order);
        let listing = tag_facts::start(&providers, &readers, self.cache.as_deref())?;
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
        prof!(__t, "commit");
        self.verified_facts.extend(remembered);
        self.snapshot_patches += patched;
        catalog.ensure_preset_groups(pending)?;
        prof!(__t, "presets");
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
        prof!(__t, "inspect");
        // Tags of repeated originals and merged tag groups, which `tag_usage` cannot count.
        listing.finish(&mut providers, &readers, &inspection)?;
        prof!(__t, "tag_facts");
        let key = fingerprint(inspection.revision)?;
        // Revisions alone can repeat on different branches of a restored backup.
        // Bind both index kinds to the live facts, in the same order as their coordinates.
        let inventories: Vec<_> = providers.iter().map(|p| &p.inventory_digest).collect();
        let wall_proof = digest(&serde_json::to_vec(&("wall-order-v1", &key, inventories))?);
        wall_index::discard_stale(&self.conn, &wall_proof);
        prof!(__t, "wall_proof");
        // OR over every source, offline and trashed ones included: see `Veto`.
        let adult = Seals::collect(&providers, scope, self.cache.as_deref());
        prof!(__t, "seals");
        let status = WorkspaceStatus {
            revision: wall_proof.clone(),
            libraries: providers.iter().map(|p| p.registration.clone()).collect(),
        };
        let order = order.finish();
        prof!(__t, "order");
        let snapshot = std::sync::Arc::new(Snapshot {
            order,
            generation,
            observed_revision: key,
            wall_proof,
            personal_approx: catalog.approx_search_rules()?,
            providers,
            catalog: inspection,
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
        prof!(__t, "tail");
        eprintln!(
            "S24PROF build_total {:.3}",
            __all.elapsed().as_secs_f64() * 1000.0
        );
        Ok((snapshot, registry))
    }
}
