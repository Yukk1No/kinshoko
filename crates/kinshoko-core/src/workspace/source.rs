//! Explicit aggregate-source actions. Byte identity is a guard, never a fallback lookup.
use super::*;
use crate::Library;
use crate::desktop::SavedPin;
use crate::error_projection::{ErrorKind, Failure};
use crate::library::ReferenceLens;
use std::collections::{HashMap, HashSet, hash_map::Entry};
use std::sync::Arc;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkspaceSourceTarget {
    pub library_id: String,
    pub image_id: String,
    pub content_id: String,
}

impl WorkspaceSourceTarget {
    pub(super) fn matches_image(&self, image: &ProviderImage) -> bool {
        self.image_id == image.id
            && (self.content_id == image.sha256
                || (image.deleted && self.content_id == browse::copy_id(&self.library_id, image)))
    }
}

/// 同一个图库里要一起整理的来源（#290）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceSourceBatch {
    pub library_id: String,
    pub targets: Vec<WorkspaceSourceTarget>,
}

/// 按图库分组，图库按第一次出现的先后，组内去掉重复的图并保持先后。
pub fn group_sources(targets: &[WorkspaceSourceTarget]) -> Vec<WorkspaceSourceBatch> {
    let mut batches = Vec::new();
    let mut by_library = HashMap::new();
    for target in targets {
        let (index, seen) = by_library
            .entry(target.library_id.as_str())
            .or_insert_with(|| {
                batches.push(WorkspaceSourceBatch {
                    library_id: target.library_id.clone(),
                    targets: Vec::new(),
                });
                (batches.len() - 1, HashSet::new())
            });
        if seen.insert(target.image_id.as_str()) {
            batches[*index].targets.push(target.clone());
        }
    }
    batches
}

struct ReferenceReader {
    library: Arc<Library>,
    lens: Option<ReferenceLens>,
}

impl ReferenceReader {
    fn pin(&mut self, target: &WorkspaceSourceTarget) -> Result<SavedPin, CatalogError> {
        if !self.library.original_path(&target.image_id)?.is_file() {
            return Err(CatalogError::Projected(Box::new(Failure::new(
                ErrorKind::SourceOriginalMissing,
                "此来源的原图文件不可用，请连接原资料库",
            ))));
        }
        let lens = match &self.lens {
            Some(lens) => lens,
            None => self.lens.insert(ReferenceLens::open_detached(
                &self.library.info().root,
                &target.library_id,
            )?),
        };
        let image = lens.image(&target.image_id)?;
        SavedPin::reference(
            &uuid::Uuid::new_v4().simple().to_string(),
            &target.library_id,
            &image,
            None,
            crate::desktop::Placement::default(),
        )
        .map_err(|e| CatalogError::Projected(Box::new(Failure::project(e))))
    }
}

impl Workspace {
    /// Create a stable reference to the selected library and original image. Byte-identical
    /// alternatives can later help display, but do not change this saved identity.
    pub fn source_reference(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        target: &WorkspaceSourceTarget,
        safe: bool,
    ) -> Result<SavedPin, CatalogError> {
        let library = self.read_source(device, catalog, target, safe)?;
        ReferenceReader {
            library,
            lens: None,
        }
        .pin(target)
    }

    /// Preserve input positions (including repeats) for desktop placement. A failure
    /// stops only the rest of that library, leaving earlier pins in the receipt.
    pub fn source_references(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        targets: &[WorkspaceSourceTarget],
        safe: bool,
    ) -> Vec<(usize, Result<SavedPin, Failure>)> {
        if targets.is_empty() {
            return Vec::new();
        }
        let snapshot = self.snapshot(device, catalog).map_err(Failure::project);
        let mut readers = HashMap::new();
        let mut failed = HashSet::new();
        let mut results = Vec::with_capacity(targets.len());
        for (index, target) in targets.iter().enumerate() {
            let id = target.library_id.as_str();
            if failed.contains(id) {
                continue;
            }
            let pin = match &snapshot {
                Err(error) => Err(error.clone()),
                Ok(snapshot) => Self::require_in(snapshot, target, safe)
                    .and_then(|()| {
                        let reader = match readers.entry(id) {
                            Entry::Occupied(entry) => entry.into_mut(),
                            Entry::Vacant(entry) => {
                                let library = device.read(id)?;
                                library.set_safe_mode(safe);
                                entry.insert(ReferenceReader {
                                    library,
                                    lens: None,
                                })
                            }
                        };
                        reader.pin(target)
                    })
                    .map_err(Failure::project),
            };
            if pin.is_err() {
                failed.insert(id);
            }
            results.push((index, pin));
        }
        results
    }

    fn require_source(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        target: &WorkspaceSourceTarget,
        safe: bool,
    ) -> Result<(), CatalogError> {
        self.require_sources(device, catalog, std::slice::from_ref(target), safe)
    }

    /// 在同一份快照上核对每一份来源。
    fn require_sources(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        targets: &[WorkspaceSourceTarget],
        safe: bool,
    ) -> Result<(), CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        for target in targets {
            Self::require_in(&snapshot, target, safe)?;
        }
        Ok(())
    }

    fn require_in(
        snapshot: &Snapshot,
        target: &WorkspaceSourceTarget,
        safe: bool,
    ) -> Result<(), CatalogError> {
        let provider = snapshot
            .providers
            .iter()
            .find(|p| p.registration.library.id == target.library_id)
            .ok_or(Error::SourceChanged)?;
        if let Some(reason) = &provider.registration.unavailable {
            return Err(CatalogError::Projected(Box::new(reason.clone())));
        }
        let (_, image) = provider
            .images
            .locate(&target.image_id)
            .ok_or(Error::SourceChanged)?;
        let hash = &image.sha256;
        if !target.matches_image(image) {
            return Err(Error::SourceChanged.into());
        }
        if safe && snapshot.adult.contains(hash) {
            return Err(Error::UnknownImage.into());
        }
        Ok(())
    }

    /// Read the exact selected source, including all-known-source safety. No activation.
    pub fn read_source(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        target: &WorkspaceSourceTarget,
        safe: bool,
    ) -> Result<Arc<Library>, CatalogError> {
        self.require_source(device, catalog, target, safe)?;
        let library = device
            .read(&target.library_id)
            .map_err(CatalogError::from)?;
        library.set_safe_mode(safe);
        Ok(library)
    }

    /// 一次整理同一图库的多份来源（#290），用调用方按需取得的可写句柄（ADR-0008）：只核对一次，
    /// `action` 只调一次，拿到这些来源的图片 id（顺序同输入）。任何一份来源不属于句柄的图库、
    /// 或核对不过时整批都不做。不碰别的副本。
    pub fn write_sources_with<T>(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        targets: &[WorkspaceSourceTarget],
        safe: bool,
        writer: &Library,
        action: impl FnOnce(&Library, &[String]) -> Result<T, Error>,
    ) -> Result<T, CatalogError> {
        if targets.iter().any(|t| writer.info().id != t.library_id) {
            return Err(Error::SourceChanged.into());
        }
        self.require_sources(device, catalog, targets, safe)?;
        device.require_registered_writer(writer)?;
        writer.set_safe_mode(safe);
        let ids: Vec<String> = targets.iter().map(|t| t.image_id.clone()).collect();
        Ok(action(writer, &ids)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{ContentRating, ImageEdit, ImportSource};

    #[test]
    fn large_source_groups_keep_the_first_identity_per_library() {
        let mut targets = Vec::new();
        for image in 0..500 {
            for library in (0..100).rev() {
                targets.push(WorkspaceSourceTarget {
                    library_id: library.to_string(),
                    image_id: image.to_string(),
                    content_id: "first".into(),
                });
            }
        }
        targets.extend_from_within(..100);
        for target in &mut targets[50_000..] {
            target.content_id = "stale".into();
        }
        let groups = group_sources(&targets);
        assert_eq!(groups.len(), 100);
        for (i, group) in groups.iter().enumerate() {
            assert_eq!(group.library_id, (99 - i).to_string());
            assert_eq!(group.targets.len(), 500);
            for (j, target) in group.targets.iter().enumerate() {
                assert_eq!(target, &targets[j * 100 + i]);
            }
        }
    }

    #[test]
    fn reference_batch_reuses_readers_and_preserves_positions_until_each_failure() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let app = root.join("app");
        let png = root.join("same.png");
        image::RgbImage::new(4, 8).save(&png).unwrap();
        let mut device = DeviceLibraries::open(&app).unwrap();
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        for name in ["a", "b"] {
            let library = device.create(&root.join(name), name).unwrap();
            library
                .import(ImportSource {
                    paths: vec![png.clone()],
                })
                .wait();
        }
        let snapshot = workspace.snapshot(&device, &mut catalog).unwrap();
        let target = |provider: &Provider| {
            let image = provider.images.iter().next().unwrap();
            WorkspaceSourceTarget {
                library_id: provider.registration.library.id.clone(),
                image_id: image.id.clone(),
                content_id: image.sha256.clone(),
            }
        };
        let a = target(&snapshot.providers[0]);
        let b = target(&snapshot.providers[1]);
        let stale = WorkspaceSourceTarget {
            content_id: "changed".into(),
            ..a.clone()
        };
        let targets = [a.clone(), b.clone(), a.clone(), stale, a, b];
        let before = ReferenceLens::detached_opens();
        let results = workspace.source_references(&device, &mut catalog, &targets, true);
        assert_eq!(ReferenceLens::detached_opens() - before, 4);
        assert_eq!(
            results
                .iter()
                .map(|(i, r)| (*i, r.is_ok()))
                .collect::<Vec<_>>(),
            [(0, true), (1, true), (2, true), (3, false), (5, true)]
        );
        assert_ne!(
            results[0].1.as_ref().unwrap().id,
            results[2].1.as_ref().unwrap().id
        );

        let repeated = vec![targets[0].clone(); 512];
        let before = ReferenceLens::detached_opens();
        let pins = workspace.source_references(&device, &mut catalog, &repeated, true);
        assert_eq!(pins.len(), 512);
        assert!(pins.iter().all(|(_, result)| result.is_ok()));
        assert_eq!(ReferenceLens::detached_opens() - before, 2);

        // Rating one copy must veto both libraries under the shared safety snapshot.
        let writer = device.current().unwrap();
        let own = targets
            .iter()
            .find(|t| t.library_id == writer.info().id)
            .unwrap();
        writer
            .edit_batch(
                std::slice::from_ref(&own.image_id),
                &[ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                }],
            )
            .unwrap();
        let blocked = workspace.source_references(&device, &mut catalog, &targets, true);
        assert_eq!(blocked.len(), 2);
        assert!(blocked.iter().all(|(_, result)| result.is_err()));
        let allowed = workspace.source_references(&device, &mut catalog, &targets[..2], false);
        assert_eq!(allowed.len(), 2);
        assert!(allowed.iter().all(|(_, result)| result.is_ok()));
    }
}
