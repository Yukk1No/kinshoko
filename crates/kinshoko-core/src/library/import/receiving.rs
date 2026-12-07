//! 导入任务对保存文件夹的登记：任务期间这个文件夹不能删除。
use super::*;

/// 一个导入任务对保存文件夹的登记；撤下时只去掉自己那一项（同一文件夹可能有几个任务）。
pub(super) struct ReceivingFolder {
    inner: Arc<Inner>,
    folder: Option<String>,
}

impl ReceivingFolder {
    pub(super) fn enter(inner: &Arc<Inner>, folder: Option<String>) -> Self {
        if let Some(folder) = &folder {
            inner.receiving_folders().push(folder.clone());
        }
        Self {
            inner: inner.clone(),
            folder,
        }
    }

    /// 在登记表的锁里核对保存位置并登记：与删除文件夹（核对到提交都持有这把锁）不会交错。
    pub(super) fn enter_validated(
        inner: &Arc<Inner>,
        destination: &SaveDestination,
    ) -> Result<Self, Error> {
        let mut folders = inner.receiving_folders();
        save::validate(inner, destination)?;
        if let Some(folder) = &destination.folder_id {
            folders.push(folder.clone());
        }
        drop(folders);
        Ok(Self {
            inner: inner.clone(),
            folder: destination.folder_id.clone(),
        })
    }
}

impl Drop for ReceivingFolder {
    fn drop(&mut self) {
        if let Some(folder) = &self.folder {
            let mut folders = self.inner.receiving_folders();
            if let Some(at) = folders.iter().position(|f| f == folder) {
                folders.swap_remove(at);
            }
        }
    }
}
