//! 指针、滚轮与按键（沿用以前钉图层 `PinView` 的规则）：鼠标、笔、触摸走同一套，按住拖动移动，按住右下角
//! 缩放区拖动缩放（左上角不动），锁定时都不动、只等按住开菜单；滚轮以光标为中心缩放，Ctrl+滚轮调
//! 透明度；H/V 翻转，R/Shift+R 旋转，Esc 关闭。菜单：鼠标右键、笔的侧键，或笔与触摸按住不动约半秒
//! （同一次按下只开一次）。按下的钉图到最上层。按着 Alt（或菜单“整组移动”之后）拖动、按着 Alt 滚
//! 滚轮作用于整组（[`super::group`]，#198）。
//!
//! 坐标都是屏幕物理像素；以 CSS 像素定的阈值（按住的容差、缩放区）按光标所在显示器的缩放比例换算。

use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::{
    HOLD_MS, HOLD_SLOP, Hit, PointerKind, ZOOM_MS, ZoomAnchor, ZoomStart, corner_zoom_scale,
    held_for_menu, hit, press_opens_menu, scale_at, wheel_opacity, wheel_zoom_scale,
};
use kinshoko_core::desktop::{ScreenRect, Turn};
use pin_shell::{Key, PinCursor, PinId, PinShell, Pointer, PointerEvent};

use super::super::port::RenderPort;
use super::{Effect, Orchestra, SETTLE_MS, SaveField};

/// Fallback if opening a popup costs us the release or capture-loss event.
const MENU_PRESS_TIMEOUT: Duration = Duration::from_millis(800);

/// 按着的指针。
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Gesture {
    kind: PointerKind,
    hold_scale: f64,
    /// 按下处与最近一次的位置，按下的时刻。
    down: (i32, i32),
    last: (i32, i32),
    at: Instant,
    /// 移动曾经超过按住的容差：这一笔是拖动，回到起点也不再算按住。
    dragged: bool,
    /// 已经判断过按住开菜单。
    held: bool,
    grab: Grab,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Grab {
    /// 拖动：按下时内容的左上角。
    Move { origin: (i32, i32) },
    /// 拖右下角缩放：按下时的缩放与尺寸，左上角不动。
    Zoom {
        origin: (i32, i32),
        start: ZoomStart,
    },
    /// 锁定的钉图：只等按住开菜单。
    Hold,
    /// 整组拖动（[`super::group`]）：按下的这张锁定了也拖得动别的。
    Group,
}

impl Gesture {
    /// 笔与触摸按住多久后判断要不要开菜单。
    pub(super) fn hold_due(&self) -> Option<Instant> {
        (self.kind != PointerKind::Mouse && !self.dragged && !self.held)
            .then(|| self.at + Duration::from_millis(u64::from(HOLD_MS)))
    }
}

impl<S: PinShell, R: RenderPort> Orchestra<S, R> {
    pub(super) fn pointer(&mut self, p: Pointer) {
        let scale = scale_at(&self.monitors(), (f64::from(p.at.0), f64::from(p.at.1)));
        let at = self.ms(self.now);
        let now = self.now;
        if self.live(p.pin).is_none() {
            return;
        }
        match p.event {
            PointerEvent::Down(_) => {
                self.alt_changed(p.alt);
                self.group.forget_wheel();
            }
            PointerEvent::Move => {
                self.alt_changed(p.alt);
                self.hovered(Some(p.pin));
            }
            PointerEvent::Leave => self.hovered(None),
            PointerEvent::Up(_) | PointerEvent::Cancel => {}
        }
        let group = self.group.wants_drag(p.alt);
        let Some(live) = self.live(p.pin) else { return };
        let shown = live.motion.at(at).snap();
        let place = hit(shown, (f64::from(p.at.0), f64::from(p.at.1)), scale);
        match p.event {
            PointerEvent::Down(button) => {
                // 窗口在手势中盖着钉图以外的透明处：那里的按下不算。
                if place == Hit::Outside {
                    return;
                }
                let secondary = press_opens_menu(button);
                let reveal = !secondary
                    && live.look.veiled
                    && live.window.is_some()
                    && live
                        .drawn_lock
                        .is_some_and(|lock| on_lock(live.drawn, lock, p.at));
                if secondary || reveal {
                    if live.menu_press.is_some_and(|(kind, pressed, since)| {
                        kind == p.kind && pressed == button && now < since + MENU_PRESS_TIMEOUT
                    }) {
                        return;
                    }
                    live.menu_press = Some((p.kind, button, now));
                    self.open_menu(p.pin, reveal);
                    return;
                }
                live.menu_press = None;
                let target = live.target;
                let grab = if group {
                    Grab::Group
                } else if live.pin.locked {
                    Grab::Hold
                } else if place == Hit::ZoomCorner {
                    let (width, height) = live.pin.window_size();
                    Grab::Zoom {
                        origin: (target.x, target.y),
                        start: ZoomStart {
                            scale: live.pin.placement.scale,
                            width,
                            height,
                        },
                    }
                } else {
                    // 从此刻看到的位置拖（贴边滑动中途抓住时抓住的点留在指针下）。
                    Grab::Move {
                        origin: (shown.x, shown.y),
                    }
                };
                live.gesture = Some(Gesture {
                    kind: p.kind,
                    hold_scale: scale,
                    down: p.at,
                    last: p.at,
                    at: now,
                    dragged: false,
                    held: false,
                    grab,
                });
                if self.shell.raise(p.pin) {
                    self.effects
                        .push(Effect::Raised(self.pins[&p.pin].key.clone()));
                }
                if group {
                    self.start_group_drag(p.pin, p.at);
                }
            }
            PointerEvent::Move => {
                let Some(g) = live.gesture.as_mut() else {
                    let cursor = if place == Hit::ZoomCorner && !live.pin.locked {
                        PinCursor::ResizeNwse
                    } else {
                        PinCursor::Arrow
                    };
                    if std::mem::replace(&mut live.cursor, cursor) != cursor {
                        self.shell.set_cursor(p.pin, cursor);
                    }
                    return;
                };
                g.last = p.at;
                let (dx, dy) = (p.at.0 - g.down.0, p.at.1 - g.down.1);
                if f64::from(dx).hypot(f64::from(dy)) > HOLD_SLOP * g.hold_scale {
                    g.dragged = true;
                }
                if !g.dragged && g.kind != PointerKind::Mouse {
                    return;
                }
                match g.grab {
                    Grab::Hold => {}
                    Grab::Group => self.group_dragged((dx, dy)),
                    Grab::Move { origin } => {
                        let to = (origin.0 + dx, origin.1 + dy);
                        self.untuck(p.pin);
                        let live = self.pins.get_mut(&p.pin).expect("上面找到");
                        let placement = (live.pin.placement.x, live.pin.placement.y);
                        if to != placement && live.pin.move_to(to.0, to.1) {
                            live.anchor = None;
                            self.changed(p.pin, 0, Some(SaveField::Placement));
                        }
                    }
                    Grab::Zoom { origin, start } => {
                        let scale = corner_zoom_scale(start, f64::from(dx), f64::from(dy));
                        self.untuck(p.pin);
                        let live = self.pins.get_mut(&p.pin).expect("上面找到");
                        let before = live.pin.placement;
                        let anchor =
                            ZoomAnchor::new(&live.pin, (f64::from(origin.0), f64::from(origin.1)));
                        if anchor.zoom(&mut live.pin, scale) && live.pin.placement != before {
                            live.anchor = None;
                            self.changed(p.pin, ZOOM_MS, Some(SaveField::Placement));
                        }
                    }
                }
            }
            PointerEvent::Up(_) | PointerEvent::Cancel => {
                if live.menu_press.is_some_and(|(kind, button, _)| {
                    kind == p.kind
                        && (p.event == PointerEvent::Cancel || p.event == PointerEvent::Up(button))
                }) {
                    live.menu_press = None;
                }
                let g = live.gesture.take();
                if g.is_some() && live.gesture_until.is_some() {
                    // 松开后重新计时收尾（拖动中途停着不动时不收）。
                    let until = now + Duration::from_millis(SETTLE_MS);
                    live.gesture_until = live.gesture_until.map(|t| t.max(until));
                }
                if g.is_some_and(|g| g.grab == Grab::Group) {
                    self.end_group_drag();
                }
            }
            PointerEvent::Leave => {}
        }
    }

    pub(super) fn wheel(
        &mut self,
        pin: PinId,
        at: (i32, i32),
        notches: f64,
        ctrl: bool,
        alt: bool,
    ) {
        let Some(live) = self.live(pin) else { return };
        // 前端的 deltaY：向下为正，一格 100。按着指针时不缩放。
        let delta_y = -notches * 100.0;
        if live.gesture.is_some() || self.group.dragging() || delta_y == 0.0 || !delta_y.is_finite()
        {
            return;
        }
        if alt && !ctrl {
            self.alt_changed(true);
            self.group_wheel(at, delta_y);
            return;
        }
        self.group.forget_wheel();
        let Some(live) = self.live(pin) else { return };
        if ctrl {
            // A Windows notch can arrive as 120 separate 1/120 increments.
            // Snap only floating-point noise at a whole-notch boundary.
            let total = live.opacity_remainder + notches;
            let total = if (total - total.round()).abs() < 1e-12 {
                total.round()
            } else {
                total
            };
            live.opacity_remainder = total.fract();
            let steps = total.trunc();
            if steps == 0.0 {
                return;
            }
            let before = live.pin.opacity;
            live.pin.set_opacity(wheel_opacity(before, -steps * 100.0));
            if live.pin.opacity == before {
                return;
            }
            live.fresh = false;
            self.changed(pin, 0, Some(SaveField::Opacity));
            return;
        }
        if live.pin.locked {
            return;
        }
        self.untuck(pin);
        let live = self.pins.get_mut(&pin).expect("上面找到");
        let anchor = match live.anchor {
            Some((cursor, anchor)) if cursor == at => anchor,
            _ => ZoomAnchor::new(&live.pin, (f64::from(at.0), f64::from(at.1))),
        };
        live.anchor = Some((at, anchor));
        let scale = wheel_zoom_scale(live.pin.placement.scale, delta_y);
        let before = live.pin.placement;
        if anchor.zoom(&mut live.pin, scale) && live.pin.placement != before {
            self.changed(pin, ZOOM_MS, Some(SaveField::Placement));
        }
    }

    // 不上界面：快捷键交到编排后未作用于钉图的原因只写入运行日志。
    pub(super) fn key(
        &mut self,
        pin: PinId,
        key: Key,
        shift: bool,
        repeat: bool,
        trace: pin_shell::trace::Trace,
        stamp: pin_shell::KeyStamp,
    ) {
        use pin_shell::trace::Step;
        if key == Key::Escape && repeat {
            trace.mark(Step::Suppressed);
            return;
        }
        if self.menu_keys.is_open() {
            trace.mark(Step::MenuBlocked);
            self.key_ignored(key, "菜单正在打开或已经打开");
            return;
        }
        if self.live(pin).is_none() {
            trace.mark(Step::Missing);
            self.key_ignored(key, "目标钉图已关闭或正在关闭");
            return;
        }
        let live = &self.pins[&pin];
        let cancelled = self.owners.get(&live.key).is_some_and(|owner| {
            owner
                .upgrade()
                .is_none_or(|flag| flag.load(std::sync::atomic::Ordering::Acquire))
        });
        let valid = stamp.valid_for(pin, key, &self.menu_keys, self.now);
        if cancelled || live.click_through || !valid {
            trace.mark(Step::Suppressed);
            return;
        }
        // 菜单“整组移动”之后：Esc 先取消它，不关钉图。
        if key == Key::Escape && self.disarm_group_move() {
            trace.mark(Step::GroupCancelled);
            self.key_ignored(key, "已取消整组移动");
            return;
        }
        self.group.forget_wheel();
        // 关掉的正是拖着整组的那张：整组拖动随之结束（之后的松开到不了它）。
        if key == Key::Escape && self.group.dragged_by(pin) {
            self.end_group_drag();
        }
        let Some(live) = self.live(pin) else { return };
        let turn = match (key, shift) {
            (Key::Escape, _) => {
                let key = live.key.clone();
                live.gesture = None;
                trace.mark(Step::CloseRequested);
                self.effects.push(Effect::CloseRequested(key, trace, stamp));
                return;
            }
            (Key::Letter('H'), false) => Turn::FlipHorizontal,
            (Key::Letter('V'), false) => Turn::FlipVertical,
            (Key::Letter('R'), false) => Turn::RotateClockwise,
            (Key::Letter('R'), true) => Turn::RotateCounterClockwise,
            _ => return,
        };
        self.untuck(pin);
        let live = self.pins.get_mut(&pin).expect("上面找到");
        live.pin.turn(turn);
        live.anchor = None;
        trace.mark(Step::TurnApplied);
        live.fresh = false;
        self.changed(pin, 0, Some(SaveField::Turn(trace)));
    }

    // 不上界面：钉图快捷键交给编排后未作用于钉图的原因。
    fn key_ignored(&mut self, key: Key, reason: &'static str) {
        let (slot, name) = match key {
            Key::Escape => (0, "Esc"),
            Key::Letter('R') => (1, "R"),
            _ => return,
        };
        let last = &mut self.key_ignored_at[slot];
        if last.is_some_and(|at| self.now.saturating_duration_since(at) < Duration::from_secs(2)) {
            return;
        }
        *last = Some(self.now);
        self.effects.push(Effect::Warn(
            "钉图编排收到快捷键，未操作钉图",
            format!("{name}：{reason}"),
        ));
    }

    /// 打开菜单（`reveal`：确认显示被遮蔽的图）：键盘钩子不再拦键（菜单窗口要收键），按着的手势
    /// 作废。同一次按下只开一次。
    fn open_menu(&mut self, pin: PinId, reveal: bool) {
        let Some(live) = self.live(pin) else { return };
        live.gesture = None;
        let key = live.key.clone();
        self.end_group_drag();
        self.disarm_group_move();
        self.effects.push(Effect::Menu {
            pin: key,
            reveal,
            keys: self.menu_keys.open(),
        });
    }

    /// 笔与触摸按住到时：没怎么动就开菜单。
    pub(super) fn check_holds(&mut self, now: Instant) {
        let due: Vec<PinId> = self
            .pins
            .iter()
            .filter(|(_, l)| !l.closing)
            .filter(|(_, l)| {
                l.gesture
                    .as_ref()
                    .and_then(Gesture::hold_due)
                    .is_some_and(|t| now >= t)
            })
            .map(|(id, _)| *id)
            .collect();
        for id in due {
            let g = self.pins.get_mut(&id).and_then(|l| l.gesture.as_mut());
            let Some(g) = g else { continue };
            g.held = true;
            let at = (f64::from(g.down.0), f64::from(g.down.1));
            let elapsed = u32::try_from(now.duration_since(g.at).as_millis()).unwrap_or(u32::MAX);
            let last = (f64::from(g.last.0), f64::from(g.last.1));
            if held_for_menu(g.kind, at, last, elapsed, g.hold_scale) {
                self.open_menu(id, false);
            }
        }
    }

    /// 收起着的钉图被就地改：原位挪到此刻的位置，不再收起，不再点击穿透（与菜单动作的
    /// `change_here` 相同）。
    fn untuck(&mut self, pin: PinId) {
        let live = self.pins.get_mut(&pin).expect("调用方已找到");
        if !live.tucked {
            return;
        }
        let ScreenRect { x, y, .. } = live.target;
        live.pin.placement.x = x;
        live.pin.placement.y = y;
        live.anchor = None;
        live.tucked = false;
        if std::mem::replace(&mut live.click_through, false) {
            self.shell.set_click_through(pin, false);
        }
        let key = live.key.clone();
        self.effects.push(Effect::Released(key));
    }
}

fn on_lock(content: ScreenRect, lock: ScreenRect, at: (i32, i32)) -> bool {
    let radius = f64::from(lock.width) / 2.0;
    let cx = f64::from(content.x) + f64::from(lock.x) + radius;
    let cy = f64::from(content.y) + f64::from(lock.y) + radius;
    (f64::from(at.0) - cx).hypot(f64::from(at.1) - cy) <= radius
}
