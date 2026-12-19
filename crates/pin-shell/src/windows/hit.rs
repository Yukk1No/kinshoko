//! The hook never dereferences a window's thread-local SlotData.
//! A physical rectangle is only a candidate. The window at that point must
//! still belong to the same pair of slots, with the same visible geometry.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowRect, IsIconic, IsWindowVisible, WindowFromPoint,
};

use super::WinPin;
use crate::keys::HitTable;
use crate::{PinId, ScreenRect};

#[derive(Default)]
pub(super) struct Snapshot {
    pub table: HitTable,
    targets: BTreeMap<PinId, Target>,
}

impl Snapshot {
    pub fn add(&mut self, id: PinId, pin: &WinPin) {
        let Some(area) = pin.slots.key_area(pin.click_through) else {
            return;
        };
        let Some(window) = pin.slots.window() else {
            return;
        };
        let slots = pin.windows.each_ref();
        let target = Target {
            window,
            handles: slots.map(|s| if s.shown { s.hwnd.0 as isize } else { 0 }),
            visible: pin.slots.visible(),
            destroyed: slots.map(|s| s.ticket.destroyed.clone()),
        };
        self.targets.insert(id, target);
        self.table.pins.push((id, area));
    }

    pub fn confirms(&self, id: PinId, point: POINT) -> bool {
        let Some(target) = self.targets.get(&id) else {
            return false;
        };
        // SAFETY: the dedicated hook thread owns no windows. No window
        // procedures or slot pointers are accessed across threads.
        let top = unsafe { WindowFromPoint(point) };
        let visible = HWND(target.handles[target.visible] as *mut _);
        target.matches(top.0 as isize, visible_rect(visible))
    }
}

struct Target {
    window: ScreenRect,
    handles: [isize; 2],
    visible: usize,
    destroyed: [Arc<AtomicBool>; 2],
}

impl Target {
    fn matches(&self, top: isize, actual: Option<ScreenRect>) -> bool {
        // The transparent retiring slot can still be above the visible one.
        // Destruction revokes even snapshots taken before HWND reuse.
        top != 0
            && actual == Some(self.window)
            && !self.destroyed[self.visible].load(Ordering::Acquire)
            && self
                .handles
                .iter()
                .zip(&self.destroyed)
                .any(|(&hwnd, dead)| hwnd == top && !dead.load(Ordering::Acquire))
    }
}

fn visible_rect(hwnd: HWND) -> Option<ScreenRect> {
    let mut rect = RECT::default();
    // SAFETY: query only. The hook uses the same per-monitor V2 physical
    // coordinates as the UI. A stale or minimized window is not a hit.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        GetWindowRect(hwnd, &mut rect).ok()?;
    }
    Some(ScreenRect {
        x: rect.left,
        y: rect.top,
        width: rect.right.checked_sub(rect.left)?.try_into().ok()?,
        height: rect.bottom.checked_sub(rect.top)?.try_into().ok()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: i32, width: u32) -> ScreenRect {
        ScreenRect {
            x,
            y: -300,
            width,
            height: 240,
        }
    }

    #[test]
    fn both_slots_must_belong_to_the_current_visible_frame() {
        let window = rect(-1536, 640);
        let target = Target {
            window,
            handles: [11, 12],
            visible: 1,
            destroyed: [Arc::default(), Arc::default()],
        };
        assert!(target.matches(11, Some(window)));
        assert!(target.matches(12, Some(window)));
        assert!(!target.matches(0, Some(window)));
        assert!(!target.matches(11, None));
        assert!(!target.matches(12, Some(rect(-1535, 640))));
        assert!(!target.matches(12, Some(rect(-1536, 639))));
        target.destroyed[0].store(true, Ordering::Release);
        assert!(!target.matches(11, Some(window)));
        target.destroyed[1].store(true, Ordering::Release);
        assert!(!target.matches(12, Some(window)));
    }

    #[test]
    fn occlusion_changes_cannot_split_a_press() {
        use crate::Key;
        use crate::keys::{KeyGate, KeyHit, Mods, Verdict};

        let window = rect(-1536, 640);
        let target = Target {
            window,
            handles: [11, 12],
            visible: 0,
            destroyed: [Arc::default(), Arc::default()],
        };
        let hit = |top| KeyHit {
            pin: target.matches(top, Some(window)).then_some(PinId(1)),
            enabled: true,
            menu_open: false,
        };
        let mut gate = KeyGate::default();
        let keys = [
            Key::Escape,
            Key::Letter('R'),
            Key::Letter('H'),
            Key::Letter('V'),
        ];
        for key in keys {
            let down = |gate: &mut KeyGate, top| {
                gate.dispatch_down(hit(top), key, Mods::default(), |_| Ok::<_, ()>(()))
                    .unwrap()
            };
            assert_eq!(down(&mut gate, 31), Verdict::Pass);
            assert_eq!(down(&mut gate, 11), Verdict::Pass);
            assert_eq!(gate.up(Some(key)), Verdict::Pass);
            assert!(matches!(down(&mut gate, 12), Verdict::Swallow(Some(_))));
            assert_eq!(down(&mut gate, 31), Verdict::Swallow(None));
            assert_eq!(gate.up(Some(key)), Verdict::Swallow(None));
        }
    }

    #[test]
    fn only_the_window_at_the_pixel_can_confirm_a_shortcut() {
        let window = rect(-1536, 640);
        let target = Target {
            window,
            handles: [11, 12],
            visible: 0,
            destroyed: [Arc::default(), Arc::default()],
        };
        // A delivered hook event over the pin stays usable regardless of integrity.
        for (scenario, top, expected) in [
            ("editor behind pin", 11, true),
            ("administrator behind pin", 12, true),
            ("overlapping pin", 21, false),
            ("windowed game covering pin", 31, false),
            ("fullscreen game covering pin", 41, false),
            ("unknown", 0, false),
        ] {
            assert_eq!(target.matches(top, Some(window)), expected, "{scenario}");
        }
    }
}
