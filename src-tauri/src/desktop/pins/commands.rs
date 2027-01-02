//! 钉图的命令：钉剪贴板、钉截图与参考图，以及菜单动作共用的缩放、旋转与确认显示。

use super::*;
use crate::desktop::ClipboardSource;

use crate::blocking;
use crate::ui_text::{self, Text};

/// 光标处的一个点，作为钉剪贴板和从历史钉住时的“原位置”。
pub(super) fn at_cursor(
    app: &AppHandle,
    width: u32,
    height: u32,
) -> Result<ScreenRect, CommandError> {
    let cursor = app.cursor_position().map_err(CommandError::system)?;
    Ok(ScreenRect {
        x: cursor.x.floor() as i32,
        y: cursor.y.floor() as i32,
        width,
        height,
    })
}

/// Store the clipboard image in capture history before placing the pin.
pub(super) fn pin_from_clipboard(
    app: &AppHandle,
    source: ClipboardSource,
) -> Result<(), CommandError> {
    let image = super::super::image_actions::clipboard_image()?;
    // 剪贴板图片不带显示器配置文件，按 sRGB 解释。
    let prepared =
        kinshoko_core::desktop::CaptureHistory::prepare(&Screenshot { image, icc: None })?;
    let entry = lock(&state(app).history).add_prepared(prepared)?;
    history_changed(app);
    let at = at_cursor(app, entry.width, entry.height)?;
    let screen = match source {
        ClipboardSource::Pointer => None,
        ClipboardSource::Tray => monitor_at(at.x, at.y).or_else(primary_monitor).map(|m| m.0),
    };
    if let Some(m) = screen {
        let mut pin = capture_pin_at(&entry, at.x, at.y);
        pin.placement.scale = initial_scale(entry.width, entry.height, m);
        (pin.placement.x, pin.placement.y) = source.origin(
            (at.x, at.y),
            Some((m.x, m.y, m.width, m.height)),
            pin.window_size(),
        );
        add_and_open(app, pin)?;
        history_changed(app);
    } else {
        open(app, &entry, at)?;
    }
    Ok(())
}

/// F1 和 F3 没有钉图可以承载提示。取不到光标时仍在指定屏幕显示。
pub(in crate::desktop) fn notice_at_cursor(app: &AppHandle, key: Text, fallback: (i32, i32)) {
    let at = app.cursor_position().map_or(fallback, |cursor| {
        (cursor.x.floor() as i32, cursor.y.floor() as i32)
    });
    native::notice_at(app, at, ui_text::text(key));
}

/// Read the clipboard off the UI thread for both F3 and the tray.
pub fn pin_clipboard_in_background(app: &AppHandle, source: ClipboardSource) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = logged(PinSource::Clipboard, || pin_from_clipboard(&app, source)) {
            if matches!(e.kind(), ErrorKind::ClipboardNoImage) {
                notice_at_cursor(&app, Text::PinClipboardNoImage, (0, 0));
            }
            crate::run_log::warn("钉剪贴板失败", e);
        }
    });
}

pub(super) fn copy_to_clipboard(
    app: &AppHandle,
    image: &RgbaImage,
    request: super::super::clipboard::CopyRequest<'_>,
) -> Result<(), CommandError> {
    super::super::clipboard::PreparedImage::prepare(image)?.commit_for(app, request)
}

#[tauri::command]
pub async fn pin_clipboard(app: AppHandle) -> Result<(), CommandError> {
    blocking::command(move || {
        logged(PinSource::Clipboard, || {
            pin_from_clipboard(&app, ClipboardSource::Pointer)
        })
    })
    .await
}

enum PinCaptureDecision {
    New {
        pin: SavedPin,
        started: bool,
        fold_into: Option<String>,
    },
    Recall {
        pin: String,
        moved: bool,
        immediate: bool,
    },
}

impl PinCaptureDecision {
    fn moved(&self) -> bool {
        match self {
            PinCaptureDecision::New { .. } => false,
            PinCaptureDecision::Recall { moved, .. } => *moved,
        }
    }
}

/// 单次 Desk 序列里的召回裁决：只看当前桌面参考组成员、`PinContent::Capture` 的 id、失败与关闭标记，
/// 不看界面临时态。已登记但窗口还没打开的成员可以召回；终局失败的窗口不能召回。命中最后加入的一份；
/// 显示器拔走后只把它按原位拉回屏幕。
fn decide_pin_capture(
    desk: &mut Desk,
    entry: &CaptureEntry,
    mode: PinCaptureMode,
    failed: &std::collections::HashSet<String>,
    closing: &std::collections::HashSet<String>,
    monitors: &[ScreenRect],
) -> Option<PinCaptureDecision> {
    if mode != PinCaptureMode::RecallOrPin {
        return None;
    }
    let active_group = desk.group().map(|group| group.id.clone())?;
    let hit = desk
        .pins()
        .iter()
        .rev()
        .find(|pin| {
            pin.capture_id() == Some(entry.id.as_str())
                && pin
                    .member
                    .as_ref()
                    .is_some_and(|member| member.group_id == active_group)
                && !failed.contains(&pin.id)
                && !closing.contains(&pin.id)
        })
        .cloned()?;
    let (x, y) = pull_onto_screen(hit.rect(), monitors);
    let moved = x != hit.placement.x || y != hit.placement.y;
    if moved {
        desk.edit(&hit.id, |pin| {
            pin.placement.x = x;
            pin.placement.y = y;
        });
    }
    Some(PinCaptureDecision::Recall {
        pin: hit.id,
        moved,
        immediate: false,
    })
}

/// 从截图历史钉住一张截图。默认仍是旧的显式副本；`recallOrPin` 时桌面上已有同一张截图就召回它。
#[tauri::command]
pub async fn pin_capture(
    app: AppHandle,
    id: String,
    mode: Option<PinCaptureMode>,
) -> Result<(), CommandError> {
    blocking::command(move || {
        logged(PinSource::Capture, || {
            let mode = mode.unwrap_or(PinCaptureMode::Duplicate);
            let monitors = monitors();
            // 光标与显示器是系统调用，在 Desk 锁外先备成一份。只有没命中召回、真要新钉时才采用它；
            // 命中召回时就算光标此刻读不到也不影响既有钉图回家。
            let first_entry = lock(&state(&app).history)
                .visible_entry(&id)
                .ok_or_else(pin_capture_gone)?;
            let placement = app
                .cursor_position()
                .map_err(CommandError::system)
                .map(|cursor| {
                    let at = ScreenRect {
                        x: cursor.x.floor() as i32,
                        y: cursor.y.floor() as i32,
                        width: first_entry.width,
                        height: first_entry.height,
                    };
                    let center = (at.x + (at.width / 2) as i32, at.y + (at.height / 2) as i32);
                    let (monitor, scale) = monitor_at(center.0, center.1)
                        .or_else(|| monitor_at(at.x, at.y))
                        .unwrap_or((at, 1.0));
                    (at, monitor, (OFFSET * scale).round() as i32)
                });
            let decision = crate::library::workspace_session(&app).with_visibility(|_| {
                // 关闭与切桌都先走可见性许可：在这里看的运行记录、在桌成员与历史可见性就是本次裁决。
                let (open, closing): (
                    std::collections::HashSet<String>,
                    std::collections::HashSet<String>,
                ) = {
                    let records = lock(&state(&app).pins);
                    (
                        records.keys().cloned().collect(),
                        records
                            .iter()
                            .filter_map(|(pin, record)| record.closing.then_some(pin.clone()))
                            .collect(),
                    )
                };
                let failed = super::alignment::failed_pins();
                let _groups = lock(&state(&app).groups);
                let mut store = lock(&state(&app).store);
                let mut history = lock(&state(&app).history);
                let entry = history.visible_entry(&id).ok_or_else(pin_capture_gone)?;
                let mut decision = if let Some(recall) =
                    decide_pin_capture(store.desk(), &entry, mode, &failed, &closing, &monitors)
                {
                    recall
                } else {
                    let (at, monitor, step) = placement?;
                    // 与 `open()` 同一条避让规则，但在这里用本次 Desk 序列里的在桌快照；
                    // 决定与加入桌面状态之间不能再插进另一次钉截图或切桌。
                    let others: Vec<ScreenRect> = store
                        .pins()
                        .iter()
                        .filter(|pin| open.contains(&pin.id))
                        .map(SavedPin::rect)
                        .collect();
                    let (x, y) = place_new_pin(at, monitor, &others, step);
                    let added = store.add(capture_pin_at(&entry, x, y), &mut history)?;
                    state(&app).dirty.store(true, Ordering::Relaxed);
                    PinCaptureDecision::New {
                        pin: added.pin,
                        started: added.started,
                        fold_into: added.fold_into,
                    }
                };
                if decision.moved() {
                    state(&app).dirty.store(true, Ordering::Relaxed);
                }
                drop(history);
                drop(store);
                drop(_groups);
                // 召回意图也在同一段可见性许可里登记；登记后切桌或关闭才开始时，本次召回在先。
                if let PinCaptureDecision::Recall { pin, immediate, .. } = &mut decision {
                    *immediate = super::alignment::note_recall(pin);
                }
                Ok::<_, CommandError>(decision)
            })?;
            match decision {
                PinCaptureDecision::New {
                    pin,
                    started,
                    fold_into,
                } => {
                    if started {
                        let group_id = pin.member.as_ref().map(|member| member.group_id.clone());
                        crate::desktop::desk_commands::started(
                            &app,
                            group_id.as_deref(),
                            fold_into,
                        );
                    }
                    super::alignment::submit(&app, super::alignment::AlignIntent::Pin);
                    history_changed(&app);
                }
                PinCaptureDecision::Recall { pin, immediate, .. } => {
                    if immediate {
                        super::recall_open(&app, &pin);
                    }
                }
            }
            Ok(())
        })
    })
    .await
}

/// 钉住一张图；成功时在运行日志里记下用了多久（#219）。
fn logged(
    from: PinSource,
    pin: impl FnOnce() -> Result<(), CommandError>,
) -> Result<(), CommandError> {
    let started = Instant::now();
    let result = pin();
    if result.is_ok() {
        crate::run_log::record(LogEvent::Pinned {
            from,
            ms: crate::run_log::ms_since(started),
        });
    }
    result
}

/// 从查看器钉整图或局部（见 [`pin_reference_here`]）。
#[tauri::command]
pub async fn pin_reference(
    app: AppHandle,
    window: tauri::Window,
    library_id: String,
    image_id: String,
    crop: Option<Region>,
    shown: ScreenRect,
) -> Result<(), CommandError> {
    blocking::command(move || {
        logged(PinSource::Reference, || {
            pin_reference_here(&app, &window, &library_id, &image_id, crop, shown)
        })
    })
    .await
}

/// 画师确认显示这一张被遮蔽的参考图：遮蔽淡出，直到安全模式再次开启或钉图关闭。
pub(super) fn reveal_here(app: &AppHandle, pin: &str) -> Result<(), CommandError> {
    crate::library::workspace_session(app).with_visibility(|_| {
        if !capture_source_open(app, pin) {
            return Err(pin_closed());
        }
        let safe = crate::library::safe_mode_on(app);
        let mut veils = lock(&state(app).veils);
        veils.set_safe_mode(safe);
        veils.set_scope(crate::library::safe_mode_scope(app));
        veils.reveal(pin);
        Ok(())
    })?;
    refresh(app, pin);
    Ok(())
}

/// 唤醒 [`wait_shown`]：钉图已显示，或已不在。
pub(super) fn stop_waiting(app: &AppHandle, pin: &str) {
    let waiters = &state(app).pin_shown;
    if let Some(shown) = lock(&waiters.pins).get_mut(pin) {
        *shown = true;
        waiters.changed.notify_all();
    }
}

/// 从钉图此刻的位置出发改它：滑出中的钉图改完就留在这里，不再算收起。
/// `f` 返回 `None`（锁定）时什么都不改。
pub(super) fn change_here(
    app: &AppHandle,
    pin: &str,
    f: impl FnOnce(&mut SavedPin) -> bool,
) -> Result<ScreenRect, CommandError> {
    let at = content_of(app, pin).ok_or_else(pin_closed)?;
    let rect = edit(app, pin, |p| {
        let before = p.placement;
        p.placement.x = at.x;
        p.placement.y = at.y;
        if f(p) {
            Some(p.rect())
        } else {
            p.placement = before;
            None
        }
    })
    .ok_or_else(pin_closed)?
    .ok_or_else(pin_locked)?;
    lock(&state(app).edge).release(pin);
    Ok(rect)
}

/// 以钉图中心为锚点缩放到 `scale`（菜单“原始大小”）。锁定的钉图不缩放。内容以动画到达。
pub(super) fn zoom(app: &AppHandle, pin: &str, scale: f64) -> Result<(), CommandError> {
    let rect = change_here(app, pin, |p| {
        let r = p.rect();
        let centre = (
            f64::from(r.x) + f64::from(r.width) / 2.0,
            f64::from(r.y) + f64::from(r.height) / 2.0,
        );
        p.zoom(scale, centre)
    })?;
    show(app, pin, rect, PinMotion::Zoom, false);
    Ok(())
}

/// 翻转或旋转钉图（中心不动）。
pub(super) fn turn_here(app: &AppHandle, pin: &str, turn: Turn) -> Result<(), CommandError> {
    let rect = change_here(app, pin, |p| {
        p.turn(turn);
        true
    })?;
    show(app, pin, rect, PinMotion::Jump, false);
    Ok(())
}

#[cfg(test)]
mod recall_tests {
    use super::*;
    use kinshoko_core::desktop::{CaptureHistory, PreparedCapture};
    use kinshoko_core::reference_groups::ReferenceGroups;

    fn capture_pin(id: &str, capture_id: &str, x: i32) -> SavedPin {
        SavedPin {
            id: id.to_owned(),
            content: PinContent::Capture {
                capture_id: capture_id.to_owned(),
            },
            crop: None,
            width: 100,
            height: 80,
            placement: Placement {
                x,
                y: 20,
                ..Placement::default()
            },
            opacity: 1.0,
            locked: false,
            member: None,
        }
    }

    fn fixture() -> (tempfile::TempDir, CaptureHistory, Desk, CaptureEntry) {
        let dir = tempfile::tempdir().unwrap();
        let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
        let entry = history
            .add_prepared(PreparedCapture::from_png(Vec::new(), 100, 80))
            .unwrap();
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        let desk = Desk::open(dir.path(), groups, &mut history).unwrap();
        (dir, history, desk, entry)
    }

    fn monitor() -> ScreenRect {
        ScreenRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        }
    }

    #[test]
    fn recall_picks_the_last_explicit_copy_and_duplicate_never_recalls() {
        let (_dir, mut history, mut desk, entry) = fixture();
        desk.pin(capture_pin("first", &entry.id, 20), &mut history)
            .unwrap();
        desk.pin(capture_pin("second", &entry.id, 40), &mut history)
            .unwrap();
        let closing = Default::default();
        let failed = Default::default();
        let monitors = [monitor()];

        let decision = decide_pin_capture(
            &mut desk,
            &entry,
            PinCaptureMode::RecallOrPin,
            &failed,
            &closing,
            &monitors,
        )
        .unwrap();
        assert!(matches!(
            decision,
            PinCaptureDecision::Recall { ref pin, moved: false, .. } if pin == "second"
        ));
        assert!(
            decide_pin_capture(
                &mut desk,
                &entry,
                PinCaptureMode::Duplicate,
                &failed,
                &closing,
                &monitors,
            )
            .is_none()
        );
    }

    #[test]
    fn recall_excludes_closing_pins_and_pulls_only_the_hit_back_on_screen() {
        let (_dir, mut history, mut desk, entry) = fixture();
        desk.pin(capture_pin("closing", &entry.id, 20), &mut history)
            .unwrap();
        desk.pin(capture_pin("offline", &entry.id, -5000), &mut history)
            .unwrap();
        let monitors = [monitor()];

        let closing = std::collections::HashSet::from(["offline".to_owned()]);
        let failed = Default::default();
        let decision = decide_pin_capture(
            &mut desk,
            &entry,
            PinCaptureMode::RecallOrPin,
            &failed,
            &closing,
            &monitors,
        )
        .unwrap();
        assert!(
            matches!(decision, PinCaptureDecision::Recall { ref pin, .. } if pin == "closing"),
            "最后加入的在关闭时剔除它，稳定召回前一份仍在桌副本"
        );

        let decision = decide_pin_capture(
            &mut desk,
            &entry,
            PinCaptureMode::RecallOrPin,
            &failed,
            &Default::default(),
            &monitors,
        )
        .unwrap();
        assert!(matches!(
            decision,
            PinCaptureDecision::Recall { ref pin, moved: true, .. } if pin == "offline"
        ));
        let hit = desk.get("offline").unwrap();
        assert!(
            hit.rect().intersect(&monitor()).is_some(),
            "拔屏后的原位被拉回可见显示器"
        );
    }

    #[test]
    fn recall_includes_pending_pins_but_excludes_terminal_failures() {
        let (_dir, mut history, mut desk, entry) = fixture();
        desk.pin(capture_pin("pending", &entry.id, 20), &mut history)
            .unwrap();
        let monitors = [monitor()];

        assert!(
            decide_pin_capture(
                &mut desk,
                &entry,
                PinCaptureMode::RecallOrPin,
                &Default::default(),
                &Default::default(),
                &monitors,
            )
            .is_some(),
            "刚加入桌面、窗口登记还没开始的成员也算召回目标，并发第二击不会另开副本"
        );

        let failed = std::collections::HashSet::from(["pending".to_owned()]);
        assert!(
            decide_pin_capture(
                &mut desk,
                &entry,
                PinCaptureMode::RecallOrPin,
                &failed,
                &Default::default(),
                &monitors,
            )
            .is_none(),
            "终局失败的窗口不能召回，应走新钉分支"
        );
    }

    #[test]
    fn menu_and_escape_only_release_one_history_hold() {
        use crate::desktop::pin_state::{CloseOutcome, PinState};

        let (_dir, mut history, desk, entry) = fixture();
        let mut store = PinState::new(desk);
        for id in ["a", "b"] {
            store
                .add(capture_pin(id, &entry.id, 20), &mut history)
                .unwrap();
        }
        store.save().unwrap();
        let state = std::sync::Mutex::new((&mut store, &mut history));
        let start = std::sync::Barrier::new(2);
        let close = || {
            start.wait();
            let mut pair = state.lock().unwrap();
            let (store, history) = &mut *pair;
            store.close("a", history, Default::default())
        };
        let results = std::thread::scope(|scope| {
            let menu = scope.spawn(close);
            let escape = close();
            [menu.join().unwrap(), escape]
        });
        assert!(results.contains(&CloseOutcome::Changed {
            history_updated: true
        }));
        assert!(results.contains(&CloseOutcome::Missing));
        assert!(history.entry(&entry.id).unwrap().pinned);
        store.close("b", &mut history, Default::default());
        assert!(!history.entry(&entry.id).unwrap().pinned);
    }

    #[test]
    fn failed_copy_then_switch_and_repin_rejects_the_old_close() {
        use crate::desktop::pin_state::{CloseOutcome, PinState};

        let (dir, mut history, desk, entry) = fixture();
        let mut store = PinState::new(desk);
        let added = store
            .add(capture_pin("old", &entry.id, 20), &mut history)
            .unwrap();
        let member = added.pin.member.unwrap();
        let source = history.file(&entry.id).unwrap();
        let away = dir.path().join("away");
        std::fs::rename(&source, &away).unwrap();
        store.close("old", &mut history, Default::default());
        assert!(store.save().is_err());
        assert!(history.entry(&entry.id).unwrap().pinned);
        std::fs::rename(&away, &source).unwrap();
        store.save().unwrap();
        store.desk().new_desk(&mut history).unwrap();
        store
            .desk()
            .switch_to(&member.group_id, &mut history)
            .unwrap();
        let fresh = store
            .desk()
            .repin(&member.member_id, &mut history)
            .unwrap()
            .unwrap();
        assert_ne!(fresh.id, "old");
        assert_eq!(
            store.close("old", &mut history, Default::default()),
            CloseOutcome::Missing
        );
        assert!(store.get(&fresh.id).is_some());
    }
}
