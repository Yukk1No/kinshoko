//! 钉图的快捷键：钉图窗口不激活、拿不到键盘焦点，所以由低级键盘钩子按光标位置判断（ADR 0013）。
//! 这里是钩子回调里的全部判断，与平台无关：光标在不在某张钉图（含阴影）上、键在不在拦截表里。
//! 回调只查表，不能卡住，否则系统会跳过、移除钩子。

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use kinshoko_core::desktop::ScreenRect;

use crate::types::PinId;

/// 钉图认的键：按虚拟键码，即当前键盘布局上的那个字母或数字（与现在前端按 `KeyboardEvent.key`
/// 认 H/V/R 相同，德语布局按 Z 就是 Z）；在输入法之前取，不随输入法变。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Key {
    /// `A`～`Z`，大写。
    Letter(char),
    /// `0`～`9`（主键盘区）。
    Digit(u8),
    Escape,
    Delete,
    BracketLeft,
    BracketRight,
}

/// 光标在钉图上时拦下的键。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PinKeys {
    keys: BTreeSet<Key>,
    menu: Option<MenuKeyGate>,
    game: Option<GameInFront>,
}

impl PinKeys {
    /// 什么都不拦。
    pub fn none() -> PinKeys {
        PinKeys::default()
    }

    pub fn new(keys: impl IntoIterator<Item = Key>) -> PinKeys {
        PinKeys {
            keys: keys.into_iter().collect(),
            ..PinKeys::default()
        }
    }

    pub fn with_menu_gate(mut self, menu: MenuKeyGate) -> Self {
        self.menu = Some(menu);
        self
    }

    /// 游戏在前台时一个键也不拦。
    pub fn yielding_to(mut self, game: GameInFront) -> Self {
        self.game = Some(game);
        self
    }

    pub fn contains(&self, key: Key) -> bool {
        !self.menu_open() && !self.yielded() && self.keys.contains(&key)
    }

    pub fn is_empty(&self) -> bool {
        self.menu_open() || self.yielded() || self.keys.is_empty()
    }

    /// 游戏在前台，按键都归它。
    pub(crate) fn yielded(&self) -> bool {
        self.game.as_ref().is_some_and(GameInFront::get)
    }

    pub(crate) fn stamp(&self, at: Instant) -> KeyStamp {
        KeyStamp::new(at, self.menu.as_ref())
    }

    pub(crate) fn menu_open(&self) -> bool {
        self.menu.as_ref().is_some_and(MenuKeyGate::is_open)
    }
}

/// 前台此刻是不是游戏，由应用壳判断（ADR 0027）。各份共用同一个状态，改了立即对钩子生效，不用
/// 重新发布表。
#[derive(Debug, Clone, Default)]
pub struct GameInFront(Arc<AtomicBool>);

impl GameInFront {
    pub fn set(&self, in_front: bool) {
        self.0.store(in_front, Ordering::Release);
    }

    pub fn get(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

impl PartialEq for GameInFront {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for GameInFront {}

/// 菜单请求与键盘钩子共用的状态。关菜单只释放当前代次，无需投递恢复拦键的消息。
#[derive(Debug, Default)]
struct MenuGenerations {
    revision: AtomicU64,
    pending: AtomicU64,
    open: AtomicU64,
}

#[derive(Debug, Clone, Default)]
pub struct MenuKeyGate(Arc<MenuGenerations>);

impl PartialEq for MenuKeyGate {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for MenuKeyGate {}

/// Only a successfully posted, non-repeating Escape belongs to a fixed target.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyStamp {
    expires: Instant,
    revision: u64,
    posted_escape: Option<PinId>,
}

impl KeyStamp {
    fn new(at: Instant, gate: Option<&MenuKeyGate>) -> Self {
        let revision = gate.map_or(0, |g| g.0.revision.load(Ordering::Acquire));
        let expires = if gate.is_some_and(MenuKeyGate::is_open) {
            at
        } else {
            at + Duration::from_millis(u64::from(LATE_MS))
        };
        Self {
            expires,
            revision,
            posted_escape: None,
        }
    }

    pub(crate) fn posted(mut self, captured: Captured) -> Self {
        if captured.key == Key::Escape && !captured.repeat {
            self.posted_escape = Some(captured.pin);
        }
        self
    }

    pub(crate) fn can_post(self, now: Instant) -> bool {
        self.posted_escape.is_none() && now < self.expires
    }

    pub(crate) fn expired(self, now: Instant) -> bool {
        self.posted_escape.is_none() && now >= self.expires
    }

    pub fn valid_for(self, pin: PinId, key: Key, gate: &MenuKeyGate, now: Instant) -> bool {
        self.posted_escape
            .is_none_or(|target| key == Key::Escape && pin == target)
            && self.valid(gate, now)
    }

    pub fn valid(self, gate: &MenuKeyGate, now: Instant) -> bool {
        !self.expired(now)
            && !gate.is_open()
            && self.revision == gate.0.revision.load(Ordering::Acquire)
    }
}

impl MenuKeyGate {
    pub fn stamp(&self, at: Instant) -> KeyStamp {
        KeyStamp::new(at, Some(self))
    }

    pub fn invalidate(&self) {
        self.0.pending.store(0, Ordering::Release);
        self.0.revision.fetch_add(1, Ordering::AcqRel);
    }

    pub fn open(&self) -> MenuKeyTicket {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let generation = NEXT.fetch_add(1, Ordering::Relaxed);
        self.0.pending.store(generation, Ordering::Release);
        self.0.revision.fetch_add(1, Ordering::AcqRel);
        MenuKeyTicket {
            gate: self.clone(),
            generation,
        }
    }

    pub fn is_open(&self) -> bool {
        self.0.pending.load(Ordering::Acquire) != 0 || self.0.open.load(Ordering::Acquire) != 0
    }
}

/// 跟着菜单请求走。打开失败、消息被丢弃、菜单关掉时，释放当前代次。
#[derive(Debug, PartialEq, Eq)]
pub struct MenuKeyTicket {
    gate: MenuKeyGate,
    generation: u64,
}

impl MenuKeyTicket {
    pub fn is_current(&self) -> bool {
        self.gate.0.pending.load(Ordering::Acquire) == self.generation
    }

    /// 只在界面线程调用。替换失败时，旧菜单仍在，仍由旧菜单负责拦截。
    pub fn activate(&self) -> bool {
        if !self.is_current() {
            return false;
        }
        self.gate.0.open.store(self.generation, Ordering::Release);
        true
    }
}

impl Drop for MenuKeyTicket {
    fn drop(&mut self) {
        for generation in [&self.gate.0.open, &self.gate.0.pending] {
            let _ = generation.compare_exchange(
                self.generation,
                0,
                Ordering::AcqRel,
                Ordering::Acquire,
            );
        }
    }
}

/// 钩子回调查的表：看得见、不穿透的钉图窗口（从上到下）与要拦的键。
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct HitTable {
    pub pins: Vec<(PinId, ScreenRect)>,
    pub keys: PinKeys,
    /// 包含点击穿透的可见钉图。
    pub visible: bool,
}

impl HitTable {
    /// 光标下最上面的钉图。
    pub fn pin_at(&self, at: (i32, i32)) -> Option<PinId> {
        self.pins
            .iter()
            .find(|(_, r)| contains(r, at))
            .map(|(pin, _)| *pin)
    }

    pub fn hit(&self, key: Key, at: Option<(i32, i32)>) -> KeyHit {
        let menu_open = self.keys.menu_open();
        let enabled = self.keys.contains(key);
        KeyHit {
            pin: at
                .filter(|_| enabled || key.trace_slot().is_some())
                .and_then(|at| self.pin_at(at)),
            enabled,
            menu_open,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct KeyHit {
    pub pin: Option<PinId>,
    pub enabled: bool,
    pub menu_open: bool,
}

fn contains(r: &ScreenRect, (x, y): (i32, i32)) -> bool {
    let (x, y) = (i64::from(x), i64::from(y));
    x >= i64::from(r.x)
        && y >= i64::from(r.y)
        && x < i64::from(r.x) + i64::from(r.width)
        && y < i64::from(r.y) + i64::from(r.height)
}

/// 按键时按着的修饰键。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Mods {
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub win: bool,
}

/// 拦下的一次按键，交给编排。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Captured {
    pub pin: PinId,
    pub key: Key,
    pub shift: bool,
    pub repeat: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Verdict {
    /// 交给前台程序。
    Pass,
    /// 拦下；有按键事件时交给编排。
    Swallow(Option<Captured>),
}

// A swallowed down need not set the system's async key state. Keep ownership
// through refresh, but recover from a lost up after silence (repeats renew it).
pub(crate) const PRESS_TIMEOUT: Duration = Duration::from_secs(8);

#[derive(Debug, Clone, Copy)]
struct Press {
    key: Key,
    owner: Option<PinId>,
    last: Instant,
}

#[derive(Debug)]
pub(crate) struct KeyGate {
    held: [Option<Press>; 40],
    // Refresh may retire a capture without observing its up. This bit does
    // not keep the hook alive or prevent refresh. The next edge consumes it.
    pending_up: [bool; 40],
}

impl Default for KeyGate {
    fn default() -> Self {
        Self {
            held: [None; 40],
            pending_up: [false; 40],
        }
    }
}

// Queue every input in order. Only the last traced shortcut labels the wake.
pub(crate) fn enqueue(
    queue: &mut std::collections::VecDeque<crate::PinInput>,
    events: impl IntoIterator<Item = crate::PinInput>,
) -> Option<(Option<Key>, crate::trace::Trace)> {
    let start = queue.len();
    let mut wake = Default::default();
    for event in events {
        if let crate::PinInput::Key { key, trace, .. } = event
            && key.trace_slot().is_some()
        {
            wake = (Some(key), trace);
        }
        queue.push_back(event);
    }
    (queue.len() != start).then_some(wake)
}

impl Key {
    pub fn trace_slot(self) -> Option<usize> {
        [Key::Escape, Key::Letter('R')]
            .iter()
            .position(|&k| k == self)
    }

    // Exactly the keys produced by key_from_vk.
    fn slot(self) -> usize {
        match self {
            Self::Letter(c) => c as usize - 'A' as usize,
            Self::Digit(d) => 26 + usize::from(d),
            Self::Escape => 36,
            Self::Delete => 37,
            Self::BracketLeft => 38,
            Self::BracketRight => 39,
        }
    }
}

impl KeyGate {
    pub fn repeating(&self, key: Key) -> bool {
        self.held[key.slot()].is_some()
    }

    pub fn captured(&self, key: Key) -> bool {
        self.held[key.slot()].is_some_and(|press| press.owner.is_some())
    }

    pub fn last_capture(&self) -> Option<Instant> {
        self.held
            .iter()
            .flatten()
            .filter(|press| press.owner.is_some())
            .map(|press| press.last)
            .max()
    }

    // After silence, a repeat and a fresh down following a lost up look
    // identical. Forward that entire ambiguous press, never retarget it.
    pub fn expire(&mut self, key: Key, now: Instant) -> bool {
        let i = key.slot();
        if self.pending_up[i] {
            self.unavailable(key);
            return true;
        }
        if let Some(press) = self.held[i]
            && now.duration_since(press.last) >= PRESS_TIMEOUT
        {
            self.held[i] = None;
            if press.owner.is_some() {
                self.unavailable(key);
            }
            return true;
        }
        false
    }

    // Only the first delivery can transfer ownership to the foreground.
    pub fn dispatch_down<E>(
        &mut self,
        hit: KeyHit,
        key: Key,
        mods: Mods,
        deliver: impl FnOnce(Captured) -> Result<(), E>,
    ) -> Result<Verdict, (bool, E)> {
        let verdict = self.decide_down(hit, key, mods);
        if let Verdict::Swallow(Some(captured)) = verdict
            && let Err(error) = deliver(captured)
        {
            if !captured.repeat {
                self.held[key.slot()] = None;
                self.unavailable(key);
            }
            return Err((captured.repeat, error));
        }
        Ok(verdict)
    }

    pub fn unavailable(&mut self, key: Key) -> bool {
        self.pending_up[key.slot()] = false;
        self.press(key, None).is_some()
    }

    fn press(&mut self, key: Key, owner: Option<PinId>) -> Option<PinId> {
        let last = Instant::now();
        let press = self.held[key.slot()].get_or_insert(Press { key, owner, last });
        press.last = last;
        press.owner
    }

    /// `key` 为 None 表示不是钉图认的键。带 Ctrl、Alt、Win 的组合键是给前台程序的，不拦。
    #[cfg(test)]
    fn down(&mut self, table: &HitTable, key: Option<Key>, at: (i32, i32), mods: Mods) -> Verdict {
        let Some(key) = key else {
            return Verdict::Pass;
        };
        self.decide_down(table.hit(key, Some(at)), key, mods)
    }

    fn decide_down(&mut self, hit: KeyHit, key: Key, mods: Mods) -> Verdict {
        let pin = hit.pin.filter(|_| hit.enabled);
        let repeat = self.repeating(key);
        let shifted_flip = mods.shift && matches!(key, Key::Letter('H' | 'V'));
        let candidate = pin.filter(|_| !(mods.ctrl || mods.alt || mods.win || shifted_flip));
        let Some(owner) = self.press(key, candidate) else {
            return Verdict::Pass;
        };
        if repeat && (key == Key::Escape || pin != Some(owner)) {
            return Verdict::Swallow(None);
        }
        Verdict::Swallow(Some(Captured {
            pin: owner,
            key,
            shift: mods.shift,
            repeat,
        }))
    }

    /// 没有按着的键（这时重装钩子不会丢掉一次松开）。
    pub fn idle(&self) -> bool {
        self.held.iter().all(Option::is_none)
    }

    /// 忘掉物理上已经松开的键：钩子被系统移除期间松开的键，钩子收不到它的松开。
    pub fn forget_released(&mut self, now: Instant, still_down: impl Fn(Key) -> bool) {
        for (i, slot) in self.held.iter_mut().enumerate() {
            if let Some(press) = slot
                && (press.owner.is_none() || now.duration_since(press.last) >= PRESS_TIMEOUT)
                && !still_down(press.key)
            {
                self.pending_up[i] = press.owner.is_some();
                *slot = None;
            }
        }
    }

    pub fn up(&mut self, key: Option<Key>) -> Verdict {
        let Some(key) = key else {
            return Verdict::Pass;
        };
        let i = key.slot();
        let pending = std::mem::take(&mut self.pending_up[i]);
        let captured = self.held[i].take().is_some_and(|p| p.owner.is_some());
        if captured || pending {
            Verdict::Swallow(None)
        } else {
            Verdict::Pass
        }
    }
}

/// 回调送达比按键晚这么多毫秒，就当系统可能已因超时移除钩子，重新安装。系统的超时
/// （`LowLevelHooksTimeout`）至少几百毫秒，这里取小一些。
pub(crate) const LATE_MS: u32 = 200;

/// 按键时刻 `event_ms` 与回调时刻 `now_ms`（都是系统毫秒计数，会回绕）相差太多时返回差值。
pub(crate) fn late_ms(event_ms: u32, now_ms: u32) -> Option<u32> {
    let d = now_ms.wrapping_sub(event_ms);
    // 差值“为负”（回绕后极大）说明时间戳比现在还新，不算晚。
    (LATE_MS..u32::MAX / 2).contains(&d).then_some(d)
}

/// 快捷键在钩子里没有交给钉图时的情况。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct KeyContext {
    /// 光标在某张钉图（含阴影）上。
    pub over_pin: bool,
    /// Esc 在拦截表里（菜单打开时拦截表是空的）。
    pub esc_enabled: bool,
    pub key_enabled: bool,
    pub menu_open: bool,
    pub injected: bool,
    pub held: bool,
    pub shift: bool,
    pub ctrl: bool,
    pub alt: bool,
    pub win: bool,
}

impl KeyContext {
    pub(crate) fn new(hit: KeyHit, keys: &PinKeys, mods: Mods, injected: bool, held: bool) -> Self {
        Self {
            over_pin: hit.pin.is_some(),
            esc_enabled: !hit.menu_open && keys.keys.contains(&Key::Escape),
            key_enabled: hit.enabled,
            menu_open: hit.menu_open,
            injected,
            held,
            shift: mods.shift,
            ctrl: mods.ctrl,
            alt: mods.alt,
            win: mods.win,
        }
    }

    pub(crate) fn worth_reporting(self, key: Key, visible: bool) -> bool {
        match key {
            Key::Escape => visible || self.menu_open,
            Key::Letter('R') => self.over_pin || self.menu_open,
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: Key = Key::Letter('H');
    const R: Key = Key::Letter('R');

    fn table() -> HitTable {
        HitTable {
            // 1 号在 2 号上面，两者重叠在 50..100。
            pins: vec![
                (
                    PinId(1),
                    ScreenRect {
                        x: 50,
                        y: 0,
                        width: 100,
                        height: 100,
                    },
                ),
                (
                    PinId(2),
                    ScreenRect {
                        x: 0,
                        y: 0,
                        width: 100,
                        height: 100,
                    },
                ),
            ],
            keys: PinKeys::new([H, R, Key::Escape]),
            visible: true,
        }
    }

    fn shift() -> Mods {
        Mods {
            shift: true,
            ..Mods::default()
        }
    }

    #[test]
    fn shifted_flips_stay_with_the_foreground_for_the_whole_press() {
        let mut g = KeyGate::default();
        let mut t = table();
        let v = Key::Letter('V');
        t.keys = PinKeys::new([H, v, R]);
        let at = (10, 10);
        for key in [H, v] {
            assert_eq!(g.down(&t, Some(key), at, shift()), Verdict::Pass);
            assert_eq!(g.down(&t, Some(key), at, Mods::default()), Verdict::Pass);
            assert_eq!(g.up(Some(key)), Verdict::Pass);

            assert!(matches!(
                g.down(&t, Some(key), at, Mods::default()),
                Verdict::Swallow(Some(_))
            ));
            assert!(matches!(
                g.down(&t, Some(key), at, shift()),
                Verdict::Swallow(_)
            ));
            assert_eq!(g.up(Some(key)), Verdict::Swallow(None));
        }
        assert!(matches!(
            g.down(&t, Some(R), at, shift()),
            Verdict::Swallow(Some(Captured { shift: true, .. }))
        ));
    }

    #[test]
    fn key_over_a_pin_goes_to_the_topmost_pin() {
        let mut g = KeyGate::default();
        let v = g.down(&table(), Some(H), (60, 10), Mods::default());
        assert_eq!(
            v,
            Verdict::Swallow(Some(Captured {
                pin: PinId(1),
                key: H,
                shift: false,
                repeat: false
            }))
        );
        assert_eq!(
            g.down(&table(), Some(R), (10, 10), shift()),
            Verdict::Swallow(Some(Captured {
                pin: PinId(2),
                key: R,
                shift: true,
                repeat: false
            }))
        );
    }

    #[test]
    fn rect_edges_are_half_open() {
        let t = table();
        assert_eq!(t.pin_at((149, 99)), Some(PinId(1)));
        assert_eq!(t.pin_at((150, 50)), None);
        assert_eq!(t.pin_at((0, 100)), None);
        assert_eq!(t.pin_at((-1, 0)), None);
    }

    #[test]
    fn keys_pass_when_the_cursor_is_not_on_a_pin() {
        let mut g = KeyGate::default();
        assert_eq!(
            g.down(&table(), Some(H), (500, 10), Mods::default()),
            Verdict::Pass
        );
        assert_eq!(g.up(Some(H)), Verdict::Pass);
    }

    #[test]
    fn keys_not_in_the_table_pass() {
        let mut g = KeyGate::default();
        assert_eq!(
            g.down(&table(), Some(Key::Letter('V')), (10, 10), Mods::default()),
            Verdict::Pass
        );
        assert_eq!(
            g.down(&table(), None, (10, 10), Mods::default()),
            Verdict::Pass
        );
    }

    #[test]
    fn empty_table_while_the_menu_is_open_passes_everything() {
        let mut g = KeyGate::default();
        let t = HitTable {
            keys: PinKeys::none(),
            ..table()
        };
        assert_eq!(
            g.down(&t, Some(Key::Escape), (10, 10), Mods::default()),
            Verdict::Pass
        );
    }

    #[test]
    fn shortcuts_of_the_foreground_program_pass() {
        let mut g = KeyGate::default();
        for mods in [
            Mods {
                ctrl: true,
                ..Mods::default()
            },
            Mods {
                alt: true,
                ..Mods::default()
            },
            Mods {
                win: true,
                ..Mods::default()
            },
        ] {
            assert_eq!(g.down(&table(), Some(H), (10, 10), mods), Verdict::Pass);
        }
    }

    #[test]
    fn release_of_a_swallowed_key_is_swallowed_even_off_the_pin() {
        let mut g = KeyGate::default();
        g.down(&table(), Some(H), (10, 10), Mods::default());
        assert!(!g.idle());
        assert_eq!(g.up(Some(H)), Verdict::Swallow(None));
        assert!(g.idle());
        // 只拦一次：下一次松开（没拦下的按下）照常放行。
        assert_eq!(g.up(Some(H)), Verdict::Pass);
    }

    #[test]
    fn auto_repeat_of_a_swallowed_key_stays_swallowed() {
        let mut g = KeyGate::default();
        g.down(&table(), Some(R), (10, 10), Mods::default());
        assert_eq!(
            g.down(&table(), Some(R), (10, 10), Mods::default()),
            Verdict::Swallow(Some(Captured {
                pin: PinId(2),
                key: R,
                shift: false,
                repeat: true
            }))
        );
        // 光标移开后的重复仍拦下，但不再交给钉图。
        assert_eq!(
            g.down(&table(), Some(R), (900, 10), Mods::default()),
            Verdict::Swallow(None)
        );
    }

    #[test]
    fn repeats_are_swallowed_but_not_dispatched_once_the_key_is_disabled() {
        let mut g = KeyGate::default();
        g.down(&table(), Some(R), (10, 10), Mods::default());
        let menu = HitTable {
            keys: PinKeys::none(),
            ..table()
        };
        assert_eq!(
            g.down(&menu, Some(R), (10, 10), Mods::default()),
            Verdict::Swallow(None)
        );
        assert_eq!(g.up(Some(R)), Verdict::Swallow(None));
    }

    #[test]
    fn keys_released_while_the_hook_was_gone_are_forgotten() {
        let mut g = KeyGate::default();
        g.down(&table(), Some(H), (10, 10), Mods::default());
        g.down(&table(), Some(R), (10, 10), Mods::default());
        let now = Instant::now();
        g.forget_released(now, |_| false);
        assert!(g.captured(H) && g.captured(R));
        g.forget_released(now + PRESS_TIMEOUT, |k| k == R);
        assert!(!g.idle());
        g.forget_released(now + PRESS_TIMEOUT, |_| false);
        assert!(g.idle());
        assert!(g.expire(H, now + PRESS_TIMEOUT));
        assert_eq!(
            g.down(&table(), Some(H), (10, 10), Mods::default()),
            Verdict::Pass
        );
        assert_eq!(g.up(Some(H)), Verdict::Pass);
        assert!(matches!(
            g.down(&table(), Some(H), (10, 10), Mods::default()),
            Verdict::Swallow(Some(Captured { repeat: false, .. }))
        ));
    }

    #[test]
    fn a_key_pressed_off_the_pin_is_not_taken_when_the_cursor_arrives() {
        let mut g = KeyGate::default();
        assert_eq!(
            g.down(&table(), Some(H), (900, 10), Mods::default()),
            Verdict::Pass
        );
        // 按住不放、光标移到钉图上：自动重复和松开都还是前台程序的。
        assert_eq!(
            g.down(&table(), Some(H), (10, 10), Mods::default()),
            Verdict::Pass
        );
        assert_eq!(g.up(Some(H)), Verdict::Pass);
        // 下一次按下重新判断。
        assert!(matches!(
            g.down(&table(), Some(H), (10, 10), Mods::default()),
            Verdict::Swallow(Some(_))
        ));
    }

    #[test]
    fn only_posted_escape_outlives_the_deadline_and_only_for_its_target() {
        let gate = MenuKeyGate::default();
        let at = Instant::now();
        let stamp = gate.stamp(at);
        let esc = Captured {
            pin: PinId(1),
            key: Key::Escape,
            shift: false,
            repeat: false,
        };
        let posted = stamp.posted(esc);
        for ms in [199, 200, 201] {
            let now = at + Duration::from_millis(ms);
            assert_eq!(stamp.can_post(now), ms < 200);
            assert!(!posted.can_post(now));
            assert_eq!(stamp.valid(&gate, now), ms < 200);
            let rotate = stamp.posted(Captured { key: R, ..esc });
            assert_eq!(rotate.valid(&gate, now), ms < 200);
            let repeat = stamp.posted(Captured {
                repeat: true,
                ..esc
            });
            assert_eq!(repeat.valid(&gate, now), ms < 200);
            assert!(posted.valid_for(esc.pin, esc.key, &gate, now));
            assert!(!posted.valid_for(PinId(2), esc.key, &gate, now));
            assert!(!posted.valid_for(esc.pin, R, &gate, now));
        }
        let menu = gate.open();
        assert!(!posted.valid(&gate, at));
        drop(menu);
        assert!(!posted.valid(&gate, at));
        let posted = gate.stamp(at).posted(esc);
        gate.invalidate();
        assert!(!posted.valid(&gate, at));
    }

    #[test]
    fn desk_change_revokes_pending_popup_and_old_keys_even_after_repin() {
        let gate = MenuKeyGate::default();
        let now = Instant::now();
        let old = gate.stamp(now);
        let pending = gate.open();
        gate.invalidate();
        assert!(!pending.activate());
        assert!(!gate.is_open());
        assert!(!old.valid(&gate, now));
        let fresh = gate.stamp(now);
        drop(pending);
        assert!(fresh.valid(&gate, now));
        assert!(!fresh.valid(&gate, now + Duration::from_millis(200)));
    }

    const PIN_KEYS: [Key; 6] = [
        Key::Escape,
        R,
        H,
        Key::Delete,
        Key::BracketLeft,
        Key::Digit(5),
    ];

    /// 光标一直停在钉图上；`game` 是前台此刻是不是游戏。
    fn hovered(game: &GameInFront) -> impl Fn(&mut KeyGate, Key) -> Verdict {
        let table = HitTable {
            keys: PinKeys::new(PIN_KEYS).yielding_to(game.clone()),
            ..table()
        };
        move |gate, key| gate.down(&table, Some(key), (60, 10), Mods::default())
    }

    fn acts(verdict: Verdict) -> bool {
        matches!(verdict, Verdict::Swallow(Some(_)))
    }

    #[test]
    fn a_game_in_front_gets_the_whole_press_even_with_the_cursor_on_a_pin() {
        let game = GameInFront::default();
        let down = hovered(&game);
        let mut g = KeyGate::default();
        for key in PIN_KEYS {
            game.set(true);
            assert_eq!(down(&mut g, key), Verdict::Pass, "{key:?}");
            assert_eq!(down(&mut g, key), Verdict::Pass, "{key:?} 按住");
            assert_eq!(g.up(Some(key)), Verdict::Pass, "{key:?} 松开");
            // 离开游戏后钉图操作立即恢复。
            game.set(false);
            assert!(acts(down(&mut g, key)), "{key:?} 离开游戏后");
            assert_eq!(g.up(Some(key)), Verdict::Swallow(None));
        }
    }

    #[test]
    fn a_key_held_when_leaving_the_game_stays_with_the_foreground_until_released() {
        let game = GameInFront::default();
        let down = hovered(&game);
        let mut g = KeyGate::default();
        for key in PIN_KEYS {
            game.set(true);
            assert_eq!(down(&mut g, key), Verdict::Pass, "{key:?}");
            game.set(false);
            assert_eq!(down(&mut g, key), Verdict::Pass, "{key:?} 仍按着");
            assert_eq!(g.up(Some(key)), Verdict::Pass);
            assert!(acts(down(&mut g, key)), "{key:?} 重新按下");
            g.up(Some(key));
        }
    }

    #[test]
    fn a_key_held_for_a_pin_does_nothing_more_once_a_game_comes_to_the_front() {
        let game = GameInFront::default();
        let down = hovered(&game);
        let mut g = KeyGate::default();
        for key in PIN_KEYS {
            game.set(false);
            assert!(acts(down(&mut g, key)), "{key:?}");
            game.set(true);
            // 游戏没收到按下，也就不该收到这次的重复和松开。
            assert_eq!(down(&mut g, key), Verdict::Swallow(None), "{key:?} 仍按着");
            assert_eq!(g.up(Some(key)), Verdict::Swallow(None));
            assert_eq!(down(&mut g, key), Verdict::Pass, "{key:?} 重新按下");
            assert_eq!(g.up(Some(key)), Verdict::Pass);
        }
    }

    #[test]
    fn late_delivery_is_detected_across_wraparound() {
        assert_eq!(late_ms(1000, 1100), None);
        assert_eq!(late_ms(1000, 1000 + LATE_MS), Some(LATE_MS));
        assert_eq!(late_ms(u32::MAX - 100, 400), Some(501));
        // 时间戳比现在新（注入的输入、时钟抖动）：不算晚。
        assert_eq!(late_ms(1005, 1000), None);
    }

    #[test]
    fn ordinary_r_typing_is_quiet_even_when_pins_are_visible() {
        let empty = HitTable::default();
        let at = |table: &HitTable, key, point| {
            KeyContext::new(
                table.hit(key, Some(point)),
                &table.keys,
                Mods::default(),
                false,
                false,
            )
        };
        assert!(!at(&empty, Key::Escape, (10, 10)).worth_reporting(Key::Escape, false));
        let table = table();
        assert!(at(&table, R, (10, 10)).worth_reporting(R, true));
        assert!(!at(&table, R, (500, 500)).worth_reporting(R, true));
        assert!(at(&table, Key::Escape, (500, 500)).worth_reporting(Key::Escape, true));
    }

    #[test]
    fn failed_delivery_passes_the_rest_of_the_press_and_the_next_press_can_be_captured() {
        let mut gate = KeyGate::default();
        let table = table();
        let send = |gate: &mut KeyGate, result| {
            gate.dispatch_down(table.hit(R, Some((10, 10))), R, Mods::default(), |_| result)
        };
        assert_eq!(send(&mut gate, Err(42)), Err((false, 42)));
        assert_eq!(send(&mut gate, Ok(())), Ok(Verdict::Pass));
        assert_eq!(gate.up(Some(R)), Verdict::Pass);
        assert!(gate.idle());
        assert!(matches!(
            send(&mut gate, Ok(())),
            Ok(Verdict::Swallow(Some(Captured { repeat: false, .. })))
        ));
        assert_eq!(send(&mut gate, Err(42)), Err((true, 42)));
        assert_eq!(gate.up(Some(R)), Verdict::Swallow(None));
    }

    #[test]
    fn uncertain_down_preserves_ownership_and_a_missing_up_expires() {
        let mut g = KeyGate::default();
        let t = table();
        assert!(!g.unavailable(H));
        assert_eq!(g.down(&t, Some(H), (10, 10), shift()), Verdict::Pass);
        assert_eq!(g.up(Some(H)), Verdict::Pass);
        g.down(&t, Some(R), (10, 10), Mods::default());
        assert!(g.unavailable(R));
        let last = g.last_capture().unwrap();
        assert!(!g.expire(R, last));
        assert!(matches!(
            g.down(&t, Some(R), (10, 10), shift()),
            Verdict::Swallow(Some(Captured {
                repeat: true,
                shift: true,
                ..
            }))
        ));
        assert!(g.expire(R, g.last_capture().unwrap() + PRESS_TIMEOUT));
        assert_eq!(g.last_capture(), None);
        assert_eq!(g.up(Some(R)), Verdict::Pass);
    }

    #[test]
    fn failed_escape_post_leaves_repeats_and_release_with_the_foreground() {
        let mut gate = KeyGate::default();
        let table = table();
        let esc = Key::Escape;
        let hit = table.hit(esc, Some((10, 10)));
        assert_eq!(
            gate.dispatch_down(hit, esc, Mods::default(), |_| Err(42)),
            Err((false, 42))
        );
        assert_eq!(
            gate.down(&table, Some(esc), (60, 10), Mods::default()),
            Verdict::Pass
        );
        assert_eq!(gate.up(Some(esc)), Verdict::Pass);
        assert!(gate.idle());
        assert!(matches!(
            gate.down(&table, Some(esc), (60, 10), Mods::default()),
            Verdict::Swallow(Some(Captured { pin: PinId(1), .. }))
        ));
    }

    #[test]
    fn delayed_escape_cannot_close_another_pin_even_after_a_refresh() {
        let t = table();
        let esc = Some(Key::Escape);
        for refresh in [false, true] {
            let mut g = KeyGate::default();
            let Verdict::Swallow(Some(first)) = g.down(&t, esc, (10, 10), Mods::default()) else {
                panic!("expected initial capture");
            };
            let gate = MenuKeyGate::default();
            let posted = gate.stamp(Instant::now()).posted(first);
            let later = g.last_capture().unwrap() + PRESS_TIMEOUT + Duration::from_secs(1);
            if refresh {
                g.forget_released(later, |_| false);
                assert!(g.idle());
            }
            g.expire(Key::Escape, later);
            let other = g.down(&t, esc, (60, 10), Mods::default());
            assert_eq!(other, Verdict::Pass);
            assert!(posted.valid_for(PinId(2), Key::Escape, &gate, later));
            assert!(!posted.valid_for(PinId(1), Key::Escape, &gate, later));
            assert_eq!(g.last_capture(), None);
            assert_eq!(g.up(esc), Verdict::Pass);
            assert!(matches!(
                g.down(&t, esc, (60, 10), Mods::default()),
                Verdict::Swallow(Some(Captured { pin: PinId(1), .. }))
            ));
        }
    }

    #[test]
    fn refresh_after_silence_does_not_leak_an_unpaired_release() {
        let mut g = KeyGate::default();
        g.down(&table(), Some(R), (10, 10), Mods::default());
        g.forget_released(Instant::now() + PRESS_TIMEOUT, |_| false);
        assert!(g.idle());
        assert_eq!(g.last_capture(), None);
        assert_eq!(g.up(Some(R)), Verdict::Swallow(None));
        assert_eq!(g.up(Some(R)), Verdict::Pass);
    }

    #[test]
    fn replacing_a_pin_at_the_same_point_requires_a_fresh_press() {
        let mut g = KeyGate::default();
        let mut t = table();
        let at = (60, 10);
        g.down(&t, Some(R), at, Mods::default());
        g.down(&t, Some(H), at, Mods::default());
        t.pins[0].0 = PinId(3);
        assert_eq!(g.down(&t, Some(R), at, shift()), Verdict::Swallow(None));
        assert_eq!(g.up(Some(R)), Verdict::Swallow(None));
        assert!(g.last_capture().is_some());
        assert_eq!(g.up(Some(H)), Verdict::Swallow(None));
        assert_eq!(g.last_capture(), None);
        assert!(matches!(
            g.down(&t, Some(R), at, shift()),
            Verdict::Swallow(Some(Captured {
                pin: PinId(3),
                repeat: false,
                shift: true,
                ..
            }))
        ));
    }

    #[test]
    fn escape_only_acts_once_and_repeat_cannot_switch_pins() {
        let mut g = KeyGate::default();
        let t = table();
        for key in [Key::Escape, R] {
            g.down(&t, Some(key), (10, 10), Mods::default());
            assert_eq!(
                g.down(&t, Some(key), (60, 10), Mods::default()),
                Verdict::Swallow(None)
            );
        }
        assert_eq!(
            g.down(&t, Some(Key::Escape), (10, 10), Mods::default()),
            Verdict::Swallow(None)
        );
    }

    #[test]
    fn dropping_an_old_or_failed_menu_request_only_releases_its_own_generation() {
        let gate = MenuKeyGate::default();
        let keys = PinKeys::new([Key::Escape]).with_menu_gate(gate.clone());
        let old = gate.open();
        assert!(old.activate());
        let failed_replacement = gate.open();
        drop(failed_replacement);
        assert!(!keys.contains(Key::Escape));
        let latest = gate.open();
        assert!(!old.is_current());
        assert!(!old.activate());
        assert!(latest.activate());
        drop(old);
        assert!(latest.is_current());
        assert!(!keys.contains(Key::Escape));
        drop(latest);
        assert!(keys.contains(Key::Escape));
        {
            let _failed_to_dispatch = gate.open();
            assert!(keys.is_empty());
        }
        assert!(keys.contains(Key::Escape));
    }
}
