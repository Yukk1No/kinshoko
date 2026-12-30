//! 按颜色找图的命令（v1.3.1）：预告张数、颜色分布、看图取色的预览，和后台补色的启停。
//! 带颜色条件的浏览还是 [`super::workspace`] 的 `workspace_browse`。
//!
//! 规则都在 [`kinshoko_core::WorkspaceSession`]：先过位置与安全模式，锁外准备、进门复核。这里只转发，
//! 并给后台补色一条线程。

use super::*;
use kinshoko_core::library::ColorTolerance;
use kinshoko_core::session::PaletteFillStatus;
use kinshoko_core::workspace::{
    ColorCounts, ColorFilter, ColorPreview, ColorSpread, WorkspaceQuery,
};

/// 在 `query` 的位置里，换成 `filters` 的每一组条件各有几张，顺序同 `filters`。`query` 自己的颜色
/// 条件不参加。
#[tauri::command]
pub(super) async fn color_counts<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    filters: Vec<ColorFilter>,
    safe_mode: bool,
) -> Result<ColorCounts, CommandError> {
    blocking::command(move || {
        let session = &app.state::<LibraryState>().session;
        Ok(session.count_colors(safe_mode, &query, &filters)?)
    })
    .await
}

/// `query` 的位置里各种颜色有多少张。
#[tauri::command]
pub(super) async fn color_spread<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    safe_mode: bool,
) -> Result<ColorSpread, CommandError> {
    blocking::command(move || {
        let session = &app.state::<LibraryState>().session;
        Ok(session.color_spread(safe_mode, &query)?)
    })
    .await
}

/// `query` 的位置里和 `color` 同色的有几张，和最接近的 `limit` 张。
#[tauri::command]
pub(super) async fn color_preview<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    color: [u8; 3],
    tolerance: ColorTolerance,
    limit: u32,
    safe_mode: bool,
) -> Result<ColorPreview, CommandError> {
    blocking::command(move || {
        let session = &app.state::<LibraryState>().session;
        Ok(session.color_preview(safe_mode, &query, color, tolerance, limit)?)
    })
    .await
}

/// 在后台为 `query` 的位置补齐色卡，马上返回。同一个位置正在补时不另起，换了位置就取代旧的。
#[tauri::command]
pub(super) async fn palette_fill_start<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    safe_mode: bool,
) -> Result<PaletteFillStatus, CommandError> {
    blocking::command(move || {
        let session = &app.state::<LibraryState>().session;
        if let Some(job) = session.start_palette_fill(safe_mode, &query)? {
            let app = app.clone();
            // 起不来时放下 `job`，这一批就算取消。
            std::thread::Builder::new()
                .name("kinshoko-palettes".into())
                .spawn(move || {
                    let session = &app.state::<LibraryState>().session;
                    session.run_palette_fill(job, || publish(&app, AppNotice::PaletteFillChanged));
                })
                .map_err(CommandError::system)?;
        }
        Ok(session.palette_fill_status(safe_mode)?)
    })
    .await
}

/// 停下后台补色；已经写好的留着。
#[tauri::command]
pub(super) async fn palette_fill_cancel<R: Runtime>(app: AppHandle<R>) -> Result<(), CommandError> {
    blocking::command(move || {
        stop_palettes(&app);
        publish(&app, AppNotice::PaletteFillChanged);
        Ok(())
    })
    .await
}

#[tauri::command]
pub(super) async fn palette_fill_status<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
) -> Result<PaletteFillStatus, CommandError> {
    blocking::command(move || {
        let session = &app.state::<LibraryState>().session;
        Ok(session.palette_fill_status(safe_mode)?)
    })
    .await
}

/// 应用退出、安装更新、换库与取消登记时停下补色。只置取消标记，不等：正在解码的一张最多做完，
/// 一批在一个事务里写，不会留下半批。
pub(crate) fn stop_palettes<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<LibraryState>() {
        state.session.cancel_palette_fill();
    }
}

#[cfg(test)]
mod tests;
