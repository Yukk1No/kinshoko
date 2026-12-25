//! Workspace adapter: detached provider reads, revisions and global safe-mode boundaries.

mod frozen_delete;
pub(super) use frozen_delete::*;

use super::selection_commands::with_selection;
use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::diagnostics::took;
use kinshoko_core::session::WorkspaceLensError;
use kinshoko_core::workspace::selection::{
    ActionChunk, SelectionCursor, SelectionHandle, SelectionMutation, SelectionPage, SelectionSeed,
    SelectionSummary,
};
use kinshoko_core::workspace::{
    WorkspaceCard, WorkspaceDirectories, WorkspaceQuery, WorkspaceStatus,
};

/// 主窗口不可见或最小化时的兜底重检间隔：平时由窗口恢复/聚焦事件即时唤醒，超时仅防漏发。
const INACTIVE_RECHECK: std::time::Duration = std::time::Duration::from_secs(10);

#[derive(Default)]
pub(super) struct MonitorWake {
    seq: std::sync::Mutex<u64>,
    condvar: std::sync::Condvar,
}

impl MonitorWake {
    fn wake(&self) {
        let mut seq = lock(&self.seq);
        *seq = seq.wrapping_add(1);
        self.condvar.notify_all();
    }

    pub(super) fn snapshot(&self) -> u64 {
        *lock(&self.seq)
    }

    fn wait_timeout(&self, seen: &mut u64, timeout: std::time::Duration) -> bool {
        let guard = lock(&self.seq);
        let (guard, _) = self
            .condvar
            .wait_timeout_while(guard, timeout, |seq| *seq == *seen)
            .unwrap_or_else(|e| e.into_inner());
        if *guard != *seen {
            *seen = *guard;
            true
        } else {
            false
        }
    }
}

pub(crate) fn wake_on_notice<R: Runtime>(app: &AppHandle<R>, notice: &AppNotice) {
    if matches!(
        notice,
        AppNotice::Library(
            LibraryEvent::VocabularyChanged { .. }
                | LibraryEvent::ImagesChanged { .. }
                | LibraryEvent::ListStale { .. }
                | LibraryEvent::SafeModeChanged { .. }
                | LibraryEvent::TaskFinished { .. }
        ) | AppNotice::WritableLibraryChanged(_)
            | AppNotice::RegistryChanged
            | AppNotice::LibraryWriteCommitted
            | AppNotice::CaptureCollectionCommitted
            | AppNotice::TagGroupsChanged
            | AppNotice::PersonalApproxChanged
            | AppNotice::CatalogLabelsChanged(_)
            | AppNotice::MainWindowActivated
            | AppNotice::SafeModeCommitted(_)
            | AppNotice::ApplicationSettingsRestored(_)
            | AppNotice::TaggingStatus(_)
    ) {
        app.state::<LibraryState>().workspace_wake.wake();
    }
}

/// 后台状态轮询的退避状态机：无变化时逐档退避到上限，收到变化或复位后回到初始间隔。
#[derive(Debug, Clone, Copy)]
struct PollBackoff {
    step: usize,
}

impl PollBackoff {
    const STEPS_MS: [u64; 4] = [1500, 3000, 5000, 10_000];

    fn new() -> Self {
        Self { step: 0 }
    }

    fn current(self) -> std::time::Duration {
        std::time::Duration::from_millis(Self::STEPS_MS[self.step])
    }

    fn on_change(&mut self) {
        self.step = 0;
    }

    fn on_unchanged(&mut self) {
        if self.step + 1 < Self::STEPS_MS.len() {
            self.step += 1;
        }
    }

    fn reset(&mut self) {
        self.step = 0;
    }
}

fn main_window_active<R: Runtime>(app: &AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window(crate::shell::MAIN_WINDOW) else {
        return false;
    };
    window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
}

/// 后台监控的一轮步进：主窗口不可见或最小化时跳过轮询、重置退避并等待唤醒（带兜底重检超时）；
/// 活跃时执行一次状态核对，再按结果退避或等待下一次唤醒。
fn monitor_step(
    wake: &MonitorWake,
    wake_seq: &mut u64,
    backoff: &mut PollBackoff,
    active: bool,
    inactive_wait: std::time::Duration,
    poll: impl FnOnce() -> bool,
) {
    if !active {
        backoff.reset();
        // 主窗口关闭、隐藏或最小化时不碰全局锁，等待窗口恢复/聚焦事件即时唤醒；
        // 保留兜底超时重检窗口状态，防止平台漏发恢复事件时永久沉睡。
        let _ = wake.wait_timeout(wake_seq, inactive_wait);
        return;
    }
    if poll() {
        backoff.on_change();
    } else {
        backoff.on_unchanged();
    }
    if wake.wait_timeout(wake_seq, backoff.current()) {
        backoff.reset();
    }
}

pub(super) fn monitor<R: Runtime>(app: AppHandle<R>) {
    std::thread::Builder::new()
        .name("kinshoko-workspace-events".into())
        .spawn(move || {
            let state = app.state::<LibraryState>();
            let wake = &state.workspace_wake;
            let mut previous = None;
            let mut backoff = PollBackoff::new();
            let mut wake_seq = wake.snapshot();
            loop {
                monitor_step(
                    wake,
                    &mut wake_seq,
                    &mut backoff,
                    main_window_active(&app),
                    INACTIVE_RECHECK,
                    || poll(&app, &mut previous),
                );
            }
        })
        .expect("workspace event monitor");
}

fn poll<R: Runtime>(app: &AppHandle<R>, previous: &mut Option<String>) -> bool {
    let Ok(status) = app
        .state::<LibraryState>()
        .session
        .with_current_lens(WorkspaceLensError::from, |w, d, c, safe| {
            w.status(d, c, safe)
        })
    else {
        return false;
    };
    if previous.as_ref() == Some(&status.revision) {
        return false;
    }
    *previous = Some(status.revision.clone());
    publish(app, AppNotice::WorkspaceChanged(status));
    true
}
#[tauri::command]
pub(super) async fn workspace_status<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
) -> Result<WorkspaceStatus, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| workspace.status(device, catalog, safe_mode),
    )
    .await
}
// Wire type depends on the opt-in flag. The command generator exports both forms.
type WorkspaceBrowseReply = tauri::ipc::Response;

#[tauri::command]
pub(super) async fn workspace_browse<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    safe_mode: bool,
    packed: Option<bool>,
) -> Result<WorkspaceBrowseReply, CommandError> {
    blocking::command(move || {
        use tauri::ipc::{InvokeResponseBody, Response};
        let started = std::time::Instant::now();
        let state = app.state::<LibraryState>();
        let reply = if packed.unwrap_or(false) {
            state
                .session
                .browse_packed(safe_mode, &query)
                .map(|(count, bytes)| (count, InvokeResponseBody::Raw(bytes)))
        } else {
            state
                .session
                .browse_json(safe_mode, &query)
                .map(|(count, json)| (count, InvokeResponseBody::Json(json)))
        };
        match reply {
            Ok((count, body)) => {
                took("浏览：一页", started, Some(count));
                Ok(Response::new(body))
            }
            Err(error) => {
                took("浏览：失败", started, None);
                Err(CommandError::from(error))
            }
        }
    })
    .await
}
#[tauri::command]
pub(super) async fn workspace_selection_freeze<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    query: WorkspaceQuery,
    seed: SelectionSeed,
) -> Result<SelectionSummary, CommandError> {
    with_selection(app, safe_mode, move |session, grant| {
        Ok(session.freeze_selection_from(grant, &query, seed)?)
    })
    .await
}

#[tauri::command]
pub(super) async fn workspace_selection_mutate<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    handle: SelectionHandle,
    mutation: SelectionMutation,
) -> Result<SelectionSummary, CommandError> {
    with_selection(app, safe_mode, move |session, grant| {
        Ok(session.mutate_selection(grant, handle, mutation)?)
    })
    .await
}

#[tauri::command]
pub(super) async fn workspace_selection_summary<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    handle: SelectionHandle,
    ids: Option<Vec<String>>,
    rows: Option<Vec<usize>>,
) -> Result<SelectionPage, CommandError> {
    with_selection(app, safe_mode, move |session, grant| {
        Ok(session.selection_page(
            grant,
            handle,
            ids.as_deref().unwrap_or_default(),
            rows.as_deref().unwrap_or_default(),
        )?)
    })
    .await
}

#[tauri::command]
pub(super) async fn workspace_selection_action_chunk<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    handle: SelectionHandle,
    cursor: Option<SelectionCursor>,
    limit: usize,
    on_chunk: tauri::ipc::Channel<ActionChunk>,
    library_id: Option<String>,
) -> Result<(), CommandError> {
    with_selection(app, safe_mode, move |session, grant| {
        session.resolve_action_in(
            grant,
            handle,
            cursor,
            limit,
            library_id.as_deref(),
            |chunk| on_chunk.send(chunk).map_err(CommandError::system),
        )?
    })
    .await
}

#[tauri::command]
pub(super) async fn workspace_selection_release<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    handle: SelectionHandle,
) -> Result<(), CommandError> {
    with_selection(app, safe_mode, move |session, grant| {
        Ok(session.release_selection(grant, handle)?)
    })
    .await
}

#[tauri::command]
pub(super) async fn workspace_selection_chunk<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    safe_mode: bool,
    start: Option<[usize; 2]>,
    compact: Option<bool>,
    leading_cursor: Option<bool>,
) -> Result<tauri::ipc::Response, CommandError> {
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        let chunk = w.selection_chunk(d, c, &query, safe_mode, start)?;
        if leading_cursor == Some(true) {
            chunk.encode_with_continuation()
        } else if compact.unwrap_or(false) {
            chunk.encode_compact()
        } else {
            chunk.encode()
        }
    })
    .await
    .map(tauri::ipc::Response::new)
}
#[tauri::command]
pub(super) async fn workspace_select_all<R: Runtime>(
    app: AppHandle<R>,
    query: WorkspaceQuery,
    safe_mode: bool,
    selected_ids: Option<std::collections::HashSet<String>>,
) -> Result<Vec<WorkspaceCard>, CommandError> {
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        w.selection_cards(d, c, &query, safe_mode, selected_ids.as_ref())
    })
    .await
}
#[tauri::command]
pub(super) async fn workspace_resolve<R: Runtime>(
    app: AppHandle<R>,
    input: SearchInput,
    lang: String,
    safe_mode: bool,
) -> Result<ConditionTree, CommandError> {
    crate::run_log::record(LogEvent::SearchResolved {
        terms: input.conditions.len().min(u32::MAX as usize) as u32,
    });
    let catalog = app.state::<LibraryState>().search().clone();
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        w.resolve(d, c, &input, &lang, safe_mode, catalog.builtin_approx())
    })
    .await
}
#[tauri::command]
pub(super) async fn workspace_candidates<R: Runtime>(
    app: AppHandle<R>,
    text: String,
    lang: String,
    limit: u32,
    safe_mode: bool,
) -> Result<Vec<Candidate>, CommandError> {
    let catalog = app.state::<LibraryState>().search().clone();
    verbs::lens(app, safe_mode, Hold::Stable, move |w, d, c| {
        w.candidates(
            d,
            c,
            &text,
            &lang,
            limit as usize,
            safe_mode,
            catalog.builtin_approx(),
        )
    })
    .await
}
/// 给 `library_id` 里的图挑标签的候选（#425）。修订号变了不算失败：导入收尾时也要能挑标签。
#[tauri::command]
pub(super) async fn workspace_library_candidates<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    text: String,
    lang: String,
    limit: u32,
    safe_mode: bool,
) -> Result<Vec<Candidate>, CommandError> {
    let catalog = app.state::<LibraryState>().search().clone();
    verbs::lens(app, safe_mode, Hold::Confirmed, move |w, d, c| {
        w.library_candidates(
            d,
            c,
            &library_id,
            &text,
            &lang,
            limit as usize,
            safe_mode,
            catalog.builtin_approx(),
        )
    })
    .await
}
/// Read any registered source without activating it. Safety includes every known byte-identical copy
/// ([`kinshoko_core::WorkspaceSession::visible_source`]).
#[track_caller]
pub(super) fn read<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
    image_id: &str,
) -> Result<Arc<Library>, CommandError> {
    Ok(app
        .state::<LibraryState>()
        .session
        .visible_source(library_id, image_id)?)
}
/// 一张图的详情。详情、标签、文件夹的可见性复核与安全模式封印都在 core（#424）。
#[tauri::command]
pub(super) async fn image<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_id: String,
) -> Result<ImageDetail, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.image_detail(d, c, state.safe_mode(), &library_id, &image_id)
            })
            .map_err(CommandError::from)
    })
    .await
}

/// 一张图的标签与统一标签身份，名称按界面语言 `lang`。
#[tauri::command]
pub(super) async fn catalog_image_tags<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_id: String,
    lang: String,
) -> Result<CatalogImageTags, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.image_tags(d, c, state.safe_mode(), &library_id, &image_id, &lang)
            })
            .map_err(CommandError::from)
    })
    .await
}

#[tauri::command]
pub(super) async fn image_set_tags<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    set_key: String,
    lang: String,
) -> Result<Vec<kinshoko_core::library::TagLabel>, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.image_set_tags(d, c, state.safe_mode(), &library_id, &set_key, &lang)
            })
            .map_err(CommandError::from)
    })
    .await
}

/// 详情面板选中几张时的汇总：标签、文件夹与分级各有几张。
#[tauri::command]
pub(super) async fn selection_overview<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_ids: Vec<String>,
    lang: String,
) -> Result<kinshoko_core::workspace::SelectionOverview, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.selection_overview(d, c, state.safe_mode(), &library_id, &image_ids, &lang)
            })
            .map_err(CommandError::from)
    })
    .await
}

/// 全部图片里张数最多的一般标签：详情面板没有选中图片时列出。
#[tauri::command]
pub(super) async fn workspace_top_tags<R: Runtime>(
    app: AppHandle<R>,
    lang: String,
    limit: usize,
    safe_mode: bool,
) -> Result<Vec<kinshoko_core::workspace::TagTally>, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| {
            workspace.top_tags(device, catalog, &lang, limit, safe_mode)
        },
    )
    .await
}

/// 一张图的卡片，与图片墙同样构成（钉图“在 Kinshoko 中打开”用）：查看器里的整理按它核对来源。
#[tauri::command]
pub(super) async fn workspace_card<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_id: String,
    safe_mode: bool,
) -> Result<WorkspaceCard, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| {
            workspace.card(device, catalog, &library_id, &image_id, safe_mode)
        },
    )
    .await
}

#[tauri::command]
pub(super) async fn workspace_tag_groups<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    lang: String,
    safe_mode: bool,
) -> Result<Vec<TagGroupView>, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| {
            workspace.tag_groups(device, catalog, &library_id, &lang, safe_mode)
        },
    )
    .await
}
#[tauri::command]
pub(super) async fn workspace_sidebar<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    safe_mode: bool,
) -> Result<Sidebar, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| {
            workspace.sidebar(device, catalog, &library_id, safe_mode)
        },
    )
    .await
}
#[tauri::command]
pub(super) async fn workspace_directories<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
) -> Result<WorkspaceDirectories, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| workspace.directories(device, catalog, safe_mode),
    )
    .await
}

#[cfg(test)]
// The mock window belongs in test support, outside the production WebView source scan.
#[path = "../../tests/support/workspace_command_errors.rs"]
mod command_error_tests;
#[cfg(test)]
mod tests;
