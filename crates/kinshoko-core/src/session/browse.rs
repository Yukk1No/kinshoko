//! 两段式浏览（#313、#364、#868）：锁里取得不可变的浏览结果，锁外组装卡片、读占位图和编码，读完再取一次锁按修订号
//! 复核这一页，最后复核安全模式代次。读盘慢时不拖住缩略图请求（ADR-0015）。
//!
//! 两次取锁之间修订号变了得到游标过期，安全模式提交过得到视角失效。第一页另有一次防饥饿重试
//! （[`WorkspaceSession::browse`]）：导入接连发布时，第一页可能每次都过期。

use std::panic::Location;
use std::time::Instant;

use super::{Hold, VisibilityPermit, WorkspaceLensError, WorkspaceSession};
use crate::DeviceLibraryError;
use crate::diagnostics::took;
use crate::error_projection::ErrorKind;
use crate::library::Error;
use crate::tag_catalog::CatalogError;
use crate::workspace::{ImageGate, PendingPage, WorkspacePage, WorkspaceQuery};

impl WorkspaceSession {
    /// 浏览一页。`placeholders` 在一切锁与许可之外为这一页读占位图，应用壳传
    /// [`PendingPage::fill_placeholders`]。第一页（没有游标）游标过期时，进可见性许可再浏览一次：
    /// 其间导入等不到发布，这一次能读完；后续页的旧游标照常过期。取行与复核两段各按本文件里的
    /// 行记等锁、持锁时间，运行日志里能分开。
    pub fn browse(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        placeholders: impl FnMut(&mut PendingPage, &ImageGate),
    ) -> Result<WorkspacePage, WorkspaceLensError> {
        self.browse_project(safe, query, true, placeholders, Ok)
    }

    /// 同 [`Self::browse`]，排出的结果不留着翻页：给墙旁边的小预览用。
    pub(super) fn browse_aside(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        placeholders: impl FnMut(&mut PendingPage, &ImageGate),
    ) -> Result<WorkspacePage, WorkspaceLensError> {
        self.browse_project(safe, query, false, placeholders, Ok)
    }

    /// 在资源锁外准备返回值，再按快照、筛选与安全视角复核。第一页过期时一并重做准备。
    pub fn browse_packed(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<(usize, Vec<u8>), WorkspaceLensError> {
        self.browse_project(safe, query, true, PendingPage::fill_placeholders, |page| {
            Ok((page.cards.len(), page.encode_packed()?))
        })
    }

    /// 旧 JSON 命令同样在最终复核之前完成序列化。
    pub fn browse_json(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
    ) -> Result<(usize, String), WorkspaceLensError> {
        self.browse_project(safe, query, true, PendingPage::fill_placeholders, |page| {
            Ok((page.cards.len(), serde_json::to_string(&page)?))
        })
    }

    fn browse_project<T>(
        &self,
        safe: bool,
        query: &WorkspaceQuery,
        keep: bool,
        mut placeholders: impl FnMut(&mut PendingPage, &ImageGate),
        mut project: impl FnMut(WorkspacePage) -> Result<T, CatalogError>,
    ) -> Result<T, WorkspaceLensError> {
        let started = Instant::now();
        let grant = self.grant_expecting(safe)?;
        let colored = query.colors.as_ref().is_some_and(|c| !c.is_empty());
        self.settled(safe, query, colored, &grant, |held| {
            let window = self.with_lens_at(safe, Hold::Read, Location::caller(), |w, d, c| {
                took("浏览：等资源锁", started, None);
                w.browse_window(d, c, query, safe)
            })?;
            let reading = Instant::now();
            let mut pending = window.materialize(query);
            if !keep {
                pending = pending.uncached();
            }
            placeholders(&mut pending, &self.gate);
            took("浏览：读占位图", reading, None);
            let value = project(pending.page)?;
            let finish = |_: &VisibilityPermit<'_>| {
                self.with_lens_at(safe, Hold::Read, Location::caller(), |w, d, c| {
                    w.confirm_page(d, c, pending.proof)
                })?;
                Ok(value)
            };
            match held {
                Some(permit) => finish(permit),
                None => {
                    VisibilityPermit::commit_grant(self, &grant, WorkspaceLensError::from, finish)
                }
            }
        })
    }
}

/// 与界面收到的错误代码 `cursorExpired` 一致：包在目录或登记表错误里的游标过期也算。
pub(super) fn cursor_expired(error: &WorkspaceLensError) -> bool {
    match error {
        WorkspaceLensError::CursorExpired
        | WorkspaceLensError::Device(DeviceLibraryError::Library(Error::CursorExpired)) => true,
        WorkspaceLensError::Catalog(CatalogError::Device(error)) => {
            matches!(**error, DeviceLibraryError::Library(Error::CursorExpired))
        }
        WorkspaceLensError::Catalog(CatalogError::Projected(error)) => {
            error.kind == ErrorKind::CursorExpired
        }
        _ => false,
    }
}
