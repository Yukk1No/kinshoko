//! Workspace resource access under the selected safe-mode and revision guarantees.

use std::fmt;
use std::panic::Location;

use super::{Hold, WorkspaceSession, lock, order};
use crate::diagnostics::HeldLock;
use crate::library::Error;
use crate::palette_cache::CacheError;
use crate::safe_mode::LensStale;
use crate::tag_catalog::{CatalogError, TagCatalog};
use crate::workspace::Workspace;
use crate::{DeviceLibraries, DeviceLibraryError};

#[derive(Debug)]
pub enum WorkspaceLensError {
    LensStale(LensStale),
    CursorExpired,
    Device(DeviceLibraryError),
    Catalog(CatalogError),
    /// 按颜色找图要的色卡读不出来。
    Palettes(CacheError),
}

impl From<LensStale> for WorkspaceLensError {
    fn from(stale: LensStale) -> Self {
        Self::LensStale(stale)
    }
}

impl From<CacheError> for WorkspaceLensError {
    fn from(error: CacheError) -> Self {
        Self::Palettes(error)
    }
}

impl From<CatalogError> for WorkspaceLensError {
    fn from(error: CatalogError) -> Self {
        match error {
            CatalogError::Library(Error::CursorExpired) => Self::CursorExpired,
            error => Self::Catalog(error),
        }
    }
}

impl fmt::Display for WorkspaceLensError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::LensStale(stale) => Error::from(*stale).fmt(f),
            Self::CursorExpired => Error::CursorExpired.fmt(f),
            Self::Device(error) => error.fmt(f),
            Self::Catalog(error) => error.fmt(f),
            Self::Palettes(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for WorkspaceLensError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Device(error) => Some(error),
            Self::Catalog(error) => Some(error),
            Self::Palettes(error) => Some(error),
            Self::LensStale(_) | Self::CursorExpired => None,
        }
    }
}

impl WorkspaceSession {
    /// Run under the guarantees selected by `hold`. `site` is the caller recorded in lock timings.
    pub fn with_lens_at<T>(
        &self,
        safe: bool,
        hold: Hold,
        site: &'static Location<'static>,
        f: impl FnOnce(&mut Workspace, &mut DeviceLibraries, &mut TagCatalog) -> Result<T, CatalogError>,
    ) -> Result<T, WorkspaceLensError> {
        let _transition = (hold == Hold::Commit).then(|| self.transition());
        let _visibility = (hold == Hold::Commit).then(|| self.visibility());
        let lens = self.safe_mode.lens_expecting(safe)?;
        let value = self.with_workspace_resources_at(site, |workspace, device, catalog| {
            if hold != Hold::Stable {
                return f(workspace, device, catalog);
            }
            let before = workspace.status(device, catalog, safe)?;
            let value = f(workspace, device, catalog)?;
            let after = workspace.status(device, catalog, safe)?;
            if before.revision != after.revision {
                return Err(Error::CursorExpired.into());
            }
            Ok(value)
        })?;
        if hold != Hold::Read {
            lens.confirm(&self.safe_mode)?;
        }
        Ok(value)
    }

    pub(super) fn with_workspace_resources_at<T>(
        &self,
        site: &'static Location<'static>,
        f: impl FnOnce(&mut Workspace, &mut DeviceLibraries, &mut TagCatalog) -> Result<T, CatalogError>,
    ) -> Result<T, WorkspaceLensError> {
        let mut libraries = self.lock_libraries_at(site);
        let device = self
            .opened(&mut libraries)
            .map_err(WorkspaceLensError::Device)?;
        self.search
            .with_catalog_at(site, |catalog| {
                let _order = order::Held::workspace();
                let waiting = std::time::Instant::now();
                let mut slot = lock(&self.workspace);
                // 不上界面：持锁计时只进运行日志
                let _held = HeldLock::acquired("工作区", site, waiting);
                if slot.is_none() {
                    let mut workspace =
                        Workspace::open_with_gate(&self.device_dir, self.gate.clone())?;
                    workspace.use_smart_folder_approx(self.search.builtin_approx().clone());
                    workspace.use_palettes(self.palettes.table.clone());
                    *slot = Some(workspace);
                }
                // 不上界面：这是工作区已经打开的内部断言
                let workspace = slot.as_mut().expect("工作区已打开");
                f(workspace, device, catalog)
            })
            .map_err(WorkspaceLensError::from)
    }
}
