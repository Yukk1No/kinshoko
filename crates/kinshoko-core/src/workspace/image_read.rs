//! 单图详情的读取（#424）与整理的写入（#425）：都按（资料库，图）寻址。读取不切换任何句柄；
//! 写入用调用方按需取得的可写句柄。可见性复核与安全模式封印都在 `visible_snapshot` 这一处。
use super::*;
use crate::Library;
use crate::library::{ImageDetail, PermanentDeletePreview};
use crate::reference_groups::ReferenceGroupUsage;
use crate::safe_mode::SafeModeState;
use crate::tag_catalog::CatalogImageTags;

/// 快照建到一半提供方又变了（导入收尾、后台打标）时重取几次，不把这种竞争报给界面。
const SNAPSHOT_ATTEMPTS: u32 = 3;

impl Workspace {
    /// Check each contribution separately so a stale image cannot block its siblings.
    pub fn undo_import_batch(
        &mut self,
        device: &mut DeviceLibraries,
        catalog: &mut TagCatalog,
        safe: bool,
        library_id: &str,
        task_id: &str,
        groups: &dyn ReferenceGroupUsage,
    ) -> Result<crate::library::ImportUndoResult, CatalogError> {
        let snapshot = self.snapshot_for_library(device, catalog, library_id)?;
        let owner = library_id.to_owned();
        Ok(
            device.undo_import_batch(library_id, task_id, groups, move |id| {
                snapshot.visible_source(&owner, id, safe)
            })?,
        )
    }

    pub fn image_detail(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        library_id: &str,
        image_id: &str,
    ) -> Result<ImageDetail, CatalogError> {
        self.read_visible_image(
            device,
            catalog,
            safe_mode,
            library_id,
            image_id,
            |_, _, l| Ok(l.image(image_id)?),
        )
    }

    /// Resolve membership before ordinary search and pagination, at the same
    /// provider revision as the effective tags. Never expose a hidden member.
    pub fn image_set_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        library_id: &str,
        set_key: &str,
        lang: &str,
    ) -> Result<Vec<TagLabel>, CatalogError> {
        let expected = safe_mode.snapshot();
        let safe = safe_mode.current().on;
        let snapshot = self.snapshot_for_library(device, catalog, library_id)?;
        let index = snapshot
            .providers
            .iter()
            .position(|p| p.registration.library.id == library_id)
            .ok_or(Error::UnknownImage)?;
        let provider = &snapshot.providers[index];
        // Membership is independent of the lens. Recheck visibility before reading tags.
        let pages = snapshot.local_view(false).pages.get_or_init(|| {
            snapshot
                .providers
                .iter()
                .map(|_| Default::default())
                .collect()
        });
        let sets = pages[index].get_or_init(|| {
            SetPages::new(
                provider
                    .images
                    .iter()
                    .map(|image| snapshot.image_set_page(image).map(|set| set.key.as_str())),
            )
        });
        let ids: Vec<_> = sets
            .members(set_key)
            .iter()
            .map(|&i| &provider.images[i])
            .filter(|image| !image.deleted && snapshot.visible_source(library_id, &image.id, safe))
            .map(|image| image.id.clone())
            .collect();
        let (first, rest) = ids.split_first().ok_or(Error::UnknownImage)?;
        let library = device
            .resolve(library_id, safe)
            .map_err(CatalogError::from)?;
        let mut memberships = library
            .provider_tags(rest, &[], (provider.list, provider.revision))?
            .ok_or(Error::CursorExpired)?;
        let mut tags: Vec<_> = catalog
            .resolved_image_tags(&library, first, lang, false)?
            .image
            .tags
            .into_iter()
            .map(|entry| entry.tag)
            .collect();
        let catalog_view = snapshot.query_catalog(safe);
        let keys = snapshot.mapping_slots().get(library_id);
        let key = |id: &str| {
            keys?
                .get(id)
                .map(|&i| catalog_view.mappings[i].catalog_id.as_str())
        };
        // Prefer a literal common membership to one present only as an alias.
        // The seed must retain every local ID until all other pages are read.
        let mut exact = tags
            .iter()
            .map(|tag| tag.id.clone())
            .collect::<BTreeSet<_>>();
        for id in rest {
            let member = memberships.take(id);
            let locals = member.iter().collect::<BTreeSet<_>>();
            let shared = member
                .iter()
                .filter_map(|local| key(local))
                .collect::<BTreeSet<_>>();
            exact.retain(|local| locals.contains(local));
            tags.retain(|tag| {
                locals.contains(&tag.id) || key(&tag.id).is_some_and(|key| shared.contains(key))
            });
            if tags.is_empty() {
                break;
            }
        }
        tags.sort_by_key(|tag| (!exact.contains(&tag.id), !tag.has_external));
        let mut seen = BTreeSet::new();
        tags.retain(|tag| key(&tag.id).is_none_or(|key| seen.insert(key)));
        tags.sort_by(|a, b| (a.namespace, &a.name, &a.id).cmp(&(b.namespace, &b.name, &b.id)));
        if !safe_mode.still(&expected) {
            return Err(Error::LensChanged.into());
        }
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        Ok(tags)
    }

    pub fn image_tags(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        library_id: &str,
        image_id: &str,
        lang: &str,
    ) -> Result<CatalogImageTags, CatalogError> {
        self.read_visible_image(
            device,
            catalog,
            safe_mode,
            library_id,
            image_id,
            |_, c, l| c.image_tags(l, image_id, lang),
        )
    }

    /// 读这张图的内容。读之前和读之后各核对一次：资料库已移除、图不存在或已被封印（含别的资料库
    /// 里同一文件的分级）时都是 [`Error::UnknownImage`]；其间安全模式有过提交时丢弃结果，
    /// 报 [`Error::LensChanged`]。不比较修订号：别的图在变不影响这张图的读取。
    pub fn read_visible_image<T>(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        library_id: &str,
        image_id: &str,
        read: impl FnOnce(&mut Self, &mut TagCatalog, &Library) -> Result<T, CatalogError>,
    ) -> Result<T, CatalogError> {
        let expected = safe_mode.snapshot();
        let safe = safe_mode.current().on;
        let ids = [image_id.to_owned()];
        self.require_visible_images(device, catalog, library_id, &ids, safe)?;
        let library = device
            .resolve(library_id, safe)
            .map_err(CatalogError::from)?;
        let value = read(self, catalog, &library)?;
        self.require_visible_images(device, catalog, library_id, &ids, safe)?;
        if !safe_mode.still(&expected) {
            return Err(Error::LensChanged.into());
        }
        Ok(value)
    }

    /// 把 `action` 写到 `writer` 的资料库。写之前在同一份快照上核对这些图都可见，规则同
    /// [`Self::read_visible_image`]；有一张不可见时整批都不写。句柄由调用方按需取得（ADR-0008）。
    pub fn write_visible_images<T>(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        writer: &Library,
        image_ids: &[String],
        action: impl FnOnce(&Library) -> Result<T, Error>,
    ) -> Result<T, CatalogError> {
        let safe = safe_mode.current().on;
        self.require_visible_images(device, catalog, &writer.info().id, image_ids, safe)?;
        device.require_registered_writer(writer)?;
        writer.set_safe_mode(safe);
        Ok(action(writer)?)
    }

    fn require_visible_images(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_ids: &[String],
        safe: bool,
    ) -> Result<(), CatalogError> {
        self.visible_snapshot(device, catalog, library_id, image_ids, safe)
            .map(drop)
    }

    /// 核对过这些图都可见的那份快照。接着要从快照里读内容时用它，不另取一份：
    /// 两次之间别的资料库里的同一文件可能刚被评成成人级。
    pub(super) fn visible_snapshot(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_ids: &[String],
        safe: bool,
    ) -> Result<std::sync::Arc<Snapshot>, CatalogError> {
        let snapshot = self.snapshot_for_library(device, catalog, library_id)?;
        if image_ids
            .iter()
            .any(|id| !snapshot.visible_source(library_id, id, safe))
        {
            return Err(Error::UnknownImage.into());
        }
        Ok(snapshot)
    }

    /// Emptying a library's trash uses its deletion order but only previews
    /// members permitted by the current workspace, including offline ratings.
    pub fn preview_empty_trash(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        library: &Library,
        groups: &dyn ReferenceGroupUsage,
    ) -> Result<PermanentDeletePreview, CatalogError> {
        let expected = safe_mode.snapshot();
        let safe = safe_mode.current().on;
        let library_id = &library.info().id;
        let snapshot = self.snapshot_for_library(device, catalog, library_id)?;
        device.require_registered_writer(library)?;
        let preview = snapshot.preview_trash(library, safe, groups)?;
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        if !safe_mode.still(&expected) {
            return Err(Error::LensChanged.into());
        }
        Ok(preview)
    }

    /// Per-library visible IDs, affected groups and confirmation tokens for the existing
    /// permanent-delete flow. A change during preflight invalidates the whole preview.
    pub fn preview_all_trash(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe_mode: &SafeModeState,
        groups: &dyn ReferenceGroupUsage,
    ) -> Result<BTreeMap<String, PermanentDeletePreview>, CatalogError> {
        let expected = safe_mode.snapshot();
        let safe = safe_mode.current().on;
        let snapshot = self.snapshot(device, catalog)?;
        let mut previews = BTreeMap::new();
        for provider in &snapshot.providers {
            if provider.registration.unavailable.is_some() {
                continue;
            }
            let id = &provider.registration.library.id;
            // Never change the mode on the shared ImageGate reader.
            let library = device.read(id)?;
            let preview = snapshot.preview_trash(&library, safe, groups)?;
            if !preview.image_ids.is_empty() {
                previews.insert(id.clone(), preview);
            }
        }
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        if !safe_mode.still(&expected) {
            return Err(Error::LensChanged.into());
        }
        Ok(previews)
    }

    /// 取快照，提供方正在变时重取几次（[`SNAPSHOT_ATTEMPTS`]）。
    pub(super) fn settled_snapshot(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
    ) -> Result<std::sync::Arc<Snapshot>, CatalogError> {
        let mut attempts = 1;
        loop {
            match self.snapshot(device, catalog) {
                Err(CatalogError::Library(Error::CursorExpired))
                    if attempts < SNAPSHOT_ATTEMPTS =>
                {
                    attempts += 1;
                }
                result => return result,
            }
        }
    }

    fn snapshot_for_library(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
    ) -> Result<std::sync::Arc<Snapshot>, CatalogError> {
        let snapshot = self.settled_snapshot(device, catalog)?;
        let provider = snapshot
            .providers
            .iter()
            .find(|p| p.registration.library.id == library_id)
            .ok_or(Error::UnknownImage)?;
        if let Some(reason) = &provider.registration.unavailable {
            return Err(CatalogError::Projected(Box::new(reason.clone())));
        }
        Ok(snapshot)
    }
}

impl Snapshot {
    fn preview_trash(
        &self,
        library: &Library,
        safe: bool,
        groups: &dyn ReferenceGroupUsage,
    ) -> Result<PermanentDeletePreview, CatalogError> {
        library.set_safe_mode(safe);
        let mut ids = library.trash_ids()?;
        ids.retain(|id| self.visible_source(&library.info().id, id, safe));
        Ok(library.preview_permanent_delete(&ids, groups)?)
    }

    fn visible_source(&self, library_id: &str, image_id: &str, safe: bool) -> bool {
        self.identity(library_id, image_id)
            .is_some_and(|hash| !safe || !self.adult.contains(hash))
    }
}
