//! 只读核对登记的位置，与只登记、不切换（恢复出的资料库）。

use std::path::{Path, PathBuf};

use super::{DeviceLibraries, DeviceLibraryError, LibraryRegistration};
use crate::library::LibraryInfo;
use crate::{Library, RegisteredLibrary};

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
        Self::inspect(&registration.root, Some(library_id))?;
        Ok(registration.root.clone())
    }

    /// 只登记、不切换（恢复出的资料库，#69）：活动资料库与“上次打开”都不变。
    pub fn add_registration(
        &mut self,
        root: &Path,
    ) -> Result<RegisteredLibrary, DeviceLibraryError> {
        let info = Self::inspect(root, None)?;
        self.device.add(&info)?;
        Ok(registration(info))
    }

    /// 一次登记多个资料库，规则同 [`Self::add_registration`]。先核对全部位置，再一次写进登记表：
    /// 任何一个失败时一个也不登记，不会留下写了一半的登记表（#888）。
    pub fn add_registrations(
        &mut self,
        roots: &[impl AsRef<Path>],
    ) -> Result<Vec<RegisteredLibrary>, DeviceLibraryError> {
        let infos = roots
            .iter()
            .map(|root| Self::inspect(root.as_ref(), None))
            .collect::<Result<Vec<_>, _>>()?;
        self.device.add_all(&infos)?;
        Ok(infos.into_iter().map(registration).collect())
    }

    pub(super) fn inspect(
        root: &Path,
        expected: Option<&str>,
    ) -> Result<LibraryInfo, DeviceLibraryError> {
        let info = Library::inspect(root).map_err(|error| DeviceLibraryError::Unavailable {
            root: root.to_path_buf(),
            reason: error,
        })?;
        if expected.is_some_and(|id| id != info.id) {
            return Err(DeviceLibraryError::IdentityChanged {
                root: root.to_path_buf(),
            });
        }
        Ok(info)
    }
}

fn registration(info: LibraryInfo) -> RegisteredLibrary {
    RegisteredLibrary {
        id: info.id,
        name: info.name,
        root: info.root,
    }
}
