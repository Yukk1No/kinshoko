//! 框选完成：在可见性提交门内再核对一次冻结的来源，解码、写截图历史，再钉住或复制。

use kinshoko_core::error_projection::ErrorKind;
use std::time::Duration;
#[cfg(debug_assertions)]
use std::time::Instant;

use kinshoko_core::desktop::{
    CaptureAction, CaptureError, CaptureOutcome, CaptureSelection, Region, ScreenRect,
};
use kinshoko_core::diagnostics::LogEvent;
use kinshoko_core::reference_groups::ReferenceSource;
use kinshoko_core::session::Grant;
use kinshoko_core::{VisibilityPermit, WorkspaceSession};
use tauri::{AppHandle, Manager};

use super::CloseOnDrop;
use super::session::{Pending, transition};
use crate::blocking;
use crate::command_error::CommandError;
use crate::desktop::{
    clipboard::{CopyRequest, PreparedImage},
    history_changed, lock, pins, state,
};
use crate::ui_text::Text;

/// Recheck the frozen source after decoding, while the final visibility permit is held.
/// The frozen geometry remains authoritative; later scrolling does not change its crop.
fn validate_source(
    app: &AppHandle,
    pending: &Pending,
    selected: ScreenRect,
) -> Result<(), CommandError> {
    let mut candidates = pending
        .references
        .iter()
        .filter(|surface| surface.selection.reference_region(selected).is_some());
    let surface = match (candidates.next(), candidates.next()) {
        (Some(surface), None) => surface,
        _ => return Ok(()), // Ordinary screen selection, as in CaptureSelection::finish.
    };
    let kinshoko_core::desktop::PinContent::Reference {
        library_id,
        image_id,
        source_width,
        source_height,
    } = &surface.selection.pin.content
    else {
        return Err(CaptureError::SourceChanged.into());
    };
    if surface.window == "main" {
        // Includes the strictest rating of every known byte-identical provider.
        crate::library::visible_source(app, library_id, image_id)?;
    } else if !pins::capture_source_open(app, &surface.selection.pin.id)
        || (surface.hwnd.is_none() && app.get_webview_window(&surface.window).is_none())
    {
        return Err(CommandError::new(
            ErrorKind::CaptureSourceClosed,
            "参考图已关闭，请重新框选",
        ));
    }
    let image = crate::library::with_references(app, |sources| sources.image(library_id, image_id))
        .map_err(CaptureError::SourceUnavailable)?;
    if image.width != *source_width || image.height != *source_height {
        return Err(CaptureError::SourceChanged.into());
    }
    let safe = crate::library::safe_mode_on(app);
    let mut veils = lock(&state(app).veils).clone();
    // This function also runs before decoding, outside the commit gate. Adjust only
    // this local view; committed veil mutations are serialized by visibility authority.
    veils.set_safe_mode(safe);
    veils.set_scope(crate::library::safe_mode_scope(app));
    if veils.veiled(&surface.selection.pin, Some(image.sealed)) {
        return Err(CaptureError::Sealed.into());
    }
    Ok(())
}

fn failure_notice(action: CaptureAction, error: &ErrorKind, saved: bool) -> Text {
    match (action, saved, error) {
        (CaptureAction::Copy, true, ErrorKind::ClipboardPartlyWritten { .. }) => {
            Text::CapturePartialSaved
        }
        (CaptureAction::Copy, true, _) => Text::CaptureCopySaved,
        (CaptureAction::Pin, true, _) => Text::CapturePinSaved,
        (CaptureAction::Copy, false, _) => Text::CaptureCopyFailed,
        (CaptureAction::Pin, false, _) => Text::CapturePinFailed,
    }
}

/// 框选完成。`region` 是相对显示器的物理像素。
#[tauri::command]
pub async fn finish_capture(
    app: AppHandle,
    region: Region,
    action: CaptureAction,
    token: String,
) -> Result<(), CommandError> {
    crate::desktop::timing("finish.begin");
    let Some(pending) = transition(&app, |s| s.confirm(&token)) else {
        return Err(CommandError::new(
            ErrorKind::NoCaptureInProgress,
            "没有进行中的截图",
        ));
    };
    // 框选窗口留到结果可用（剪贴板写好／钉图已显示）才隐藏，期间页面显示进度（#127）：
    // 读大原图可能要一秒左右，先关掉窗口会让人以为按键没生效。
    let request = matches!(action, CaptureAction::Copy).then(CopyRequest::begin);
    blocking::command(move || {
        // 出错甚至 panic 也要结束会话、隐藏窗口，否则之后的 F1 都被当成还在截。
        let close = CloseOnDrop(&app, &token);
        let started = std::time::Instant::now();
        let origin = pending.origin;
        let mut saved = false;
        let result = finish_blocking(&app, pending, region, action, request, &mut saved);
        if let Ok(Some(pin)) = &result {
            pins::wait_shown(&app, pin, Duration::from_secs(5));
            // 框选窗口关掉时系统把激活交还给原来的窗口；它若是置顶窗口就会盖住新钉图。
            // 隐藏与交还激活都是异步的：等它们做完再放上来。
            drop(close);
            std::thread::sleep(Duration::from_millis(150));
            pins::raise(&app, pin);
        } else if let Err(error) = &result {
            drop(close);
            pins::notice_at_cursor(&app, failure_notice(action, error.kind(), saved), origin);
        }
        match &result {
            Ok(_) => crate::run_log::record(LogEvent::CaptureFinished {
                ms: crate::run_log::ms_since(started),
            }),
            Err(e) => crate::run_log::warn("截图收尾失败", e),
        }
        result.map(|_| ())
    })
    .await
}

/// 完成一次框选：解码、提交并产生结果。钉住时返回新钉图的 id。
fn finish_blocking(
    app: &AppHandle,
    pending: Pending,
    region: Region,
    action: CaptureAction,
    request: Option<CopyRequest<'_>>,
    saved: &mut bool,
) -> Result<Option<String>, CommandError> {
    let references: Vec<_> = pending
        .references
        .iter()
        .map(|s| s.selection.clone())
        .collect();
    let selection = CaptureSelection {
        screen: &pending.screen,
        origin: pending.origin,
        region,
        references: &references,
    };
    let at = selection.screen_rect().map_err(CommandError::from)?;
    super::check_grant(crate::library::workspace_session(app), &pending.grant)?;
    validate_source(app, &pending, at)?;
    // Only the final validation grants authority. Do not keep the veil mutex through
    // original decoding: a mode commit must be able to revoke while this work runs.
    let veils = lock(&state(app).veils).clone();
    #[cfg(debug_assertions)]
    let prepare_started = Instant::now();
    #[cfg(debug_assertions)]
    eprintln!("capture.source.prepare.begin at={}", now_ms());
    let draft = crate::library::with_references(app, |sources| {
        selection.prepare(
            action,
            &uuid::Uuid::new_v4().simple().to_string(),
            sources,
            &veils,
        )
    })?;
    #[cfg(debug_assertions)]
    eprintln!(
        "capture.source.prepare.end at={} ms={}",
        now_ms(),
        prepare_started.elapsed().as_millis()
    );
    // PNG compression and DIBV5 conversion finish before taking visibility authority.
    // Revocation can return while these expensive, discardable preparations are running.
    let clipboard = draft
        .clipboard_image()
        .map(PreparedImage::prepare)
        .transpose()?;
    crate::desktop::timing("finish.prepared");
    // Mode/settings, source edits, providers and automatic ratings share this commit gate.
    // Only history persistence and the actual OS/pin side effect occur within it.
    let committed = commit_frozen(
        crate::library::workspace_session(app),
        &pending.grant,
        || {
            validate_source(app, &pending, at)?;
            let outcome = draft
                .commit_with_history(|prepared| lock(&state(app).history).add_prepared(prepared))?;
            *saved = true;
            history_changed(app);
            Ok(match outcome {
                CaptureOutcome::PinReference(pin) => {
                    Some(pins::open_reference_selection(app, pin, at)?)
                }
                CaptureOutcome::CopyReference(_) | CaptureOutcome::CopyCapture(_) => {
                    clipboard
                        .expect("copy draft prepared clipboard formats")
                        .commit_for(app, request.expect("copy confirmed before dispatch"))?;
                    None
                }
                CaptureOutcome::PinCapture(entry) => Some(pins::open(
                    app,
                    &entry,
                    ScreenRect {
                        width: entry.width,
                        height: entry.height,
                        ..at
                    },
                )?),
            })
        },
    );
    crate::desktop::timing(&format!("finish.end ok={}", committed.is_ok()));
    committed
}

/// 门内最终复核：授权仍有效才在可见性许可内调用 `apply`（写截图历史、钉住或写剪贴板），
/// 否则报安全模式已变化，什么都不提交。
fn commit_frozen<T>(
    session: &WorkspaceSession,
    grant: &Grant,
    apply: impl FnOnce() -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    VisibilityPermit::commit_grant(session, grant, |_| super::safe_mode_changed(), |_| apply())
}

#[cfg(debug_assertions)]
fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use kinshoko_core::WorkspaceSession;
    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::library::{SafeMode, TagTranslations};
    use kinshoko_core::search::CatalogSearch;
    use serde_json::json;

    use super::super::check_grant;
    use super::*;

    #[test]
    fn failure_notices_only_offer_recovery_after_history_was_written() {
        use CaptureAction::{Copy, Pin};
        let write = ErrorKind::ClipboardWriteFailed {
            detail: String::new(),
        };
        let partial = ErrorKind::ClipboardPartlyWritten {
            detail: String::new(),
        };
        assert_eq!(failure_notice(Copy, &write, true), Text::CaptureCopySaved);
        assert_eq!(
            failure_notice(Copy, &partial, true),
            Text::CapturePartialSaved
        );
        assert_eq!(
            failure_notice(Pin, &ErrorKind::PinClosed, true),
            Text::CapturePinSaved
        );
        assert_eq!(
            failure_notice(Copy, &ErrorKind::ClipboardNoWindow, false),
            Text::CaptureCopyFailed
        );
        assert_eq!(
            failure_notice(Pin, &ErrorKind::CaptureSafeModeChanged, false),
            Text::CapturePinFailed
        );
    }

    fn session(dir: &tempfile::TempDir) -> WorkspaceSession {
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        WorkspaceSession::new(app, SafeMode::from(false), search)
    }

    fn wire(error: CommandError) -> (serde_json::Value, String) {
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    /// 框选期间安全模式变了：锁外预检尽早放弃，门内复核拒绝提交，两处都报同一代码与原文。
    #[test]
    fn a_stale_grant_commits_nothing_and_reports_the_mode_change() {
        let dir = tempfile::tempdir().unwrap();
        let session = session(&dir);
        let grant = session.grant();
        check_grant(&session, &grant).unwrap();
        assert_eq!(commit_frozen(&session, &grant, || Ok(7)).unwrap(), 7);

        session
            .visibility()
            .try_commit_safe_mode(|mode| mode.on = true, |_| Ok::<_, ()>(()))
            .unwrap();
        let changed = (
            json!({ "code": "captureSafeModeChanged" }),
            "安全模式已变化，请重新框选".to_owned(),
        );
        assert_eq!(wire(check_grant(&session, &grant).unwrap_err()), changed);
        let applied = Cell::new(false);
        let rejected = commit_frozen(&session, &grant, || {
            applied.set(true);
            Ok(())
        });
        assert_eq!(wire(rejected.unwrap_err()), changed);
        assert!(
            !applied.get(),
            "a stale grant must not reach history, pins or the clipboard"
        );

        let fresh = session.grant();
        assert_eq!(commit_frozen(&session, &fresh, || Ok(8)).unwrap(), 8);
    }
}
