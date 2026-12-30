//! 窗口消息参数的换算与钩子线程投给界面线程的一次性按键凭据。
//! 进程是 Per-Monitor V2，消息里的坐标已是物理像素，这里不做 DPI 换算。

use std::sync::Mutex;
use std::time::Instant;

use crate::keys::{Captured, Key};
use crate::trace::Trace;
use crate::{KeyStamp, PinInput};

/// `lParam` 里的点（低 16 位 x、高 16 位 y，各自有符号：左边、上边的显示器坐标为负）。
pub(super) fn lparam_point(lp: isize) -> (i32, i32) {
    let x = (lp & 0xffff) as u16 as i16;
    let y = ((lp >> 16) & 0xffff) as u16 as i16;
    (i32::from(x), i32::from(y))
}

/// 客户区坐标换成屏幕坐标：钉图窗口没有边框，客户区原点就是窗口左上角。
pub(super) fn client_to_screen(origin: (i32, i32), client: (i32, i32)) -> (i32, i32) {
    (
        origin.0.saturating_add(client.0),
        origin.1.saturating_add(client.1),
    )
}

/// `WM_MOUSEWHEEL` 的 `wParam`：高 16 位是有符号的滚动量（一格 120，向上为正）。
pub(super) fn wheel_notches(wp: usize) -> f64 {
    f64::from(((wp >> 16) & 0xffff) as u16 as i16) / 120.0
}

/// `WM_MOUSEWHEEL` 的 `wParam` 低 16 位里有没有按着 Ctrl（`MK_CONTROL`）。
pub(super) fn wheel_ctrl(wp: usize) -> bool {
    wp & 0x0008 != 0
}

/// 鼠标消息 `wParam` 里还按着左键或右键（`MK_LBUTTON`、`MK_RBUTTON`）。
pub(super) fn buttons_held(wp: usize) -> bool {
    wp & 0x0003 != 0
}

const VK_ESCAPE: u32 = 0x1b;
const VK_DELETE: u32 = 0x2e;
const VK_OEM_4: u32 = 0xdb;
const VK_OEM_6: u32 = 0xdd;

/// 虚拟键码 → 钉图认的键。
pub(super) fn key_from_vk(vk: u32) -> Option<Key> {
    match vk {
        0x41..=0x5a => char::from_u32(vk).map(Key::Letter),
        0x30..=0x39 => Some(Key::Digit((vk - 0x30) as u8)),
        VK_ESCAPE => Some(Key::Escape),
        VK_DELETE => Some(Key::Delete),
        VK_OEM_4 => Some(Key::BracketLeft),
        VK_OEM_6 => Some(Key::BracketRight),
        _ => None,
    }
}

pub(super) fn vk_from_key(key: Key) -> u32 {
    match key {
        Key::Letter(c) => u32::from(c.to_ascii_uppercase()),
        Key::Digit(d) => 0x30 + u32::from(d),
        Key::Escape => VK_ESCAPE,
        Key::Delete => VK_DELETE,
        Key::BracketLeft => VK_OEM_4,
        Key::BracketRight => VK_OEM_6,
    }
}

const CAPACITY: usize = 128;

#[derive(Clone, Copy)]
struct Delivery {
    ticket: usize,
    captured: Captured,
    stamp: KeyStamp,
    trace: Trace,
}

struct Slots {
    next: usize,
    pending: [Option<Delivery>; CAPACITY],
}

pub(super) struct KeyPosts(Mutex<Slots>);

impl Default for KeyPosts {
    fn default() -> Self {
        Self(Mutex::new(Slots {
            next: 0,
            pending: [None; CAPACITY],
        }))
    }
}

impl KeyPosts {
    // Only the opaque ticket and host generation cross the message queue.
    // Never evict a live delivery. Contention follows the same path as a rejected post.
    pub fn send(
        &self,
        captured: Captured,
        stamp: KeyStamp,
        trace: Trace,
        post: impl FnOnce(usize) -> Result<(), i32>,
    ) -> Result<(), i32> {
        let busy = windows::Win32::Foundation::ERROR_BUSY.0 as i32;
        let mut slots = self.0.try_lock().map_err(|_| {
            trace.mark(crate::trace::Step::PostBusy);
            busy
        })?;
        let now = Instant::now();
        if !stamp.can_post(now) {
            trace.mark(crate::trace::Step::Expired);
            return Err(busy);
        }
        let ticket = slots.next.checked_add(1).ok_or(busy)?;
        slots.next = ticket;
        let slot = slots
            .pending
            .iter_mut()
            .find(|entry| entry.is_none_or(|d| d.stamp.expired(now)))
            .ok_or(busy)?;
        // The receiver takes this same lock. Publish only after PostMessage
        // succeeds, while the ticket still cannot be consumed.
        post(ticket)?;
        *slot = Some(Delivery {
            ticket,
            captured,
            stamp: stamp.posted(captured),
            trace,
        });
        Ok(())
    }

    pub fn take(&self, ticket: usize, now: Instant) -> Option<PinInput> {
        let mut slots = self.0.lock().ok()?;
        let slot = slots
            .pending
            .iter_mut()
            .find(|entry| entry.is_some_and(|d| d.ticket == ticket))?;
        let delivery = slot.take()?;
        if delivery.stamp.expired(now) {
            delivery.trace.mark(crate::trace::Step::Expired);
            return None;
        }
        let c = delivery.captured;
        delivery.trace.mark(crate::trace::Step::Received);
        Some(PinInput::Key {
            pin: c.pin,
            key: c.key,
            shift: c.shift,
            repeat: c.repeat,
            stamp: delivery.stamp,
            trace: delivery.trace,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lparam(x: i16, y: i16) -> isize {
        (x as u16 as isize) | ((y as u16 as isize) << 16)
    }

    #[test]
    fn points_left_of_and_above_the_primary_display_are_negative() {
        assert_eq!(lparam_point(lparam(100, 200)), (100, 200));
        assert_eq!(lparam_point(lparam(-2560, -10)), (-2560, -10));
        assert_eq!(lparam_point(lparam(i16::MAX, i16::MIN)), (32767, -32768));
    }

    #[test]
    fn client_points_are_offset_by_the_window_origin() {
        assert_eq!(
            client_to_screen((i32::MIN, i32::MAX), (-1, 1)),
            (i32::MIN, i32::MAX)
        );
        assert_eq!(client_to_screen((-1920, 300), (10, 20)), (-1910, 320));
    }

    #[test]
    fn wheel_delta_and_ctrl() {
        let wp = |delta: i16, keys: u16| ((delta as u16 as usize) << 16) | keys as usize;
        assert_eq!(wheel_notches(wp(120, 0)), 1.0);
        assert_eq!(wheel_notches(wp(-240, 0)), -2.0);
        assert_eq!(wheel_notches(wp(30, 0)), 0.25);
        assert!(wheel_ctrl(wp(120, 0x0008)));
        assert!(!wheel_ctrl(wp(120, 0x0004)));
    }

    #[test]
    fn buttons_still_held_after_one_is_released() {
        assert!(buttons_held(0x0002));
        assert!(!buttons_held(0x0004 | 0x0008));
    }

    #[test]
    fn virtual_keys_map_to_pin_keys() {
        assert_eq!(key_from_vk(0x48), Some(Key::Letter('H')));
        assert_eq!(key_from_vk(0x31), Some(Key::Digit(1)));
        assert_eq!(key_from_vk(0x1b), Some(Key::Escape));
        assert_eq!(key_from_vk(0xdb), Some(Key::BracketLeft));
        assert_eq!(key_from_vk(0x10), None); // Shift 本身
        assert_eq!(key_from_vk(0x70), None); // F1：截图快捷键归应用
        for key in [
            Key::Letter('Z'),
            Key::Digit(0),
            Key::Delete,
            Key::BracketRight,
        ] {
            assert_eq!(key_from_vk(vk_from_key(key)), Some(key));
        }
    }

    #[test]
    fn posted_escape_survives_a_busy_queue_once_for_the_original_pin() {
        let posts = KeyPosts::default();
        let gate = crate::MenuKeyGate::default();
        let captured = Captured {
            pin: crate::PinId(1),
            key: Key::Escape,
            shift: false,
            repeat: false,
        };
        let at = Instant::now() + std::time::Duration::from_secs(5);
        let stamp = gate.stamp(at);
        let send = || posts.send(captured, stamp, Trace::default(), |_| Ok(()));
        let busy = posts.0.lock().unwrap();
        assert!(send().is_err());
        drop(busy);
        send().unwrap();
        let later = at + std::time::Duration::from_secs(1);
        let Some(PinInput::Key { pin, stamp, .. }) = posts.take(1, later) else {
            panic!("lost posted escape");
        };
        assert_eq!(pin, captured.pin);
        assert!(posts.take(1, later).is_none());
        assert!(stamp.valid(&gate, later));
        gate.invalidate();
        assert!(!stamp.valid(&gate, later));
    }

    #[test]
    fn tickets_are_bounded_single_use_and_revoked_on_failure() {
        let posts = KeyPosts::default();
        let c = Captured {
            pin: crate::PinId(u64::MAX - 3),
            key: Key::Letter('R'),
            shift: true,
            repeat: false,
        };
        let now = Instant::now();
        let future = now + std::time::Duration::from_secs(5);
        let stamp = crate::MenuKeyGate::default().stamp(future);
        let trace = Trace::default();
        assert_eq!(posts.send(c, stamp, trace, |_| Err(7)), Err(7));
        assert!(posts.take(1, now).is_none());
        for _ in 0..CAPACITY {
            posts.send(c, stamp, trace, |_| Ok(())).unwrap();
        }
        assert!(posts.send(c, stamp, trace, |_| unreachable!()).is_err());
        assert!(matches!(
            posts.take(2, now),
            Some(PinInput::Key { pin, shift: true, repeat: false, .. }) if pin == c.pin
        ));
        assert!(posts.take(2, now).is_none());
        let later = now + std::time::Duration::from_secs(6);
        assert!(posts.take(3, later).is_none());
        assert!(posts.take(3, now).is_none());
    }
}
