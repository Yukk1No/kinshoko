//! 导入任务对保存文件夹的登记：任务期间这个文件夹不能删除。
use super::*;

/// 一个导入任务对保存文件夹的登记；撤下时只去掉自己那一项（同一文件夹可能有几个任务）。
pub(super) struct ReceivingFolder {
    pub(super) inner: Arc<Inner>,
    pub(super) destination: SaveDestination,
}

impl ReceivingFolder {
    pub(super) fn register(&self) {
        if let Some(folder) = &self.destination.folder_id {
            self.inner.receiving_folders().push(folder.clone());
        }
    }

    // Validate and register under the same lock as folder deletion.
    pub(super) fn validated(
        inner: Arc<Inner>,
        destination: SaveDestination,
    ) -> Result<Self, Error> {
        let mut folders = inner.receiving_folders();
        save::validate(&inner, &destination)?;
        if let Some(folder) = &destination.folder_id {
            folders.push(folder.clone());
        }
        drop(folders);
        Ok(Self { inner, destination })
    }
}

impl Drop for ReceivingFolder {
    fn drop(&mut self) {
        if let Some(folder) = &self.destination.folder_id {
            let mut folders = self.inner.receiving_folders();
            if let Some(at) = folders.iter().position(|f| f == folder) {
                folders.swap_remove(at);
            }
        }
    }
}
