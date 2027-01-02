//! 原生钉图的编排（#277、ADR 0013）：输入（[`PinShell::pump`]）与应用壳的帧（[`Frame`]）→ 改
//! [`SavedPin`] → [`plan`](kinshoko_core::desktop::frame::plan) → 平台层与渲染层。不认识 Tauri，也不认识
//! 具体的平台层与渲染层：测试用假平台层（`FakeShell`）和一个只记录的假渲染层。
//!
//! 分工：
//! - 这里：打开、关闭、到时的收尾、把输入与渲染层的回报分给下面几块；
//! - [`screen`]：每一帧怎么上屏（重画、平移、换窗），路上有事时先记下；
//! - [`gesture`]：指针、滚轮、按键，按住开菜单；
//! - [`group`]：整组移动与缩放（Alt、菜单“整组移动”，#198），同组的细边框；
//! - [`frames`]：应用壳推来的帧（菜单动作、贴边隐藏、遮蔽、设置）。
//!
//! 内容此刻在哪由 [`ContentMotion`] 按时间求出：缩放（滚轮、拖角、“原始大小”）以 `ZOOM_MS`、贴边以
//! `SLIDE_MS` 的 `easeOutCubic` 从此刻看到的位置过渡到新目标，动画中再来输入就从当前位置重新计时
//! （沿用以前钉图层的 `motion.retarget`）。动画中每 [`ANIM_FRAME`] 上屏一次。
//!
//! 手势（滚轮、拖动、动画）在最后一次变化、动画结束后 [`SETTLE_MS`] 结束（[`Orchestra::tick`]）：
//! 窗口收回刚好盖住钉图，再按显示尺寸要一张派生图（[`source_size`]）。

use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use kinshoko_core::desktop::frame::{ContentMotion, Monitor, SourceSize, source_size};
use kinshoko_core::desktop::{SavedPin, ScreenRect};
use pin_shell::trace::{Step, Trace};
use pin_shell::{
    Display, GameInFront, Key, MenuKeyGate, MenuKeyTicket, PinCursor, PinId, PinInput, PinKeys,
    PinShell, PointerButton, PointerKind,
};

use crate::desktop::pins::alignment::PinSave;

use super::port::{RenderEvent, RenderPort};

mod device;
mod frames;
mod gesture;
mod group;
mod notices;
mod screen;

pub use frames::{Frame, Look};
use gesture::Gesture;
use group::Group;
use screen::Pending;

/// 停手多久算手势结束（ADR 0005、#281）。
pub const SETTLE_MS: u64 = 120;
/// 动画中多久上屏一次：比最快的显示器的刷新周期还短，合成器每次刷新取最新的一次提交。
pub const ANIM_FRAME: Duration = Duration::from_millis(4);
/// 提示在钉图上留多久（沿用以前钉图层的 1600 ms）。
pub const NOTICE_MS: u64 = 1600;
/// 读不到图、又没有别的原因时写的话（沿用以前钉图层的同一句）。
pub fn missing() -> String {
    crate::ui_text::text(crate::ui_text::Text::PinUnreadable).to_owned()
}
/// 光标在钉图上时拦下的键：Esc 关闭，H／V 翻转，R／Shift+R 旋转。菜单打开时一个都不拦。
const KEYS: [Key; 4] = [
    Key::Escape,
    Key::Letter('H'),
    Key::Letter('V'),
    Key::Letter('R'),
];

/// 这次交互改的是哪组钉图字段。
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum SaveField {
    Placement,
    Drag,
    Turn(Trace),
    Opacity,
}

/// 编排要应用壳做的事。
#[derive(Debug, PartialEq)]
pub enum Effect {
    /// 钉图状态改了，写进桌面上的参考组；只提交这次交互改的字段。
    Saved(PinSave),
    /// 画师把这张钉图提到了最前面，不改变它的位置和大小。
    Raised(String),
    /// 钉图第一次显示出来。
    Shown(String),
    /// 画师要关掉它（Esc）：走应用的关闭流程，流程里再调 [`Orchestra::close`]。
    CloseRequested(String, Trace, pin_shell::KeyStamp),
    /// 钉图的窗口已关。
    Closed(String),
    /// 第一帧之前读不到图或画不上：钉图已在收掉，应用收掉本次运行的记录，状态留到下次启动。
    Failed(String),
    Cancelled(String),
    /// 菜单打开期间，代次令牌负责暂停钩子拦键。
    Menu {
        pin: String,
        reveal: bool,
        keys: MenuKeyTicket,
    },
    /// 收起（贴边隐藏）着的钉图被画师就地拖动、缩放或翻转了：从此刻的位置算起，不再算收起。
    Released(String),
    /// 写进运行日志的警告。
    Warn(&'static str, String),
}

impl Effect {
    pub fn key(&self) -> Option<&str> {
        match self {
            Self::Warn(..) => None,
            Self::Saved(update) => Some(&update.pin),
            Self::Menu { pin, .. }
            | Self::Raised(pin)
            | Self::CloseRequested(pin, ..)
            | Self::Released(pin)
            | Self::Failed(pin)
            | Self::Closed(pin)
            | Self::Cancelled(pin)
            | Self::Shown(pin) => Some(pin),
        }
    }
}

/// 一次提交：给逐帧核对（`tools/pin-frame-check`）记录屏幕上应当出现的画面。
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Submit {
    pub pin: PinId,
    pub content: ScreenRect,
    pub window: ScreenRect,
    /// 这一帧显示的缩放比例（动画中途不是钉图保存的比例）。
    pub scale: f64,
    pub opacity: f64,
}

type OnSubmit = Box<dyn FnMut(&Submit)>;

/// 一张打开着的钉图。
struct Live {
    key: String,
    pin: SavedPin,
    look: Look,
    geometry_version: u64,
    /// Only this offer can still roll back this open pin.
    layout_offer: Option<uuid::Uuid>,
    /// 内容静止时在哪：一般是钉图的原位，贴边收起、滑出时是那里。
    target: ScreenRect,
    /// 贴边收起、悬停滑出或正在滑回原位。
    tucked: bool,
    peeking: bool,
    click_through: bool,
    /// 内容此刻在哪（缩放、贴边的动画）。
    motion: ContentMotion,
    /// 确认显示后遮蔽淡出：清晰的源图还没到时为 `Waiting`。
    reveal: Reveal,
    /// 看得见的槽的窗口；还没显示为 `None`。
    window: Option<ScreenRect>,
    /// 上一次画进看得见的槽的内容矩形。
    drawn: ScreenRect,
    /// 看得见的槽里，小圆锁相对于内容左上角的位置。
    drawn_lock: Option<ScreenRect>,
    /// 上一次绘制之后，除了位置还有没有别的变化（透明度、换了源图、换了显示器配置文件）。
    fresh: bool,
    /// 上一次绘制按哪个显示器配置文件转的颜色。
    profile: Option<Arc<[u8]>>,
    display_scale: f64,
    pending: Option<Pending>,
    /// 路上有事时来的更新：是否手势中。
    dirty: Option<bool>,
    gesture_until: Option<Instant>,
    /// 动画中下一次上屏的时刻。
    frame_due: Option<Instant>,
    /// 滚轮缩放的锚点与取锚点时的光标。
    anchor: Option<((i32, i32), kinshoko_core::desktop::frame::ZoomAnchor)>,
    /// 按着的指针。
    gesture: Option<Gesture>,
    /// Only a repeated down from this same press can be a duplicate.
    menu_press: Option<(PointerKind, PointerButton, Instant)>,
    /// Signed fraction of a Ctrl+wheel notch, local to this open pin.
    opacity_remainder: f64,
    cursor: PinCursor,
    /// 最近一次要的源图，与它到了没有。
    requested: SourceSize,
    /// `requested` 还在路上。
    loading: bool,
    loaded: bool,
    /// 读不到图：画灰色占位与原因。
    placeholder: bool,
    /// 第一次显示的时刻（毫秒）：出现提示框从这时渐隐。渐隐完了为 `None`。
    appeared: Option<f64>,
    /// 底部的提示与它消失的时刻。
    notice: Option<(String, Instant)>,
    closing: bool,
    detached: bool,
    detach_sent: bool,
    close_trace: Trace,
    /// 设备丢失后等重新显示（`window` 为 `None`）时，丢失的时刻：不再出现提示框。
    restoring: Option<Instant>,
    /// 设备丢失时还在路上的绘制：它的回报随后到，不能当成重建后那一次的。
    stale_draw: bool,
    /// 画着同组的细边框（按着 Alt 停在钉图上、整组手势中，#198）。
    outlined: bool,
}

/// 确认显示之后的遮蔽。
#[derive(Debug, Clone, Copy, PartialEq)]
enum Reveal {
    /// 没在淡出：遮蔽与否看 [`Look::veiled`]。
    Idle,
    /// 已确认显示，清晰的源图还没到：先保持遮蔽。
    Waiting,
    /// 从这一刻（毫秒）开始淡出。
    Fading(f64),
}

/// 一台显示器：矩形、缩放比例、颜色配置文件。
struct Screen {
    rect: ScreenRect,
    scale: f64,
    profile: Option<Arc<[u8]>>,
}

pub struct Orchestra<S: PinShell, R: RenderPort> {
    // 渲染层先停下并释放 Surface，平台层才可销毁目标窗口。
    render: R,
    shell: S,
    pins: BTreeMap<PinId, Live>,
    // None invalidates the entire published snapshot, including removed ids.
    pending_views: Option<BTreeSet<PinId>>,
    partial: BTreeMap<String, PinId>,
    owners: BTreeMap<String, Weak<AtomicBool>>,
    next: u64,
    screens: Vec<Screen>,
    effects: Vec<Effect>,
    on_submit: Option<OnSubmit>,
    /// 动画时间的原点与此刻（每个入口先记下 `now`）。
    epoch: Instant,
    now: Instant,
    menu_keys: MenuKeyGate,
    /// 前台是不是游戏（ADR 0027）。
    game: GameInFront,
    /// Esc 与 R 各记一次，避免按住不放或连续按键刷屏。
    key_ignored_at: [Option<Instant>; 2],
    /// 整组操作的状态（#198）。
    group: Group,
    notices: BTreeMap<PinId, notices::NoticeSurface>,
}

impl<S: PinShell, R: RenderPort> Orchestra<S, R> {
    #[cfg(test)]
    pub fn new(shell: S, render: R) -> Self {
        Self::with_gates(
            shell,
            render,
            MenuKeyGate::default(),
            GameInFront::default(),
        )
    }

    pub fn with_gates(mut shell: S, render: R, menu_keys: MenuKeyGate, game: GameInFront) -> Self {
        let keys = PinKeys::new(KEYS).with_menu_gate(menu_keys.clone());
        shell.set_keys(keys.yielding_to(game.clone()));
        let screens = to_screens(shell.displays());
        let now = Instant::now();
        Orchestra {
            shell,
            render,
            pins: BTreeMap::new(),
            pending_views: None,
            partial: BTreeMap::new(),
            owners: BTreeMap::new(),
            next: 1,
            screens,
            effects: Vec::new(),
            on_submit: None,
            epoch: now,
            now,
            menu_keys,
            game,
            key_ignored_at: [None; 2],
            group: Group::default(),
            notices: BTreeMap::new(),
        }
    }

    /// 每次提交前调用（逐帧核对要在画面上屏之前知道它）。
    pub fn on_submit(&mut self, f: impl FnMut(&Submit) + 'static) {
        self.on_submit = Some(Box::new(f));
    }

    pub fn open_owned(
        &mut self,
        frame: Frame,
        now: Instant,
        owner: Weak<AtomicBool>,
        above: &BTreeSet<String>,
    ) -> Result<(), String> {
        let key = frame.pin.id.clone();
        if self.owners.contains_key(&key) {
            return Err("pin already bound".into());
        }
        let Some(ticket) = owner.upgrade() else {
            return Ok(());
        };
        if ticket.load(Ordering::Acquire) {
            self.effects.push(Effect::Cancelled(key.clone()));
        } else {
            self.open_below(frame, now, above)?;
        }
        self.owners.insert(key, owner);
        Ok(())
    }

    pub fn effect_owner(&mut self, effect: &Effect) -> Option<Weak<AtomicBool>> {
        let key = effect.key()?;
        if matches!(effect, Effect::Closed(_) | Effect::Cancelled(_)) {
            self.owners.remove(key)
        } else {
            self.owners.get(key).cloned()
        }
    }

    pub fn close_owned(&mut self, key: &str, owner: &Weak<AtomicBool>, trace: Trace, retry: bool) {
        let same = self.owners.get(key).is_some_and(|live| live.ptr_eq(owner));
        if !same || owner.strong_count() == 0 {
            trace.mark(Step::CloseStale);
            return;
        }
        if retry && self.is_closing(key) {
            self.retry_close(key);
        } else {
            if retry {
                trace.mark(if self.partial.contains_key(key) {
                    Step::RetrySlots
                } else {
                    Step::RetryDispatch
                });
            }
            self.close(key, trace);
        }
    }

    #[cfg(test)]
    pub fn open(&mut self, frame: Frame, now: Instant) -> Result<(), String> {
        self.open_below(frame, now, &BTreeSet::new())
    }

    /// 建窗时按桌面的前后顺序排在已有钉图之间。图到了以后画好再显示。
    fn open_below(
        &mut self,
        frame: Frame,
        now: Instant,
        above: &BTreeSet<String>,
    ) -> Result<(), String> {
        self.now = now;
        if self.id_of(&frame.pin.id).is_some() {
            return Ok(());
        }
        let id = PinId(self.next);
        self.next += 1;
        let above = self
            .pins
            .iter()
            .filter_map(|(&id, p)| (!p.closing && above.contains(&p.key)).then_some(id))
            .collect();
        let targets = match self.shell.create_below(id, &above) {
            Ok(targets) => targets,
            Err(e) if self.shell.partial_creation(id) => {
                self.partial.insert(frame.pin.id.clone(), id);
                self.effects
                    .push(Effect::Warn("pin creation", e.to_string()));
                self.effects.push(Effect::Failed(frame.pin.id));
                return Ok(());
            }
            Err(e) => return Err(e.to_string()),
        };
        self.render.attach(id, targets);
        let size = source_size(&frame.pin, frame.look.veiled);
        // 已知读不到（资料库不可用、本设备没登记、原图不在，#66）：不读，直接画占位。
        let placeholder = frame.look.unavailable.is_some();
        if !placeholder {
            self.render.load(id, &frame.pin, size);
        }
        if frame.click_through {
            self.shell.set_click_through(id, true);
        }
        let at = self.ms(now);
        self.pending_views = None;
        self.pins.insert(
            id,
            Live {
                key: frame.pin.id.clone(),
                tucked: frame.click_through || frame.peeking || frame.content != frame.pin.rect(),
                peeking: frame.peeking,
                target: frame.content,
                motion: ContentMotion::new(frame.content.into(), at),
                drawn: frame.content,
                drawn_lock: None,
                pin: frame.pin,
                geometry_version: frame.look.version,
                layout_offer: None,
                look: frame.look,
                click_through: frame.click_through,
                reveal: Reveal::Idle,
                window: None,
                fresh: false,
                profile: None,
                display_scale: 1.0,
                pending: None,
                dirty: None,
                gesture_until: None,
                frame_due: None,
                anchor: None,
                gesture: None,
                menu_press: None,
                opacity_remainder: 0.0,
                cursor: PinCursor::Arrow,
                requested: size,
                loading: !placeholder,
                loaded: placeholder,
                placeholder,
                appeared: None,
                notice: None,
                closing: false,
                detached: false,
                detach_sent: false,
                close_trace: Trace::default(),
                restoring: None,
                stale_draw: false,
                outlined: self.group.outlined(),
            },
        );
        if placeholder {
            self.update(id, false);
        }
        Ok(())
    }

    /// 放到最上面（框选窗口关掉后，系统把激活交还的置顶窗口会盖住新钉图）。
    pub fn raise(&mut self, key: &str) {
        if let Some(id) = self.id_of(key)
            && !self.pins[&id].closing
        {
            self.shell.raise(id);
        }
    }

    /// 关掉一张钉图：先让渲染层丢掉 Surface，报完再关窗口（[`Effect::Closed`]）。
    pub fn close(&mut self, key: &str, trace: Trace) {
        if let Some(&id) = self.partial.get(key) {
            let done = self.shell.close_observed(id, trace);
            trace.mark(Step::SlotReceipts(done));
            if done == [true, true] {
                self.partial.remove(key);
                self.effects.push(Effect::Closed(key.to_owned()));
            }
            return;
        }
        let Some(id) = self.id_of(key) else {
            trace.mark(Step::CloseMissing);
            return;
        };
        self.invalidate(id);
        let live = self.pins.get_mut(&id).expect("刚找到");
        if !std::mem::replace(&mut live.closing, true) {
            live.close_trace = trace;
            live.pending = None;
            live.dirty = None;
            self.shell.withdraw(id);
            self.request_detach(id);
        } else {
            trace.mark(Step::AlreadyClosing);
        }
        if self.group.dragged_by(id) {
            self.end_group_drag();
        }
    }

    fn request_detach(&mut self, id: PinId) {
        let live = self.pins.get_mut(&id).expect("closing pin");
        live.close_trace.mark(Step::DetachRequested);
        if self.render.detach(id) {
            live.detach_sent = true;
        } else {
            live.close_trace.mark(Step::DetachRejected);
        }
    }

    pub fn is_closing(&self, key: &str) -> bool {
        self.id_of(key).is_some_and(|id| self.pins[&id].closing)
    }

    pub fn retry_close(&mut self, key: &str) {
        let Some(id) = self.id_of(key) else { return };
        let live = &self.pins[&id];
        if !live.closing {
            return;
        }
        if live.detached {
            live.close_trace.mark(Step::RetrySlots);
            self.finish_close(id);
        } else {
            // The render worker serializes detach and acknowledges even a repeated remove.
            if live.detach_sent {
                live.close_trace.mark(Step::DetachUnconfirmed);
            }
            live.close_trace.mark(Step::RetryDetach);
            self.request_detach(id);
        }
    }

    fn finish_close(&mut self, pin: PinId) {
        let trace = self.pins[&pin].close_trace;
        let done = self.shell.close_observed(pin, trace);
        trace.mark(Step::SlotReceipts(done));
        if done == [true, true] {
            self.pending_views = None;
            let live = self.pins.remove(&pin).expect("detached pin");
            self.effects.push(Effect::Closed(live.key));
        }
    }

    pub fn take_effects(&mut self) -> Vec<Effect> {
        std::mem::take(&mut self.effects)
    }

    /// 下一件到时的事（手势结束、动画的下一帧、按住开菜单）；到时调 [`Orchestra::tick`]。
    pub fn next_deadline(&self) -> Option<Instant> {
        self.pins
            .values()
            .filter(|l| !l.closing)
            .flat_map(|l| {
                [
                    // 指针还按着时不收尾，松开时重新计时。
                    l.gesture_until.filter(|_| l.gesture.is_none()),
                    l.frame_due,
                    l.gesture.as_ref().and_then(Gesture::hold_due),
                    l.notice.as_ref().map(|(_, until)| *until),
                ]
            })
            .flatten()
            .chain(self.notices.values().filter_map(|n| n.until))
            .min()
    }

    /// 取出平台层排着的输入并处理。
    #[cfg(test)]
    pub fn pump(&mut self, now: Instant) {
        for input in self.shell.pump() {
            self.input(input, now);
        }
    }

    /// 到时的事：按住开菜单、动画的下一帧、手势收尾（窗口收回刚好盖住钉图，按显示尺寸换源图）。
    pub fn tick(&mut self, now: Instant) {
        self.now = now;
        self.expire_notices(now);
        self.check_holds(now);
        let ids: Vec<PinId> = self.pins.keys().copied().collect();
        for id in ids {
            let live = self.pins.get_mut(&id).expect("刚列出");
            if live.closing {
                continue;
            }
            if live.notice.as_ref().is_some_and(|(_, until)| now >= *until) {
                live.notice = None;
                live.fresh = false;
                live.frame_due = Some(now);
            }
            if live.gesture_until.is_some_and(|t| now >= t) && live.gesture.is_none() {
                self.pending_views = None;
                live.gesture_until = None;
                live.frame_due = None;
                live.anchor = None;
                let size = source_size(&live.pin, live.look.veiled);
                if live.look.unavailable.is_none() && size != live.requested {
                    live.requested = size;
                    live.loading = true;
                    self.render.load(id, &live.pin, size);
                }
                self.update(id, false);
            } else if live.frame_due.is_some_and(|t| now >= t) {
                live.frame_due = None;
                let gesture = live.gesture_until.is_some();
                self.update(id, gesture);
            }
        }
    }

    pub fn input(&mut self, input: PinInput, now: Instant) {
        self.now = now;
        match input {
            PinInput::Swapped { pin, .. } => self.swapped(pin),
            PinInput::Wheel {
                pin,
                at,
                notches,
                ctrl,
                alt,
            } => self.wheel(pin, at, notches, ctrl, alt),
            PinInput::Pointer(p) => self.pointer(p),
            PinInput::Key {
                pin,
                key,
                shift,
                repeat,
                trace,
                stamp,
            } => {
                trace.mark(Step::Drained);
                self.key(pin, key, shift, repeat, trace, stamp)
            }
            PinInput::DisplaysChanged => {
                self.pending_views = None;
                self.screens = to_screens(self.shell.displays());
                let ids: Vec<PinId> = self.pins.keys().copied().collect();
                for id in ids {
                    let gesture = self.pins[&id].gesture_until.is_some();
                    self.update(id, gesture);
                }
            }
            PinInput::Alt { held } => self.alt_changed(held),
        }
    }

    pub fn render_event(&mut self, event: RenderEvent, now: Instant)
    where
        R: super::render::LoadReceipts,
    {
        if let RenderEvent::Loaded { pin, .. } | RenderEvent::LoadFailed { pin, .. } = &event
            && !self.render.accept_load(*pin)
        {
            return;
        }
        self.now = now;
        if self.notice_event(&event, now) {
            return;
        }
        match event {
            RenderEvent::Drawn { pin, result } => self.drawn(pin, result),
            RenderEvent::Loaded { pin, size } => {
                let at = self.ms(now);
                let Some(live) = self.live(pin) else { return };
                if live.look.unavailable.is_some() || size != live.requested {
                    return;
                }
                live.loaded = true;
                live.loading = false;
                live.placeholder = false;
                live.fresh = false;
                if live.reveal == Reveal::Waiting {
                    live.reveal = Reveal::Fading(at);
                }
                let gesture = live.gesture_until.is_some();
                self.update(pin, gesture);
            }
            RenderEvent::LoadFailed { pin, reason } => {
                if let Some(live) = self.live(pin).filter(|l| l.look.unavailable.is_none()) {
                    // 画占位与原因（以前钉图层也是这样）；已有图时留着原来的图。
                    live.loading = false;
                    let first = !std::mem::replace(&mut live.loaded, true);
                    if first {
                        live.placeholder = true;
                        live.fresh = false;
                    }
                    let gesture = live.gesture_until.is_some();
                    self.effects.push(Effect::Warn("原生钉图读不到图", reason));
                    self.invalidate(pin);
                    if first {
                        self.update(pin, gesture);
                    }
                }
            }
            RenderEvent::Detached { pin } => {
                if let Some(live) = self.pins.get_mut(&pin)
                    && live.closing
                    && live.detach_sent
                    && !live.detached
                {
                    live.detached = true;
                    live.close_trace.mark(Step::Detached);
                    self.finish_close(pin);
                }
            }
            RenderEvent::DeviceLost => {
                self.pending_views = None;
                self.device_lost()
            }
        }
    }

    pub fn renderer(&self) -> &R {
        &self.render
    }

    /// 平台层（应用壳查窗口句柄用）。
    pub fn platform(&self) -> &S {
        &self.shell
    }

    fn id_of(&self, key: &str) -> Option<PinId> {
        self.pins
            .iter()
            .find(|(_, l)| l.key == key)
            .map(|(id, _)| *id)
    }

    fn invalidate(&mut self, id: PinId) {
        if let Some(ids) = &mut self.pending_views {
            ids.insert(id);
        }
    }

    /// 打开着、没在关的钉图。
    fn live(&mut self, pin: PinId) -> Option<&mut Live> {
        self.pins.get_mut(&pin).filter(|l| !l.closing)
    }

    /// 从动画时间的原点算起的毫秒。
    fn ms(&self, t: Instant) -> f64 {
        match t.checked_duration_since(self.epoch) {
            Some(d) => d.as_secs_f64() * 1000.0,
            None => -(self.epoch - t).as_secs_f64() * 1000.0,
        }
    }

    fn monitors(&self) -> Vec<Monitor> {
        self.screens
            .iter()
            .map(|s| Monitor {
                rect: s.rect,
                scale: s.scale,
            })
            .collect()
    }
}

#[cfg(test)]
impl<S: PinShell, R: RenderPort> Orchestra<S, R> {
    pub fn shell(&mut self) -> &mut S {
        &mut self.shell
    }

    pub fn render(&mut self) -> &mut R {
        &mut self.render
    }
}

fn to_screens(displays: Vec<Display>) -> Vec<Screen> {
    displays
        .into_iter()
        .map(|d| Screen {
            rect: d.rect,
            scale: d.scale,
            profile: d.profile.map(Arc::from),
        })
        .collect()
}

#[cfg(test)]
mod tests;
