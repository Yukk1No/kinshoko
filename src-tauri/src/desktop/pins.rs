//! 桌面钉图窗口：截图钉图、钉剪贴板（F3）、拖动与缩放、翻转旋转、右键菜单（翻转、旋转、透明度、
//! 锁定、收藏、复制、关闭，#64；#106 起改由与主窗口同样式的菜单窗口承载，见 [`super::menu`]），
//! 以及重新打开后的恢复（#63）。
//!
//! 每张钉图是一个原生窗口，用 wgpu 绘制（[`native`]，ADR 0013）：窗口、输入、动画与绘制都在那边，
//! 这里管钉图状态、截图历史与资料库的核对，几何或外观每次变化都经 [`show`]／[`refresh`] 推给它一帧。
//! 钉图状态是桌面上的参考组（[`super::pin_state`]，#588）：钉图就是它钉着的成员，画师关闭的钉图标为已关闭、
//! 仍留在参考组里；退出程序时钉图窗口也会销毁，但成员钉着的状态不变，下次启动照原样恢复。
//!
//! 资料库钉图（#65）：从查看器钉整图或框出的局部（原图像素）。图经参考视角读取（[`reference_file`]），
//! 只给已钉住的图，不按任意 id 给。安全模式开启时
//! 被封印的图（以及资料库没打开、核对不了的图）原位遮蔽，画师确认后显示这一张；
//! 安全模式关掉后不再遮蔽，再开启时重新遮蔽。
//!
//! 拖动和缩放由原生钉图自己的指针输入驱动（笔与鼠标同一套处理；Windows Ink 下没有系统拖动需要的
//! 鼠标事件，#7）。

use kinshoko_core::error_projection::ErrorKind;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Condvar, Mutex};
use std::time::Instant;

use image::RgbaImage;
use kinshoko_core::desktop::{
    CaptureEntry, CaptureSurface, OpenInKinshoko, PinCaptureMode, PinContent, PinMenu, PinMotion,
    PinMove, Placement, Region, SavedPin, ScreenRect, Screenshot, Turn, initial_scale,
    place_new_pin, pull_onto_screen,
};
use kinshoko_core::reference_groups::{Desk, ReferenceSource};
use tauri::{AppHandle, Manager};

use super::{history_changed, lock, request_collection, request_open, state};
use crate::command_error::CommandError;
use kinshoko_core::diagnostics::{LogEvent, PinSource};

pub(in crate::desktop) mod alignment;
mod commands;
pub(super) mod edge_layout;
pub use commands::*;
mod menu_actions;
pub use menu_actions::*;
mod motion;
pub use motion::*;
mod native;
#[cfg(windows)]
pub(super) use native::shutdown;
mod opening;
pub use opening::*;

/// 新钉图相对原位置错开的距离，逻辑像素（按显示器缩放换算成物理像素）。
const OFFSET: f64 = 16.0;
fn pin_closed() -> CommandError {
    CommandError::new(ErrorKind::PinClosed, "钉图已关闭")
}

fn pin_locked() -> CommandError {
    CommandError::new(ErrorKind::PinLocked, "钉图已锁定")
}

/// 截图钉图要用的截图已不在截图历史中。
fn pin_capture_gone() -> CommandError {
    CommandError::new(ErrorKind::PinCaptureGone, "截图已不在截图历史中")
}

/// 本次运行中打开着的钉图。
pub struct PinRecord {
    /// 钉住的截图；资料库钉图为 `None`。
    capture_id: Option<String>,
    /// 画师正在关闭它（菜单、Esc 或 Alt+F4）。
    closing: bool,
    cancel_open: std::sync::Arc<std::sync::atomic::AtomicBool>,
    watching: bool,
    close_trace: pin_shell::trace::Trace,
    /// 钉图内容要到（或已在）的位置。收起、滑出时不同于原位。
    content: ScreenRect,
    /// 让点击穿过（收起且没滑出时）。
    click_through: bool,
    /// 第一帧已经显示出来（[`wait_shown`]）。
    shown: bool,
}

/// 显示器的矩形与缩放比例。
pub fn monitor_at(x: i32, y: i32) -> Option<(ScreenRect, f64)> {
    let m = xcap::Monitor::from_point(x, y).ok()?;
    Some((
        ScreenRect {
            x: m.x().ok()?,
            y: m.y().ok()?,
            width: m.width().ok()?,
            height: m.height().ok()?,
        },
        f64::from(m.scale_factor().ok()?),
    ))
}

/// 主显示器的矩形与缩放比例。
pub(super) fn primary_monitor() -> Option<(ScreenRect, f64)> {
    let all = xcap::Monitor::all().ok()?;
    let m = all
        .iter()
        .find(|m| m.is_primary().unwrap_or(false))
        .or_else(|| all.first())?;
    monitor_at(m.x().ok()?, m.y().ok()?)
}

/// 把资料库钉图摆到屏幕上的 `centre`（物理像素，例如图库墙右键处）为中心的地方，与“钉住”相同；
/// 不知道在哪时摆到主显示器中间。略微错开，避开 `others`，按显示器缩小到合适的大小。
pub(super) fn place_around(pin: &mut SavedPin, centre: Option<(i32, i32)>, others: &[ScreenRect]) {
    let found = match centre {
        Some((x, y)) => monitor_at(x, y),
        None => primary_monitor(),
    };
    let Some((monitor, dpi)) = found else {
        return;
    };
    pin.placement.scale = initial_scale(pin.width, pin.height, monitor);
    let (width, height) = pin.window_size();
    let (cx, cy) = centre.unwrap_or((
        monitor.x + (monitor.width / 2) as i32,
        monitor.y + (monitor.height / 2) as i32,
    ));
    let at = ScreenRect {
        x: cx - (width / 2) as i32,
        y: cy - (height / 2) as i32,
        width,
        height,
    };
    let (x, y) = place_new_pin(at, monitor, others, (OFFSET * dpi).round() as i32);
    pin.placement.x = x;
    pin.placement.y = y;
}

/// 全部显示器的矩形。
pub fn monitors() -> Vec<ScreenRect> {
    xcap::Monitor::all()
        .unwrap_or_default()
        .iter()
        .filter_map(|m| {
            Some(ScreenRect {
                x: m.x().ok()?,
                y: m.y().ok()?,
                width: m.width().ok()?,
                height: m.height().ok()?,
            })
        })
        .collect()
}

/// 已打开钉图的状态（按桌面上参考组的先后）。
pub fn open_pins(app: &AppHandle) -> Vec<SavedPin> {
    let open: Vec<String> = lock(&state(app).pins)
        .iter()
        .filter(|(_, record)| !record.closing)
        .map(|(key, _)| key.clone())
        .collect();
    lock(&state(app).store)
        .pins()
        .iter()
        .filter(|p| open.contains(&p.id))
        .cloned()
        .collect()
}

/// 截图钉图收藏后改为显示参考图：本次运行的记录不再记着截图，重画。截图历史里的钉住桌面上的参考组
/// 已经解除了。
pub(in crate::desktop) fn converted_to_references(app: &AppHandle, converted: &[String]) {
    for id in converted {
        if let Some(record) = lock(&state(app).pins).get_mut(id) {
            record.capture_id = None;
        }
        refresh(app, id);
    }
    if !converted.is_empty() {
        history_changed(app);
    }
}

/// F1 冻结前记录可见的资料库钉图。遮蔽、不可用、收起和动画中的内容不作原图裁切。
/// 按钉图此刻显示的位置（滑出的也算）；动画、手势中与占位时不算。别的窗口（包括别的钉图）
/// 盖在上面的部分由 [`super::capture`] 按 Z 序另算。
pub(super) fn capture_surfaces(app: &AppHandle) -> Vec<super::capture::ReferenceSurface> {
    let mut surfaces = Vec::new();
    for pin in open_pins(app) {
        if !matches!(pin.content, PinContent::Reference { .. }) {
            continue;
        }
        if !appearance(app, &pin).displayable() {
            continue;
        }
        // 看得见的只是窗口里那部分：盖满显示器时让出的那一行是桌面。
        if let Some(seen) = native::seen(&pin.id)
            && let Some((generation, presented)) = seen.presented
            && presented.content == pin.content
            && presented.crop == pin.crop
            && !seen.click_through
            && let Some(visible) = seen.content.intersect(&seen.window)
        {
            surfaces.push(super::capture::ReferenceSurface::native(
                seen.hwnd,
                generation,
                CaptureSurface {
                    pin: presented,
                    shown: seen.content,
                    visible,
                    covered: Vec::new(),
                },
            ));
        }
    }
    surfaces
}

/// 从 F1 的参考视图裁切建立新钉图，仍连接原库与原图，不进入截图历史。
pub(super) fn open_reference_selection(
    app: &AppHandle,
    mut pin: SavedPin,
    at: ScreenRect,
) -> Result<String, CommandError> {
    let (monitor, dpi) = monitor_at(at.x, at.y).unwrap_or((at, 1.0));
    pin.placement.scale = initial_scale(pin.width, pin.height, monitor);
    let (width, height) = pin.window_size();
    let origin = ScreenRect {
        x: at.x,
        y: at.y,
        width,
        height,
    };
    let others: Vec<_> = open_pins(app).iter().map(SavedPin::rect).collect();
    let (x, y) = place_new_pin(origin, monitor, &others, (OFFSET * dpi).round() as i32);
    pin.placement.x = x;
    pin.placement.y = y;
    let pin = add_and_open(app, pin)?;
    Ok(pin.id)
}

/// 正在等第一帧的新钉图（id → 已显示）。只登记有人等的钉图，原生钉图显示出第一帧时唤醒
/// （[`stop_waiting`]）。
#[derive(Default)]
pub struct ShownWaiters {
    pins: Mutex<HashMap<String, bool>>,
    changed: Condvar,
}

/// 钉图放到最上面。
pub(super) fn raise(app: &AppHandle, pin: &str) {
    native::raise(app, pin);
}

/// 等新钉图的第一帧画好、显示出来，最多 `timeout`。钉图已关、打不开时立即返回。
/// 只在后台线程调用；不轮询窗口状态，免得和建窗口抢主线程。
pub(super) fn wait_shown(app: &AppHandle, pin: &str, timeout: std::time::Duration) {
    let waiters = &state(app).pin_shown;
    lock(&waiters.pins).insert(pin.to_owned(), false);
    // 登记之前就已显示（或钉图已不在）时不必等。
    let pending = lock(&state(app).pins)
        .get(pin)
        .is_some_and(|r| !r.shown && !r.closing);
    let mut pins = lock(&waiters.pins);
    if pending {
        pins = waiters
            .changed
            .wait_timeout_while(pins, timeout, |pins| pins.get(pin) == Some(&false))
            .unwrap_or_else(|e| e.into_inner())
            .0;
    }
    pins.remove(pin);
}

/// 钉图内容到 `content`，收起且没滑出时 `click_through`：记下内容要到哪，把一帧推给原生钉图，
/// 它按 `motion` 动画或直接到（#285）。钉图已关闭时什么都不做。
pub fn show(
    app: &AppHandle,
    pin: &str,
    content: ScreenRect,
    motion: PinMotion,
    click_through: bool,
) {
    {
        let mut pins = lock(&state(app).pins);
        let Some(r) = pins.get_mut(pin) else {
            return;
        };
        r.content = content;
        r.click_through = click_through;
    }
    if let Some(frame) = native_frame(app, pin, motion, true) {
        native::frame(app, frame);
    }
}

/// Commit geometry and input together. Reserve the native version before
/// releasing the edge lock so even reordered main-thread posts stay ordered.
pub(super) fn show_edge(app: &AppHandle, moves: &[PinMove], motion: PinMotion) {
    if moves.is_empty() {
        return;
    }
    let desktop = state(app);
    let mut batch = Vec::with_capacity(moves.len());
    {
        let store = lock(&desktop.store);
        let edge = lock(&desktop.edge);
        let mut records = lock(&desktop.pins);
        for m in moves {
            if !edge.is_current(m) {
                continue;
            }
            let version = native::Look::next_version();
            let Some(pin) = store.get(&m.pin) else {
                continue;
            };
            let Some(record) = records.get_mut(&m.pin).filter(|r| !r.closing) else {
                continue;
            };
            let content = ScreenRect {
                x: m.x,
                y: m.y,
                ..pin.rect()
            };
            record.content = content;
            record.click_through = m.click_through;
            batch.push((
                m,
                native::Frame {
                    pin: pin.clone(),
                    content,
                    motion,
                    click_through: m.click_through,
                    peeking: edge.peeking(&m.pin) == Some(true),
                    geometry: true,
                    look: native::Look {
                        version,
                        ..Default::default()
                    },
                },
            ));
        }
    }
    // Library reads and dispatch must run outside the desktop locks.
    for (_, frame) in &mut batch {
        frame.look = look(app, &frame.pin, frame.look.version);
    }
    let current = {
        let edge = lock(&desktop.edge);
        batch
            .into_iter()
            .filter_map(|(m, f)| edge.is_current(m).then_some(f))
            .collect()
    };
    native::frames(app, current);
}

/// Called at the final commit while holding visibility authority. Physical Destroyed
/// notifications remain asynchronous; a closing or removed record cannot authorize a crop.
pub(super) fn capture_source_open(app: &AppHandle, pin: &str) -> bool {
    lock(&state(app).pins)
        .get(pin)
        .is_some_and(|record| !record.closing)
}

/// 把已在桌面上的截图钉图召回到原位：贴边的按全桌贴边显露唤出，最后抬到最上面。
/// 召回只动窗口层级与位置，不拿键盘焦点。执行时重新核对记录仍在且没有开始关闭，
/// 让切桌或关闭后的晚到动作自然落空。
pub(super) fn recall_open(app: &AppHandle, pin: &str) {
    if !capture_source_open(app, pin) {
        return;
    }
    let Some(saved) = lock(&state(app).store).get(pin).cloned() else {
        return;
    };
    show(app, pin, saved.rect(), PinMotion::Jump, false);
    if !super::edge::reveal_for_pin(app, pin) {
        return;
    }
    if capture_source_open(app, pin) {
        raise(app, pin);
    }
}

/// 应用壳设置在桌面插件之后才装好：恢复钉图前等它一会儿，免得钉图的外观（增强钉图边缘）按“没设置”
/// 定下。最多等 10 秒。
pub(super) fn wait_for_shell_settings(app: &AppHandle) {
    let started = Instant::now();
    while app.try_state::<crate::shell::ShellState>().is_none()
        && started.elapsed() < std::time::Duration::from_secs(10)
    {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

/// 启动时恢复上次的钉图（位置、裁切、缩放、翻转与旋转）。在别的线程上调用。
pub fn restore(app: &AppHandle) {
    wait_for_shell_settings(app);
    // 设置在桌面插件装配之后才可读：恢复前按保存的安全模式核对一次。
    crate::library::workspace_session(app).with_visibility(|_| {
        let safe = crate::library::safe_mode_on(app);
        let mut veils = lock(&state(app).veils);
        veils.set_safe_mode(safe);
        veils.set_scope(crate::library::safe_mode_scope(app));
    });
    let monitors = monitors();
    let (opened, finished) = {
        let mut store = lock(&state(app).store);
        let mut history = lock(&state(app).history);
        let opened = store.restore(&mut history, &monitors);
        // 截图历史启动的第二阶段：钉着的截图都已登记，统一裁剪、落盘、清理孤儿文件。
        (opened, history.finish_restore())
    };
    for problem in &opened.problems {
        crate::run_log::warn("桌面上的参考组有成员钉不出来", problem);
    }
    if let Err(e) = &finished {
        crate::run_log::warn("截图历史启动整理没有写进索引", e);
    }
    if !opened.pins.is_empty() || matches!(finished, Ok(true)) {
        history_changed(app);
    }
    if opened.pins.is_empty() {
        return;
    }
    alignment::submit(app, alignment::AlignIntent::Restore);
}

#[cfg(test)]
mod error_tests {
    use super::{pin_capture_gone, pin_closed, pin_locked};

    fn wire<E: serde::Serialize + std::fmt::Display>(error: E) -> (serde_json::Value, String) {
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    /// 钉图的拒绝保持 #836 前的代码与运行日志原文。
    #[test]
    fn pin_rejections_keep_their_code_and_text() {
        assert_eq!(
            wire(pin_closed()),
            (
                serde_json::json!({ "code": "pinClosed" }),
                "钉图已关闭".to_owned()
            )
        );
        assert_eq!(
            wire(pin_locked()),
            (
                serde_json::json!({ "code": "pinLocked" }),
                "钉图已锁定".to_owned()
            )
        );
        assert_eq!(
            wire(pin_capture_gone()),
            (
                serde_json::json!({ "code": "pinCaptureGone" }),
                "截图已不在截图历史中".to_owned()
            )
        );
    }
}
