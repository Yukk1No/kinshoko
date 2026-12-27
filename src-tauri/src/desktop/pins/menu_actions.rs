//! 钉图右键菜单的动作。

use super::*;
use kinshoko_core::desktop::PinNotice;

use crate::blocking;
use crate::desktop::clipboard::CopyRequest;

pub(super) const ACTION_FLIP_H: &str = "flipH";
pub(super) const ACTION_FLIP_V: &str = "flipV";
pub(super) const ACTION_ROTATE_CW: &str = "rotateCw";
pub(super) const ACTION_ROTATE_CCW: &str = "rotateCcw";
pub(super) const ACTION_OPACITY: &str = "opacity:";
pub(super) const ACTION_LOCK: &str = "lock";
pub(super) const ACTION_ACTUAL_SIZE: &str = "actualSize";
pub(super) const ACTION_COLLECT: &str = "collect";
pub(super) const ACTION_COPY: &str = "copy";
pub(super) const ACTION_CLOSE: &str = "close";
pub(super) const ACTION_REVEAL: &str = "reveal";
/// #106 新增：在 Kinshoko 中打开、贴边隐藏。
pub(super) const ACTION_OPEN: &str = "openInKinshoko";
pub(super) const ACTION_EDGE_HIDE: &str = "edgeHide";
/// 整组移动（#198）：下一次按下拖动时整组移动。
pub(super) const ACTION_GROUP_MOVE: &str = "groupMove";

/// 钉图的右键菜单（#64；#106 起与主窗口同样式）：翻转、旋转、原始大小、透明度、锁定，截图钉图的
/// 收藏与复制，资料库钉图（#65）被遮蔽时的“显示这张图”，
/// 再加上在 Kinshoko 中打开、贴边隐藏与关闭钉图。菜单项在页面里（`src/desktop/PinMenu.tsx`）。
/// 鼠标右键、笔的侧键或笔与触摸按住不动时打开（[`native_menu`]）；菜单弹在光标（笔尖）处。
///
/// `confirm_reveal`：只问“显示这张图？”（点了遮蔽钉图上的小圆锁）。
fn popup_menu(
    app: &AppHandle,
    pin: &str,
    confirm_reveal: bool,
    keys: pin_shell::MenuKeyTicket,
) -> Result<(), CommandError> {
    let saved = lock(&state(app).store)
        .get(pin)
        .cloned()
        .ok_or_else(pin_closed)?;
    let appearance = appearance(app, &saved);
    let has_library = !crate::library::registered(app)?.is_empty();
    let menu = PinMenu {
        confirm_reveal,
        ..PinMenu::new(
            &saved,
            appearance.veiled,
            appearance.copy_blocked,
            has_library,
        )
    };
    super::super::menu::popup(app, menu, keys)
}

/// 钉图要开菜单（右键、笔侧键、按住；编排已停止键盘钩子拦键），或点了小圆锁要确认显示
/// （`confirm_reveal`）：在别的线程上弹出。弹不出来时键盘钩子恢复拦键。
pub(super) fn native_menu(
    app: &AppHandle,
    pin: String,
    confirm_reveal: bool,
    keys: pin_shell::MenuKeyTicket,
) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = popup_menu(&app, &pin, confirm_reveal, keys) {
            crate::run_log::warn("打不开钉图菜单", e);
        }
    });
}

/// 做完菜单仍开着的几项：菜单顶部凹槽里的翻转、旋转与透明度，画师看着钉图接着调。
/// 与页面 `src/desktop/pinMenuQueue.ts` 的 `keepsMenuOpen` 一致。
fn keeps_menu_open(action: &str) -> bool {
    matches!(
        action,
        ACTION_FLIP_H | ACTION_FLIP_V | ACTION_ROTATE_CW | ACTION_ROTATE_CCW
    ) || action.starts_with(ACTION_OPACITY)
}

/// 选了钉图菜单里的一项，在别的线程上做这件事。翻转、旋转与透明度不动菜单窗口（[`keeps_menu_open`]）；
/// 其余的先收起菜单窗口（焦点交回打开菜单之前的程序）。
/// 不是此刻打开着的那一次菜单（已经关掉、又开了新的）时不做。返回要在钉图上提示什么，
/// 菜单页面按界面语言写好后经 [`show_pin_notice`] 交回。
#[tauri::command]
pub async fn pin_menu_action(
    app: AppHandle,
    pin: String,
    action: String,
    generation: u32,
) -> Result<Option<PinNotice>, CommandError> {
    let menu_pin = if keeps_menu_open(&action) {
        super::super::menu::current(&app)
            .filter(|open| open.generation == generation)
            .map(|open| open.menu.pin)
    } else {
        super::super::menu::close(&app, generation)
    };
    if menu_pin.as_deref() != Some(pin.as_str()) {
        return Ok(None);
    }
    if action == ACTION_COPY {
        // A pin copy supersedes pending image copies before any worker can run.
        let request = CopyRequest::begin();
        return blocking::command(move || {
            let capture_id = lock(&state(&app).pins)
                .get(&pin)
                .and_then(|r| r.capture_id.clone());
            let copied = match capture_id {
                Some(capture_id) => copy_capture_image(&app, &capture_id, request),
                None => copy_reference_pin(&app, &pin, request),
            };
            Ok(Some(match copied {
                Ok(()) => PinNotice::Copied,
                Err(e) => e.into(),
            }))
        })
        .await;
    }
    let trace = if action == ACTION_CLOSE {
        pin_shell::trace::Trace::menu_close()
    } else {
        Default::default()
    };
    blocking::command(move || {
        if action == ACTION_CLOSE {
            request_close(&app, &pin, trace);
            return Ok(None);
        }
        if action == ACTION_OPEN {
            let Some(saved) = lock(&state(&app).store).get(&pin).cloned() else {
                return Ok(None);
            };
            let request = open_pin_request(&saved, appearance(&app, &saved).copy_blocked)?;
            request_open(&app, request);
            return Ok(None);
        }
        Ok(menu_action(&app, &pin, &action))
    })
    .await
}

/// 在钉图上提示一句话（[`pin_menu_action`] 返回的提示，按界面语言写好）。钉图已关时不提示。
#[tauri::command]
pub fn show_pin_notice(app: AppHandle, pin: String, text: String) {
    notify(&app, &pin, &text);
}

/// 做菜单里的一项；返回要在钉图上提示什么。
pub(super) fn menu_action(app: &AppHandle, pin: &str, action: &str) -> Option<PinNotice> {
    let turn = match action {
        ACTION_FLIP_H => Some(Turn::FlipHorizontal),
        ACTION_FLIP_V => Some(Turn::FlipVertical),
        ACTION_ROTATE_CW => Some(Turn::RotateClockwise),
        ACTION_ROTATE_CCW => Some(Turn::RotateCounterClockwise),
        _ => None,
    };
    if let Some(turn) = turn {
        return turn_here(app, pin, turn).err().map(PinNotice::from);
    }
    if let Some(percent) = action.strip_prefix(ACTION_OPACITY) {
        let percent: f64 = percent.parse().ok()?;
        edit(app, pin, |p| p.set_opacity(percent / 100.0))?;
        refresh(app, pin);
        return None;
    }
    match action {
        ACTION_LOCK => {
            let locked = edit(app, pin, |p| {
                p.locked = !p.locked;
                p.locked
            })?;
            refresh(app, pin);
            Some(if locked {
                PinNotice::Locked
            } else {
                PinNotice::Unlocked
            })
        }
        ACTION_ACTUAL_SIZE => zoom(app, pin, 1.0).err().map(PinNotice::from),
        ACTION_REVEAL => reveal_here(app, pin).err().map(PinNotice::from),
        ACTION_EDGE_HIDE => {
            super::super::edge::toggle_in_background(app);
            None
        }
        ACTION_GROUP_MOVE => {
            native::arm_group_move(app);
            None
        }
        ACTION_COLLECT => {
            let capture_id = lock(&state(app).pins)
                .get(pin)
                .and_then(|r| r.capture_id.clone())?;
            request_collection(app, &capture_id);
            Some(PinNotice::ChooseSaveLocation)
        }
        _ => None,
    }
}

fn open_pin_request(saved: &SavedPin, copy_blocked: bool) -> Result<OpenInKinshoko, CommandError> {
    if copy_blocked {
        return Err(CommandError::new(
            ErrorKind::PinVeiledNoOpen,
            "Safe mode blocks opening this pin",
        ));
    }
    Ok(OpenInKinshoko::of(saved))
}

/// 把截图历史中的一张截图复制到剪贴板（钉图菜单与截图历史条目菜单的“复制”）。会读文件。
pub(in crate::desktop) fn copy_capture_image(
    app: &AppHandle,
    capture_id: &str,
    request: CopyRequest<'_>,
) -> Result<(), CommandError> {
    let lease = lock(&state(app).history)
        .lease(capture_id)
        .ok_or_else(pin_capture_gone)?;
    let image = kinshoko_core::desktop::Screenshot::read_png(lease.path())
        .map_err(CommandError::system)?
        .into_srgb()
        .map_err(kinshoko_core::desktop::CaptureError::from)?;
    copy_to_clipboard(app, &image, request)
}

/// 复制资料库钉图（#289）：钉图显示的那一块原图像素（局部钉图只取局部，不带翻转旋转）。经浏览视角：
/// 被封印、原文件不在时报错，剪贴板保持原样。会读文件。
fn copy_reference_pin(
    app: &AppHandle,
    pin: &str,
    request: CopyRequest<'_>,
) -> Result<(), CommandError> {
    let saved = lock(&state(app).store)
        .get(pin)
        .cloned()
        .ok_or_else(pin_closed)?;
    let PinContent::Reference {
        library_id,
        image_id,
        source_width,
        source_height,
    } = &saved.content
    else {
        return Err(pin_closed());
    };
    if appearance(app, &saved).copy_blocked {
        return Err(CommandError::new(
            ErrorKind::PinVeiledNoCopy,
            "Safe mode blocks copying this pin",
        ));
    }
    // 锁外解码与裁切；进门后许可复核安全模式与这张图仍可见，才写剪贴板。
    kinshoko_core::VisibilityPermit::commit_image(
        crate::library::workspace_session(app),
        library_id,
        image_id,
        |source| {
            let pixels = match saved.crop {
                Some(crop) => {
                    source.clipboard_pixels_crop(image_id, (*source_width, *source_height), crop)?
                }
                None => source.clipboard_pixels(image_id)?,
            };
            super::super::clipboard::PreparedImage::prepare(&pixels)
        },
        |_, prepared| prepared.commit_for(app, request),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use kinshoko_core::desktop::{PinVeils, Placement};

    #[test]
    fn only_turning_and_opacity_keep_the_menu_open() {
        for action in [
            ACTION_FLIP_H,
            ACTION_FLIP_V,
            ACTION_ROTATE_CW,
            ACTION_ROTATE_CCW,
            "opacity:40",
        ] {
            assert!(keeps_menu_open(action), "{action}");
        }
        for action in [
            ACTION_LOCK,
            ACTION_ACTUAL_SIZE,
            ACTION_COLLECT,
            ACTION_COPY,
            ACTION_CLOSE,
            ACTION_REVEAL,
            ACTION_OPEN,
            ACTION_EDGE_HIDE,
            ACTION_GROUP_MOVE,
        ] {
            assert!(!keeps_menu_open(action), "{action}");
        }
    }

    #[test]
    fn stale_open_dispatch_rejects_a_reference_pin_that_safe_mode_blocks() {
        let mut pin = SavedPin {
            id: "pin".into(),
            content: PinContent::Reference {
                library_id: "library".into(),
                image_id: "image".into(),
                source_width: 1,
                source_height: 1,
            },
            width: 1,
            height: 1,
            crop: None,
            placement: Placement::default(),
            opacity: 1.0,
            locked: false,
            member: None,
        };
        let mut veils = PinVeils::new(false);
        let open = |pin: &SavedPin, veils: &PinVeils, sealed| {
            open_pin_request(pin, veils.copy_blocked(pin, sealed))
        };
        assert!(matches!(
            open(&pin, &veils, Some(true)).unwrap(),
            OpenInKinshoko::Reference { .. }
        ));

        veils.set_safe_mode(true);
        let expect_blocked = |veils: &PinVeils, sealed| {
            let error = open(&pin, veils, sealed).unwrap_err();
            assert_eq!(
                serde_json::to_value(error).unwrap()["code"],
                "pinVeiledNoOpen"
            );
        };
        expect_blocked(&veils, Some(true));
        veils.reveal(&pin.id);
        expect_blocked(&veils, Some(true));
        expect_blocked(&veils, None);
        assert!(matches!(
            open(&pin, &veils, Some(false)).unwrap(),
            OpenInKinshoko::Reference { .. }
        ));

        pin.content = PinContent::Capture {
            capture_id: "capture".into(),
        };
        assert_eq!(
            open(&pin, &veils, None).unwrap(),
            OpenInKinshoko::Capture {
                capture_id: "capture".into(),
            }
        );
    }
}
