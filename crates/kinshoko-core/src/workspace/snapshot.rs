//! 工作区快照：各提供方的清单、标签计数与安全索引，提供方与标签目录的修订号不变时复用。
use super::*;

#[cfg(test)]
mod tests;

enum Inventory {
    Reuse(std::sync::Arc<Provider>),
    Online(Vec<ProviderImage>, Vocabulary, wall_index::Facts),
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

struct LiveRead<'a> {
    position: usize,
    library: &'a crate::Library,
    revisions: (i64, i64),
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
                let snapshot = read.library.provider_snapshot()?;
                let vocabulary = read.library.vocabulary()?;
                if (snapshot.list_revision, snapshot.vocabulary_revision) != read.revisions
                    || vocabulary.revision != read.revisions.1
                {
                    return Err(Error::CursorExpired.into());
                }
                let facts = wall_index::Facts::new(&snapshot.images)?;
                Ok((
                    read.position,
                    Inventory::Online(snapshot.images, vocabulary, facts),
                ))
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
        // 安全模式范围变了，被封印的图跟着变：修订号不同，旧游标与界面的结果都作废（#223）。
        let fingerprint = |revision| -> Result<String, CatalogError> {
            Ok(digest(&serde_json::to_vec(&(revision, &observed, scope))?))
        };
        let key = fingerprint(catalog.revision()?)?;
        if let Some(cache) = &self.cache
            && cache.status.revision == key
        {
            confirm_registry()?;
            return Ok((cache.clone(), registry));
        }

        let mut inventories = Vec::with_capacity(observed.len());
        let mut live = Vec::new();
        for (position, (registration, unavailable, list, revision)) in observed.iter().enumerate() {
            let prior = self.cache.as_ref().and_then(|cache| {
                cache.providers.iter().find(|p| {
                    p.registration.library == *registration
                        && p.registration.unavailable == *unavailable
                        && p.list == *list
                        && p.revision == *revision
                })
            });
            if let Some(prior) = prior
                && unavailable.is_none()
            {
                inventories.push((position, Inventory::Reuse(prior.clone())));
                continue;
            }
            if let Some(library) = readers.get(&registration.id) {
                // Detached reader only, always unfiltered (see `ImageGate`).
                catalog.synchronize(library)?;
                live.push(LiveRead {
                    position,
                    library,
                    revisions: (*list, *revision),
                });
            } else {
                inventories.push((position, Inventory::Offline));
            }
        }
        inventories.extend(read_live(&live, before_live_read)?);
        inventories.sort_unstable_by_key(|(position, _)| *position);

        // Serialize publishers across Workspace instances. Offline reads, pruning and
        // every replacement roll back together if a source changed while we staged it.
        before_inventory_transaction();
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let ids: BTreeSet<_> = observed.iter().map(|(r, ..)| r.id.as_str()).collect();
        let cached_ids = {
            let mut stmt = tx.prepare("SELECT library_id FROM provider_facts")?;
            stmt.query_map([], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?
        };
        for id in cached_ids {
            if !ids.contains(id.as_str()) {
                tx.execute("DELETE FROM provider_facts WHERE library_id=?1", [id])?;
            }
        }
        let mut providers = Vec::with_capacity(inventories.len());
        for ((registration, unavailable, list, revision), (_, inventory)) in
            observed.iter().zip(inventories)
        {
            let (images, vocabulary, inventory_digest) = match inventory {
                Inventory::Reuse(prior) => {
                    providers.push(prior);
                    continue;
                }
                Inventory::Online(images, vocabulary, facts) => {
                    let proof = facts.remember(&tx, &registration.id)?;
                    (images, Some(vocabulary), proof)
                }
                Inventory::Offline => {
                    let (images, proof) = wall_index::offline(&tx, &registration.id)?;
                    (images, None, proof)
                }
            };
            providers.push(std::sync::Arc::new(Provider {
                inventory_digest,
                registration: LibraryRegistration {
                    library: registration.clone(),
                    unavailable: unavailable.clone(),
                },
                images,
                image_ids: Default::default(),
                vocabulary,
                list: *list,
                revision: *revision,
            }));
        }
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
        // Staged readers can predate another process adding a library. Check the
        // persisted registrations while this writer can still roll back its prune.
        confirm_registry()?;
        tx.commit()?;
        // 所有资料库的旧分组都迁过一遍以后，才决定要不要预置“发色”“瞳色”（#484）。
        // 有资料库打不开时，它的旧分组还不知道，只当作“还没迁完”：已有分组的决定照样记下。
        let pending = observed.iter().any(|o| o.1.is_some())
            || readers.values().any(|l| {
                l.tag_group_definitions()
                    .map(|g| !g.is_empty())
                    .unwrap_or(true)
            });
        catalog.ensure_preset_groups(pending)?;
        let inspection = catalog.inspect()?;
        let key = fingerprint(inspection.revision)?;
        // Revisions alone can repeat on different branches of a restored backup.
        // Bind both index kinds to the live facts, in the same order as their coordinates.
        let inventories: Vec<_> = providers.iter().map(|p| &p.inventory_digest).collect();
        let wall_proof = digest(&serde_json::to_vec(&("wall-order-v1", &key, inventories))?);
        wall_index::discard_stale(&self.conn, &wall_proof);
        let adult = match wall_index::read(&self.conn, wall_index::SEALED, &wall_proof) {
            Some(known) => known,
            None => {
                let sealed: BTreeSet<_> = providers
                    .iter()
                    .flat_map(|p| &p.images)
                    .filter(|i| i.effective_rating().is_some_and(|r| scope.covers(r)))
                    .map(|i| i.sha256.clone())
                    .collect();
                wall_index::write(&self.conn, wall_index::SEALED, &wall_proof, &sealed);
                sealed
            }
        };
        let status = WorkspaceStatus {
            revision: key,
            libraries: providers.iter().map(|p| p.registration.clone()).collect(),
        };
        let snapshot = std::sync::Arc::new(Snapshot {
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
        self.cache = Some(snapshot.clone());
        Ok((snapshot, registry))
    }
}
