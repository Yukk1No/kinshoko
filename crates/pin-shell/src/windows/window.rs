//! 钉图的槽窗口与宿主窗口。
//!
//! 槽窗口：`WS_POPUP`，`WS_EX_NOREDIRECTIONBITMAP`（只有 DComp 内容）、`WS_EX_TOOLWINDOW`（不进
//! 任务栏和 Alt+Tab，Chromium 的遮挡判定也跳过它，#275）、`WS_EX_TOPMOST`、`WS_EX_NOACTIVATE`。
//! 不经 tao 建：tao 的窗口带自己的样式与重定向位图。在界面线程上 `CreateWindowExW`，由同一线程的
//! 消息循环（Tauri 里是 tao 的）分发。
//!
//! 宿主窗口：看不见的顶层窗口（不是 message-only，否则收不到 `WM_DISPLAYCHANGE` 这类广播），收
//! 时钟线程、钩子线程投来的消息。

use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use windows::Win32::Foundation::{ERROR_CLASS_ALREADY_EXISTS, GetLastError, HWND, POINT};
use windows::Win32::Graphics::DirectComposition::{
    IDCompositionDesktopDevice, IDCompositionTarget, IDCompositionVisual3,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, GWLP_USERDATA, GetClassNameW, GetCursorPos, GetWindowLongPtrW,
    GetWindowThreadProcessId, HCURSOR, IDC_ARROW, IDC_SIZEALL, IDC_SIZENWSE, LoadCursorW,
    RegisterClassExW, SetWindowLongPtrW, WNDCLASSEXW, WNDPROC, WS_EX_NOACTIVATE,
    WS_EX_NOREDIRECTIONBITMAP, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP, WindowFromPoint,
};
use windows::core::{Interface, PCWSTR, w};

use crate::types::{PinCursor, PinId};
use crate::{PointerButton, PointerKind};

pub(super) const SLOT_CLASS: PCWSTR = w!("KinshokoPinSlot");
pub(super) const HOST_CLASS: PCWSTR = w!("KinshokoPinHost");

#[derive(Clone, Copy)]
pub(super) struct Contact {
    slot: usize,
    id: u32,
    pub kind: PointerKind,
    pub button: PointerButton,
}

/// One gesture per pin. Implicit capture stays with the slot that got the down.
pub(super) struct Ink {
    slot: usize,
    active: Rc<Cell<Option<Contact>>>,
}

impl Ink {
    pub fn pair() -> [Self; 2] {
        let active = Rc::new(Cell::new(None));
        std::array::from_fn(|slot| Self {
            slot,
            active: active.clone(),
        })
    }

    pub fn active(&self) -> bool {
        self.active.get().is_some()
    }

    pub fn pressed(&self) -> bool {
        self.active.get().is_some_and(|c| c.slot == self.slot)
    }

    pub fn tracks(&self, id: u32) -> bool {
        self.active
            .get()
            .is_some_and(|c| c.slot == self.slot && c.id == id)
    }

    pub fn begin(&self, id: u32, kind: PointerKind, button: PointerButton) -> bool {
        if self.active() {
            return false;
        }
        self.active.set(Some(Contact {
            slot: self.slot,
            id,
            kind,
            button,
        }));
        true
    }

    pub fn finish(&self, id: u32) -> Option<Contact> {
        if !self.tracks(id) {
            return None;
        }
        self.active.take()
    }
}

/// 每个槽窗口自己的数据，指针放在 `GWLP_USERDATA`，窗口销毁时释放。销毁回执外只用 `Cell`：窗口过程可能在
/// 平台层的方法里被同步调用（`SetWindowPos`、`SetCapture` 发出的消息），不能借用平台层的状态。
pub(super) struct SlotData {
    pub destroyed: Arc<AtomicBool>,
    pub pin: PinId,
    pub cursor: Cell<HCURSOR>,
    /// 鼠标按在这个槽上：换下后要等松开才收起。
    pub mouse_pressed: Cell<bool>,
    /// 按下时是哪个键，松开时照报。
    pub button: Cell<PointerButton>,
    /// 已请求 `WM_MOUSELEAVE`。
    pub tracking: Cell<bool>,
    pub ink: Ink,
}

impl SlotData {
    /// 换窗时把鼠标捕获交给另一个槽（同一张钉图）。
    pub fn hand_over(&self, to: &SlotData) {
        to.mouse_pressed.set(self.mouse_pressed.replace(false));
        to.button.set(self.button.get());
    }
}

/// 光标下是本线程哪张钉图的槽。
pub(super) fn pin_under_cursor() -> Option<PinId> {
    let mut p = POINT::default();
    // SAFETY：出参由本函数持有；WindowFromPoint 只查询，槽数据只在这里读一次。
    unsafe {
        GetCursorPos(&mut p).ok()?;
        any_slot_data(WindowFromPoint(p)).map(|d| d.pin)
    }
}

/// 一个槽：窗口与它的 DComp 目标、根 visual。
pub(super) struct Slot {
    pub ticket: Ticket,
    pub hwnd: HWND,
    pub target: IDCompositionTarget,
    pub visual: IDCompositionVisual3,
    /// 窗口当前是显示着的（不透明度为 0 时也算）。
    pub shown: bool,
}

#[derive(Clone)]
pub(super) struct Ticket {
    pub hwnd: HWND,
    pub destroyed: Arc<AtomicBool>,
}

impl Ticket {
    // This allocation belongs to exactly one host, creation and slot. The window and
    // owner both keep it alive, so even a recycled HWND and PinId cannot match it.
    pub fn owns_window(&self) -> bool {
        // SAFETY: same-thread class check, no calls into the window while borrowed.
        !self.destroyed.load(Ordering::Acquire)
            && unsafe { any_slot_data(self.hwnd) }
                .is_some_and(|data| Arc::ptr_eq(&data.destroyed, &self.destroyed))
    }
}

impl Slot {
    pub fn surface_target(&self) -> wgpu::SurfaceTargetUnsafe {
        wgpu::SurfaceTargetUnsafe::CompositionVisual(self.visual.as_raw())
    }
}

/// 注册两个窗口类；已注册过不算错。
pub(super) fn register(slot_proc: WNDPROC, host_proc: WNDPROC) -> windows::core::Result<()> {
    // SAFETY：类名是静态串，窗口过程是本模块的 `extern "system"` 函数。
    unsafe {
        let instance = GetModuleHandleW(None)?;
        for (name, proc) in [(SLOT_CLASS, slot_proc), (HOST_CLASS, host_proc)] {
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: proc,
                hInstance: instance.into(),
                hCursor: LoadCursorW(None, IDC_ARROW)?,
                lpszClassName: name,
                ..Default::default()
            };
            if RegisterClassExW(&class) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                return Err(windows::core::Error::from_thread());
            }
        }
        Ok(())
    }
}

pub(super) fn create_host() -> windows::core::Result<HWND> {
    // SAFETY：窗口类已注册；不带创建参数。
    unsafe {
        CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            HOST_CLASS,
            w!("Kinshoko pins"),
            WS_POPUP,
            0,
            0,
            0,
            0,
            None,
            None,
            Some(GetModuleHandleW(None)?.into()),
            None,
        )
    }
}

/// 建一个槽：窗口（还不显示）、DComp 目标与根 visual。`opacity` 是 visual 的初始不透明度。
pub(super) fn create_slot(
    dcomp: &IDCompositionDesktopDevice,
    pin: PinId,
    opacity: f32,
    ink: Ink,
    allocated: &mut Option<Ticket>,
) -> windows::core::Result<Slot> {
    let destroyed = Arc::new(AtomicBool::new(false));
    let data = Box::new(SlotData {
        destroyed: destroyed.clone(),
        pin,
        cursor: Cell::new(cursor(PinCursor::Arrow)),
        mouse_pressed: Cell::new(false),
        button: Cell::new(PointerButton::Primary),
        tracking: Cell::new(false),
        ink,
    });
    // SAFETY：窗口类已注册。建好之后再把 `data` 的所有权交给窗口（GWLP_USERDATA，WM_NCDESTROY
    // 收回）；在那之前窗口过程看到的是空指针，按普通窗口处理。
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_NOREDIRECTIONBITMAP | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE,
            SLOT_CLASS,
            w!("Kinshoko pin"),
            WS_POPUP,
            0,
            0,
            1,
            1,
            None,
            None,
            Some(GetModuleHandleW(None)?.into()),
            None,
        )?;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(data) as isize);
        let ticket = Ticket { hwnd, destroyed };
        *allocated = Some(ticket.clone());
        let composed = dcomp
            .CreateTargetForHwnd(hwnd, true)
            .and_then(|target| Ok((new_visual(dcomp, &target, opacity)?, target)));
        let (visual, target) = composed?;
        Ok(Slot {
            ticket,
            hwnd,
            target,
            visual,
            shown: false,
        })
    }
}

/// 新建根 visual 挂到 `target` 上（不提交）。
pub(super) fn new_visual(
    dcomp: &IDCompositionDesktopDevice,
    target: &IDCompositionTarget,
    opacity: f32,
) -> windows::core::Result<IDCompositionVisual3> {
    // SAFETY：设备与目标都有效；改动在下一次 Commit 时生效。
    unsafe {
        let visual: IDCompositionVisual3 = dcomp.CreateVisual()?.cast()?;
        visual.SetOpacity2(opacity)?;
        target.SetRoot(&visual)?;
        Ok(visual)
    }
}

/// 槽窗口的数据；刚建好、还没交出数据时为 None。
///
/// # Safety
/// `hwnd` 是本线程的槽窗口。返回的引用在窗口销毁（WM_NCDESTROY）前有效，调用方不能留到那之后。
pub(super) unsafe fn slot_data<'a>(hwnd: HWND) -> Option<&'a SlotData> {
    // SAFETY：槽窗口的 GWLP_USERDATA 是 `create_slot` 交出的 Box 指针，或 0。
    unsafe { (GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const SlotData).as_ref() }
}

/// 任意窗口（例如光标下的那个）是不是本线程的槽窗口；是就给出它的数据。别的进程（另一个
/// Kinshoko、核对工具）也有同名窗口类，先认线程，再认类名。
///
/// # Safety
/// 同 [`slot_data`]。
pub(super) unsafe fn any_slot_data<'a>(hwnd: HWND) -> Option<&'a SlotData> {
    // SAFETY：只查询窗口所属的线程；句柄无效时返回 0。
    if unsafe { GetWindowThreadProcessId(hwnd, None) != GetCurrentThreadId() } {
        return None;
    }
    let mut class = [0u16; 32];
    // SAFETY：缓冲区由本函数持有；句柄无效时返回 0。
    let n = unsafe { GetClassNameW(hwnd, &mut class) } as usize;
    // SAFETY：静态类名。
    let name = unsafe { SLOT_CLASS.as_wide() };
    // SAFETY：类名对上，就是槽窗口（类只在本模块注册）。
    (n == name.len() && class[..n] == *name)
        .then(|| unsafe { slot_data(hwnd) })
        .flatten()
}

pub(super) fn cursor(c: PinCursor) -> HCURSOR {
    let id = match c {
        PinCursor::Arrow => IDC_ARROW,
        PinCursor::Move => IDC_SIZEALL,
        PinCursor::ResizeNwse => IDC_SIZENWSE,
    };
    // SAFETY：系统光标，不用释放。
    unsafe { LoadCursorW(None, id) }.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::Ink;
    use crate::PointerButton::{Primary, Secondary};
    use crate::PointerKind::{Pen, Touch};

    #[test]
    fn second_finger_on_new_slot_cannot_move_or_release_first() {
        let [old, new] = Ink::pair();
        assert!(old.begin(1, Touch, Primary));
        assert!(!new.begin(2, Touch, Primary));
        assert!(!new.tracks(2));
        assert!(new.finish(2).is_none());
        assert!(old.pressed());
        assert!(!new.pressed());
        assert!(old.tracks(1));
        assert_eq!(old.finish(1).unwrap().button, Primary);
        assert!(!new.tracks(2));
        assert!(new.finish(2).is_none());
    }

    #[test]
    fn palm_cannot_replace_pen_or_its_barrel_button() {
        let [old, new] = Ink::pair();
        assert!(old.begin(7, Pen, Secondary));
        for slot in [&old, &new] {
            assert!(!slot.begin(8, Touch, Primary));
            assert!(slot.finish(8).is_none());
        }
        assert_eq!(old.finish(7).unwrap().button, Secondary);
    }

    #[test]
    fn capture_loss_releases_only_the_owner_once_and_allows_id_reuse() {
        let [old, new] = Ink::pair();
        assert!(old.begin(3, Pen, Primary));
        assert!(new.finish(3).is_none());
        assert!(old.finish(4).is_none());
        assert_eq!(old.finish(3).unwrap().kind, Pen);
        assert!(!old.pressed());
        assert!(old.finish(3).is_none());
        assert!(new.begin(3, Touch, Primary));
        assert!(old.finish(3).is_none());
        assert_eq!(new.finish(3).unwrap().kind, Touch);
    }
}
