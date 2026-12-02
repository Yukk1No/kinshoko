//! 两段式浏览（#313、#364、#868）：锁里只取当页的行，占位图在锁外读，读完再取一次锁按修订号
//! 复核这一页，最后复核安全模式代次。读盘慢时不拖住缩略图请求（ADR-0015）。
//!
//! 两次取锁之间修订号变了得到游标过期，安全模式提交过得到视角失效。第一页另有一次防饥饿重试
//! （[`WorkspaceSession::browse`]）：导入接连发布时，第一页可能每次都过期。

use std::panic::Location;
use std::time::Instant;

use super::{Hold, WorkspaceLensError, WorkspaceSession};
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
        mut placeholders: impl FnMut(&mut PendingPage, &ImageGate),
    ) -> Result<WorkspacePage, WorkspaceLensError> {
        let started = Instant::now();
        let page = self.browse_once(started, safe, query, &mut placeholders);
        match page {
            Err(error) if query.cursor.is_none() && cursor_expired(&error) => {
                self.browse_first_page_again(started, safe, query, &mut placeholders)
            }
            page => page,
        }
    }

    /// 防饥饿重试：持可见性许可再浏览一次。许可与导入、包与复制的分级发布是同一个门。
    fn browse_first_page_again(
        &self,
        started: Instant,
        safe: bool,
        query: &WorkspaceQuery,
        placeholders: &mut impl FnMut(&mut PendingPage, &ImageGate),
    ) -> Result<WorkspacePage, WorkspaceLensError> {
        let _visibility = self.visibility();
        self.browse_once(started, safe, query, placeholders)
    }

    /// 浏览一次：先记视角，锁里取行，锁外读占位图，再取锁复核修订号，最后复核视角。
    /// 不用 `Hold::Stable`：复核页面本身就核对修订号。
    fn browse_once(
        &self,
        started: Instant,
        safe: bool,
        query: &WorkspaceQuery,
        placeholders: &mut impl FnMut(&mut PendingPage, &ImageGate),
    ) -> Result<WorkspacePage, WorkspaceLensError> {
        let lens = self.safe_mode.lens();
        let mut pending = self.with_lens_at(safe, Hold::Read, Location::caller(), |w, d, c| {
            took("浏览：等资源锁", started, None);
            w.browse_rows(d, c, query, safe)
        })?;
        let reading = Instant::now();
        placeholders(&mut pending, &self.gate);
        took("浏览：读占位图", reading, None);
        let page = self.with_lens_at(safe, Hold::Read, Location::caller(), |w, d, c| {
            w.confirm(d, c, pending)
        })?;
        lens.confirm(&self.safe_mode)?;
        Ok(page)
    }
}

/// 与界面收到的错误代码 `cursorExpired` 一致：包在目录或登记表错误里的游标过期也算。
fn cursor_expired(error: &WorkspaceLensError) -> bool {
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
