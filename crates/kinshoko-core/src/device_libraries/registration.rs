//! 只读核对登记的位置，与只登记、不切换（恢复出的资料库）。

use std::path::{Path, PathBuf};

use super::{DeviceLibraries, DeviceLibraryError, LibraryRegistration};
use crate::library::LibraryInfo;
use crate::{Library, RegisteredLibrary};

/// 恢复出的资料库：恢复时定下的身份与位置。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoredLocation {
    pub id: String,
    pub root: PathBuf,
}

/// 核对过、等着写进登记表的资料库。只从 [`DeviceLibraries::inspect_restored`] 得到。
#[derive(Debug)]
pub struct InspectedLibraries(Vec<LibraryInfo>);

impl DeviceLibraries {
    pub fn registrations(&self) -> Vec<LibraryRegistration> {
        Self::inspect_registrations(self.libraries())
    }

    /// 检查登记表的副本。调用方先放开活动库状态锁，网络盘的 I/O 不阻塞正常库操作。
    pub fn inspect_registrations(libraries: &[RegisteredLibrary]) -> Vec<LibraryRegistration> {
        libraries
            .iter()
            .map(|library| LibraryRegistration {
                library: library.clone(),
                unavailable: Self::inspect(&library.root, Some(&library.id))
                    .err()
                    .map(crate::error_projection::Failure::project),
            })
            .collect()
    }

    /// 在资源管理器中打开图库（#114）：登记的位置，且那里仍是这个图库。移动盘拔出、搬家或
    /// 换成了别的库时报原因（与登记检查相同的文案）。只读检查，调用方先放开登记表的锁。
    pub fn library_folder(
        libraries: &[RegisteredLibrary],
        library_id: &str,
    ) -> Result<PathBuf, DeviceLibraryError> {
        let registration = libraries
            .iter()
            .find(|entry| entry.id == library_id)
            .ok_or(DeviceLibraryError::UnknownLibrary)?;
        Self::identity(&registration.root, Some(library_id), |reason| {
            DeviceLibraryError::Unavailable {
                root: registration.root.clone(),
                reason,
            }
        })?;
        Ok(registration.root.clone())
    }

    /// 只登记、不切换（恢复出的资料库，#69）：活动资料库与“上次打开”都不变。
    pub fn add_registration(
        &mut self,
        root: &Path,
    ) -> Result<RegisteredLibrary, DeviceLibraryError> {
        let info = Self::inspect(root, None)?;
        self.device.add(&info)?;
        Ok(RegisteredLibrary {
            id: info.id,
            name: info.name,
            root: info.root,
        })
    }

    /// 核对恢复出的资料库都还在原处、身份没变，用不了的连同原因交回；已在 `registered` 里的跳过。要读
    /// 磁盘，位置可能在断开的网络盘上：调用方先放开登记表的锁，核对完再交给 [`Self::add_registrations`]。
    pub fn inspect_restored(
        registered: &[RegisteredLibrary],
        restored: &[RestoredLocation],
    ) -> (
        InspectedLibraries,
        Vec<(RestoredLocation, DeviceLibraryError)>,
    ) {
        let mut usable = Vec::new();
        let mut unavailable = Vec::new();
        for entry in restored {
            if registered.iter().any(|l| l.id == entry.id) {
                continue;
            }
            match Self::inspect(&entry.root, Some(&entry.id)) {
                Ok(info) => usable.push(info),
                Err(error) => unavailable.push((entry.clone(), error)),
            }
        }
        (InspectedLibraries(usable), unavailable)
    }

    /// 把核对过的资料库一次写进登记表，返回新写进的个数；写不进去时一个也不登记（#888）。不读资料库，
    /// 可以在锁里调用。
    ///
    /// 可以重复调用：已经登记的跳过，不改它现在的位置（核对期间画师可能已自己打开或移动过它）。
    pub fn add_registrations(
        &mut self,
        InspectedLibraries(mut infos): InspectedLibraries,
    ) -> Result<usize, DeviceLibraryError> {
        infos.retain(|info| !self.libraries().iter().any(|l| l.id == info.id));
        self.device.add_all(&infos)?;
        Ok(infos.len())
    }

    /// Upgrade exactly the confirmed registration, including an inactive restored
    /// library. A stale confirmation cannot follow a move or re-register a removed one.
    pub fn upgrade_registered(
        &self,
        expected: &RegisteredLibrary,
    ) -> Result<Option<PathBuf>, DeviceLibraryError> {
        if !self.libraries().contains(expected) || !self.registration_version().is_current()? {
            return Err(DeviceLibraryError::StaleLibrary);
        }
        Self::upgrade_selected(expected)
    }

    /// The folder picker can also point to a library that is not registered here.
    /// Only the confirmed identity can be activated, including on retry.
    pub fn upgrade_and_register(
        &mut self,
        expected: &RegisteredLibrary,
    ) -> Result<(std::sync::Arc<Library>, Option<PathBuf>), DeviceLibraryError> {
        let backup = Self::upgrade_selected(expected)?;
        self.close_import_preview(None);
        let opened = self.open_at(&expected.root, Some(&expected.id))?;
        Ok((opened, backup))
    }

    fn upgrade_selected(
        expected: &RegisteredLibrary,
    ) -> Result<Option<PathBuf>, DeviceLibraryError> {
        let (info, _) = Self::identity(
            &expected.root,
            Some(&expected.id),
            DeviceLibraryError::Library,
        )?;
        Library::upgrade_at(&info.root, &info.id).map_err(DeviceLibraryError::Library)
    }

    // Old formats still have an identity, so folder lookup and upgrade stop here.
    fn identity(
        root: &Path,
        expected: Option<&str>,
        error: impl FnOnce(crate::library::Error) -> DeviceLibraryError,
    ) -> Result<(LibraryInfo, rusqlite::Connection), DeviceLibraryError> {
        let pair = Library::inspect_connection(root).map_err(error)?;
        if expected.is_some_and(|id| !Self::matches_location(&pair.0, id, root)) {
            return Err(DeviceLibraryError::IdentityChanged {
                root: root.to_owned(),
            });
        }
        Ok(pair)
    }

    pub(super) fn inspect(
        root: &Path,
        expected: Option<&str>,
    ) -> Result<LibraryInfo, DeviceLibraryError> {
        let unavailable = |reason| DeviceLibraryError::Unavailable {
            root: root.to_path_buf(),
            reason,
        };
        let (info, conn) = Self::identity(root, expected, unavailable)?;
        if !crate::library::is_current(&conn).map_err(unavailable)? {
            return Err(unavailable(crate::library::Error::OutdatedLibrary));
        }
        Ok(info)
    }
}
