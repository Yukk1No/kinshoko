//! Receipt projection uses the same all-known-provider inventory as ordinary browsing.
use super::*;
use crate::{ImportTaskSnapshot, library::ImportOutcome};
use std::collections::{HashMap, HashSet};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

#[derive(Clone)]
struct PreviewEntry {
    image_id: String,
    sha256: String,
}
pub(crate) struct ImportPreviewAuthorization {
    id: String,
    pub(crate) task_id: String,
    library_id: String,
    revision: String,
    provider_index: usize,
    // Only completed receipts are admitted. Their contents are immutable, and
    // dismiss_import revokes this very Arc before removing its task.
    entries: HashMap<String, PreviewEntry>,
    active: AtomicBool,
}
/// An opaque read. Decoding can run without retaining the task/device registry lock.
/// Its result cannot expose bytes until completion revalidates the context.
pub struct PreparedImportPreview {
    authorization: Arc<ImportPreviewAuthorization>,
    entry: PreviewEntry,
    library: Arc<crate::Library>,
    target_px: u32,
}
pub struct ResolvedImportPreview {
    authorization: Arc<ImportPreviewAuthorization>,
    entry: PreviewEntry,
    content: ImportPreviewContent,
}
pub struct ImportPreviewContent {
    bytes: Vec<u8>,
    guard: Option<ImportPreviewChunkGuard>,
}
impl ImportPreviewContent {
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}
struct ImportPreviewChunkGuard {
    authorization: Arc<ImportPreviewAuthorization>,
    library: Arc<crate::Library>,
    revision: (i64, i64),
}
impl PreparedImportPreview {
    pub fn resolve(self) -> Result<ResolvedImportPreview, CatalogError> {
        if !self.authorization.active.load(Ordering::SeqCst) {
            return Err(Error::LensChanged.into());
        }
        let bytes = self.library.read_import_duplicate(
            &self.entry.image_id,
            &self.entry.sha256,
            self.target_px,
        )?;
        if !self.authorization.active.load(Ordering::SeqCst) {
            return Err(Error::LensChanged.into());
        }
        Ok(ResolvedImportPreview {
            authorization: self.authorization,
            entry: self.entry,
            content: ImportPreviewContent { bytes, guard: None },
        })
    }
}
impl DeviceLibraries {
    /// Publish one bounded part of a previously resolved receipt; callers serialize this
    /// action with their visibility transitions. The callback is the actual side effect.
    pub fn commit_import_preview_chunk(
        &mut self,
        content: &ImportPreviewContent,
        offset: usize,
        max_bytes: usize,
        safe: bool,
        send: impl FnOnce(&[u8]) -> Result<(), CatalogError>,
    ) -> Result<usize, CatalogError> {
        let guard = content.guard.as_ref().ok_or(Error::LensChanged)?;
        if !safe {
            self.close_import_preview(Some(&guard.authorization.id));
        }
        if !safe
            || !guard.authorization.active.load(Ordering::SeqCst)
            || !self
                .import_preview
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &guard.authorization))
        {
            return Err(Error::LensChanged.into());
        }
        // Use the retained read-only provider's cheap revision check. The real task owner
        // already revokes this same authorization on dismissal or provider/context changes.
        if guard.library.provider_revision()? != guard.revision {
            self.close_import_preview(Some(&guard.authorization.id));
            return Err(Error::SourceChanged.into());
        }
        if offset > content.bytes.len() {
            return Err(Error::SourceChanged.into());
        }
        let end = offset
            .saturating_add(max_bytes.max(1))
            .min(content.bytes.len());
        send(&content.bytes[offset..end])?;
        Ok(end)
    }
    /// Close this preview or revoke every preview when its UI context is lost.
    /// A late close for an older session cannot cancel newer explicit consent.
    pub fn close_import_preview(&mut self, session_id: Option<&str>) -> bool {
        if let Some(preview) = self
            .import_preview
            .take_if(|p| session_id.is_none_or(|id| id == p.id))
        {
            preview.active.store(false, Ordering::SeqCst);
            return true;
        }
        false
    }
}
fn duplicate(snapshot: &Snapshot, image: &ProviderImage, outcome: &ImportOutcome) -> bool {
    // Each (library, image ID) occurs once. The snapshot's exact SHA index includes
    // this row and all other sources, including trash and offline inventories.
    matches!(
        outcome,
        ImportOutcome::Merged { .. } | ImportOutcome::Refreshed { .. }
    ) || snapshot.by_sha256()[&image.sha256].len() > 1
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ImportPreviewSession {
    pub id: String,
    pub items: Vec<String>,
}

impl Workspace {
    /// A finishing owner needs just its own receipt, under the same visibility
    /// rules as the list, without cloning every earlier import batch.
    pub fn import_receipt(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        safe: bool,
        task_id: &str,
    ) -> Result<Option<ImportTaskSnapshot>, CatalogError> {
        let mut receipt = device.import_task(task_id);
        self.project_receipts(device, catalog, safe, receipt.as_mut_slice())?;
        Ok(receipt)
    }

    /// Explicit consent for a completed, backend-owned receipt.
    pub fn open_import_preview(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        task_id: &str,
        safe: bool,
    ) -> Result<ImportPreviewSession, CatalogError> {
        device.close_import_preview(None);
        if !safe {
            return Err(Error::LensChanged.into());
        }
        let receipt = device
            .import_task(task_id)
            .filter(|receipt| receipt.destination.library_id == library_id && !receipt.finishing)
            .ok_or(Error::SourceChanged)?;
        let report = receipt.report.ok_or(Error::SourceChanged)?;
        let snapshot = self.snapshot(device, catalog)?;
        let provider_index = snapshot
            .provider_index(library_id)
            .ok_or(Error::SourceChanged)?;
        let provider = &snapshot.providers[provider_index];
        if provider.registration.unavailable.is_some() {
            return Err(Error::SourceChanged.into());
        }
        let mut entries = HashMap::new();
        let mut seen = HashSet::new();
        for item in report.items {
            let Some(id) = item.outcome.image_id() else {
                continue;
            };
            let Some(image) = provider.images.by_id(id).filter(|image| !image.deleted) else {
                continue;
            };
            if snapshot.adult.contains(&image.sha256)
                && duplicate(&snapshot, image, &item.outcome)
                && seen.insert(&image.id)
            {
                entries.insert(
                    uuid::Uuid::new_v4().simple().to_string(),
                    PreviewEntry {
                        image_id: image.id.clone(),
                        sha256: image.sha256.clone(),
                    },
                );
            }
        }
        if entries.is_empty() {
            return Err(Error::UnknownImage.into());
        }
        let authorization = Arc::new(ImportPreviewAuthorization {
            id: uuid::Uuid::new_v4().simple().to_string(),
            task_id: task_id.into(),
            library_id: library_id.into(),
            revision: snapshot.status.revision.clone(),
            provider_index,
            entries,
            active: AtomicBool::new(true),
        });
        let session = ImportPreviewSession {
            id: authorization.id.clone(),
            items: authorization.entries.keys().cloned().collect(),
        };
        device.import_preview = Some(authorization);
        Ok(session)
    }
    fn validate_import_preview(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        authorization: &Arc<ImportPreviewAuthorization>,
        entry: &PreviewEntry,
        safe: bool,
    ) -> Result<ImportPreviewChunkGuard, CatalogError> {
        if !safe {
            device.close_import_preview(Some(&authorization.id));
        }
        let valid = safe
            && authorization.active.load(Ordering::SeqCst)
            && device
                .import_preview
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, authorization));
        if !valid {
            return Err(Error::LensChanged.into());
        }
        let snapshot = self.snapshot(device, catalog)?;
        if snapshot.status.revision != authorization.revision {
            authorization.active.store(false, Ordering::SeqCst);
            return Err(Error::SourceChanged.into());
        }
        // The revision binds provider order and inventory. Recheck the requested
        // receipt row against the current snapshot on both sides of decoding.
        let provider = snapshot
            .providers
            .get(authorization.provider_index)
            .filter(|p| {
                p.registration.library.id == authorization.library_id
                    && p.registration.unavailable.is_none()
            })
            .ok_or(Error::SourceChanged)?;
        let image = provider
            .images
            .by_id(&entry.image_id)
            .ok_or(Error::SourceChanged)?;
        let sealed = snapshot.adult.contains(&image.sha256);
        if image.deleted || image.sha256 != entry.sha256 || !sealed {
            return Err(Error::SourceChanged.into());
        }
        Ok(ImportPreviewChunkGuard {
            authorization: authorization.clone(),
            library: self.provider(device, &provider.registration.library)?,
            revision: (provider.list, provider.revision),
        })
    }
    pub fn prepare_import_preview(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        session_id: &str,
        item_id: &str,
        safe: bool,
        target_px: u32,
    ) -> Result<PreparedImportPreview, CatalogError> {
        let authorization = device
            .import_preview
            .as_ref()
            .filter(|p| p.id == session_id)
            .cloned()
            .ok_or(Error::LensChanged)?;
        if !safe {
            device.close_import_preview(Some(session_id));
            return Err(Error::LensChanged.into());
        }
        let entry = authorization
            .entries
            .get(item_id)
            .cloned()
            .ok_or(Error::UnknownImage)?;
        let guard = self.validate_import_preview(device, catalog, &authorization, &entry, safe)?;
        Ok(PreparedImportPreview {
            authorization,
            entry,
            library: guard.library,
            target_px: target_px.clamp(1, 4096),
        })
    }
    /// Authorization is checked after decoding and file reads, immediately before bytes leave.
    pub fn complete_import_preview(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        resolved: ResolvedImportPreview,
        safe: bool,
    ) -> Result<ImportPreviewContent, CatalogError> {
        let guard = self.validate_import_preview(
            device,
            catalog,
            &resolved.authorization,
            &resolved.entry,
            safe,
        )?;
        // Keep the independent live identity check, but read just the indexed row.
        // Never adopt a newer revision between validation and the first chunk.
        let path = guard.library.info().root.join(crate::library::DB_FILE);
        let conn = crate::sqlite::read_only(crate::library::sqlite_path(&path)?)?;
        let current: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM image WHERE id=?1 AND sha256=?2 AND deleted_at IS NULL)
                AND (SELECT id FROM library)=?3",
            params![
                resolved.entry.image_id,
                resolved.entry.sha256,
                resolved.authorization.library_id
            ],
            |row| row.get(0),
        )?;
        if !current || guard.library.provider_revision()? != guard.revision {
            return Err(Error::SourceChanged.into());
        }
        let mut content = resolved.content;
        content.guard = Some(guard);
        Ok(content)
    }
    pub fn import_receipts(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        safe: bool,
    ) -> Result<Vec<ImportTaskSnapshot>, CatalogError> {
        let mut receipts = device.import_tasks();
        self.project_receipts(device, catalog, safe, &mut receipts)?;
        Ok(receipts)
    }

    fn project_receipts(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        safe: bool,
        receipts: &mut [ImportTaskSnapshot],
    ) -> Result<(), CatalogError> {
        if !safe || receipts.is_empty() {
            return Ok(());
        }
        let snapshot = self.snapshot(device, catalog)?;
        let available: HashMap<_, _> = snapshot
            .providers
            .iter()
            .filter(|p| p.registration.unavailable.is_none())
            .map(|p| (p.registration.library.id.as_str(), &p.images))
            .collect();
        for receipt in receipts {
            let Some(report) = &mut receipt.report else {
                continue;
            };
            let images = available.get(receipt.destination.library_id.as_str());
            let mut hidden = false;
            for item in &report.items {
                let Some(id) = item.outcome.image_id() else {
                    continue;
                };
                let image = images.and_then(|images| images.by_id(id));
                let Some(image) = image else {
                    hidden = true;
                    continue;
                };
                let sealed = snapshot.adult.contains(&image.sha256);
                hidden |= sealed;
                if image.deleted || sealed {
                    let repeated = duplicate(&snapshot, image, &item.outcome);
                    report.trash_duplicates |= repeated && image.deleted;
                    report.sealed_duplicates |= repeated && !image.deleted;
                }
            }
            if hidden {
                *report = std::mem::take(report).without_content_details();
                // The completed total minus retained failures would reveal a sealed-only
                // success count. Live task progress remains in the existing task owner.
                receipt.progress = Default::default();
            }
        }
        Ok(())
    }
}
