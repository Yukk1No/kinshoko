//! 保存入口各自记住的位置（ADR-0016）。

use std::path::Path;

use super::{DeviceLibraries, DeviceLibraryError};
use crate::SaveMemory;
use crate::library::SaveDestination;

impl DeviceLibraries {
    /// 保存入口的记忆。记住的新建位置此刻不在（移动盘没插）时这次不给，记录保留，插回来后恢复。
    pub fn save_memory(&self) -> SaveMemory {
        let mut memory = self.device.save_memory().clone();
        memory.new_library_parent = memory.new_library_parent.filter(|parent| parent.is_dir());
        memory
    }

    pub fn remember_import_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> Result<(), DeviceLibraryError> {
        Ok(self.device.remember_import_destination(destination)?)
    }

    pub fn remember_pixiv_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> Result<(), DeviceLibraryError> {
        Ok(self.device.remember_pixiv_destination(destination)?)
    }

    pub fn remember_subscription_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> Result<(), DeviceLibraryError> {
        Ok(self.device.remember_subscription_destination(destination)?)
    }

    /// 主窗口截图亲手收藏到的目标（#149）；不开放给界面直接写，由收藏命令成功后调用。
    pub fn remember_capture_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> Result<(), DeviceLibraryError> {
        Ok(self.device.remember_capture_destination(destination)?)
    }

    pub fn remember_new_library_parent(&mut self, parent: &Path) -> Result<(), DeviceLibraryError> {
        Ok(self.device.remember_new_library_parent(parent)?)
    }
}
