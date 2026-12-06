//! 缩略图与看图的读图放行（#123、#313、#856）：读前放行，读文件在锁与可见性许可之外，读完
//! 复核视角并重新放行。
//!
//! 放行先按工作区发布的快照（[`ImageGate::authorize`]），不拿全局锁、不进许可、不重开资料库；
//! 快照不能代表现在时只让一个请求走加锁路径重取快照，其余请求等它发布后再按快照放行。读盘与
//! 派生图在许可外做，不能改用 [`super::VisibilityPermit::commit_image`]：进门会让每个缩略图
//! 都与安全模式提交、对外动作排队（ADR-0015）。
//!
//! [`ImageGate::authorize`]: crate::workspace::ImageGate::authorize

use std::panic::Location;
use std::sync::Arc;

use super::{Hold, WorkspaceLensError, WorkspaceSession};
use crate::Library;
use crate::tag_catalog::CatalogError;

/// 放行一张图的结果：这张图所在资料库的只读句柄，和这次放行走没走加锁路径。
pub struct ImageAccess {
    library: Arc<Library>,
    pub(crate) image_id: String,
    pub(crate) sha256: String,
    slow: bool,
}

impl ImageAccess {
    /// 登记的资料库长期打开的只读句柄，不按安全模式过滤（封印已由放行判断）。
    pub fn library(&self) -> &Arc<Library> {
        &self.library
    }

    /// 发布的快照不能代表现在，这次放行拿锁重取了快照。
    pub fn slow(&self) -> bool {
        self.slow
    }
}

impl WorkspaceSession {
    /// 放行一次读图：已登记、身份对得上、没被设置里的安全模式封印，且途中安全模式没有提交过。
    #[track_caller]
    pub fn authorize_image(
        &self,
        library_id: &str,
        image_id: &str,
    ) -> Result<ImageAccess, WorkspaceLensError> {
        let site = Location::caller();
        let lens = self.safe_mode.lens();
        let published = || {
            let mode = self.safe_mode.current();
            self.gate
                .authorize_with_identity(library_id, image_id, mode.on, mode.scope)
                .map(|result| result.map_err(|e| WorkspaceLensError::from(CatalogError::from(e))))
        };
        let (image, slow) = match published() {
            Some(result) => (result?, false),
            None => {
                let _refresh = self.gate.refresh();
                match published() {
                    Some(result) => (result?, false),
                    None => {
                        let safe = self.safe_mode.current().on;
                        let image = self.with_lens_at(
                            safe,
                            Hold::Read,
                            site,
                            |workspace, device, catalog| {
                                workspace.image_reader_with_identity(
                                    device, catalog, library_id, image_id, safe,
                                )
                            },
                        )?;
                        (image, true)
                    }
                }
            }
        };
        lens.confirm(&self.safe_mode)?;
        Ok(ImageAccess {
            library: image.library,
            image_id: image_id.to_owned(),
            sha256: image.sha256,
            slow,
        })
    }

    /// 读一张图：读前放行，在锁与许可之外调用 `read`（读盘、生成派生图），读完复核读前记下的
    /// 视角，并按同一道放行重新核对这张图。任一步不通过都丢掉读到的东西。
    #[track_caller]
    pub fn read_image<T, E: From<WorkspaceLensError>>(
        &self,
        library_id: &str,
        image_id: &str,
        read: impl FnOnce(&ImageAccess) -> Result<T, E>,
    ) -> Result<T, E> {
        let lens = self.safe_mode.lens();
        let access = self.authorize_image(library_id, image_id)?;
        let value = read(&access)?;
        lens.confirm(&self.safe_mode)
            .map_err(WorkspaceLensError::from)?;
        if self.authorize_image(library_id, image_id)?.sha256 != access.sha256 {
            return Err(WorkspaceLensError::CursorExpired.into());
        }
        Ok(value)
    }
}
