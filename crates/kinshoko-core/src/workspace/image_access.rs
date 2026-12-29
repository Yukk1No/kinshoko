//! 工作区图片访问授权：按快照判定字节身份与安全封印，并发放长期只读句柄。
use super::*;
use crate::palette_cache::PaletteKey;

/// 一个可见来源此刻登记的原图，见 [`Workspace::visible_originals`]。
pub(crate) struct VisibleOriginal {
    /// 登记的内容；登记的不是有效的 SHA-256 时为 `None`。
    pub(crate) key: Option<PaletteKey>,
    /// 登记的仍是请求里的那份内容。
    pub(crate) as_requested: bool,
}

impl Workspace {
    /// 在同一份快照上核对这些来源，顺序同 `targets`。没登记、断开、没有这张图、被封印（含别的
    /// 资料库里同一文件的分级）都是 `None`，不说明是哪一种。
    pub(crate) fn visible_originals(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        targets: &[WorkspaceSourceTarget],
        safe: bool,
    ) -> Result<Vec<Option<VisibleOriginal>>, CatalogError> {
        let snapshot = self.settled_snapshot(device, catalog)?;
        Ok(targets
            .iter()
            .map(|target| {
                let provider = snapshot
                    .providers
                    .iter()
                    .find(|p| p.registration.library.id == target.library_id)
                    .filter(|p| p.registration.unavailable.is_none())?;
                let image = provider.images.by_id(&target.image_id)?;
                (!safe || !snapshot.adult.contains(&image.sha256)).then(|| VisibleOriginal {
                    key: PaletteKey::from_sha256(&image.sha256),
                    as_requested: target.matches_image(image),
                })
            })
            .collect())
    }

    /// Authorize one image read for a thumbnail or display request (#123) and return its provider
    /// reader: the slow path behind [`ImageGate::authorize`]. Same checks as `contains` bracketed by
    /// an unchanged revision; the snapshot it takes is published to the gate, so the next requests
    /// take the fast path again. The reader is the shared unfiltered one (see `ImageGate`).
    pub fn image_reader(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_id: &str,
        safe: bool,
    ) -> Result<std::sync::Arc<crate::library::Library>, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let allowed = snapshot
            .identity(library_id, image_id)
            .is_some_and(|hash| !safe || !snapshot.adult.contains(hash));
        if !allowed {
            return Err(Error::UnknownImage.into());
        }
        let registration = device
            .libraries()
            .iter()
            .find(|r| r.id == library_id)
            .ok_or(Error::UnknownImage)?
            .clone();
        let library = self.provider(device, &registration)?;
        if self.snapshot(device, catalog)?.status.revision != snapshot.status.revision {
            return Err(Error::CursorExpired.into());
        }
        Ok(library)
    }
    /// 登记的提供方的长期只读句柄（[`ImageGate`]）：不按安全模式过滤，调用方按快照判断封印。
    pub(super) fn provider(
        &self,
        device: &DeviceLibraries,
        registration: &crate::RegisteredLibrary,
    ) -> Result<std::sync::Arc<crate::library::Library>, CatalogError> {
        self.gate
            .reader(registration, device.safe_mode_scope())
            .map_err(CatalogError::from)
    }
    /// O(log n) authorization after bounded provider/catalog revision checks, including trash views.
    pub fn contains(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        image_id: &str,
        safe: bool,
    ) -> Result<bool, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let Some(hash) = snapshot.identity(library_id, image_id) else {
            return Ok(false);
        };
        Ok(!safe || !snapshot.adult.contains(hash))
    }
    /// 截图收藏引用的资料库事实（读时对账，见 `desktop::reconcile`），按 `refs` 的顺序。
    /// 一次取工作区快照：每个资料库的清单只读一次（快照没变时复用），不逐图开库。
    pub fn collection_facts(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        refs: &[crate::desktop::CollectedCapture],
        safe: bool,
    ) -> Result<Vec<crate::desktop::CollectionFact>, CatalogError> {
        use crate::desktop::CollectionFact;
        self.collection_fact_batches += 1;
        let snapshot = self.snapshot(device, catalog)?;
        let order: std::collections::HashMap<&str, usize> = device
            .libraries()
            .iter()
            .enumerate()
            .map(|(order, library)| (library.id.as_str(), order))
            .collect();
        Ok(refs
            .iter()
            .map(|reference| {
                let Some(&order) = order.get(reference.library_id.as_str()) else {
                    return CollectionFact::Gone;
                };
                let Some(provider) = snapshot
                    .providers
                    .iter()
                    .find(|p| p.registration.library.id == reference.library_id)
                else {
                    return CollectionFact::Unavailable;
                };
                if provider.registration.unavailable.is_some() {
                    return CollectionFact::Unavailable;
                }
                match provider.images.by_id(&reference.image_id) {
                    None => CollectionFact::Gone,
                    Some(image) if image.deleted => CollectionFact::Gone,
                    Some(image) if safe && snapshot.adult.contains(&image.sha256) => {
                        CollectionFact::Unavailable
                    }
                    Some(_) => CollectionFact::Live { order },
                }
            })
            .collect())
    }

    /// [`Self::collection_facts`] 被调用了几次（测试核对读时对账是一批一次）。
    #[doc(hidden)]
    pub fn collection_fact_batches(&self) -> usize {
        self.collection_fact_batches
    }
}
