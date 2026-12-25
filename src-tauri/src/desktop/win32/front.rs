//! 前台窗口与前台切换（ADR 0027）：判断前台是不是游戏要用的窗口信息，以及等下一次前台切换。

use std::ptr;
use std::time::Duration;

use kinshoko_core::FrontWindow;
use windows_sys::Win32::Foundation::{CloseHandle, HWND, RECT};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
};
use windows_sys::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows_sys::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, EVENT_SYSTEM_FOREGROUND, GetForegroundWindow, GetWindowRect,
    GetWindowThreadProcessId, MSG, MWMO_INPUTAVAILABLE, MsgWaitForMultipleObjectsEx, PM_REMOVE,
    PeekMessageW, QS_ALLINPUT, WINEVENT_OUTOFCONTEXT,
};

/// 现在的前台窗口；没有前台窗口时为 `None`。
pub fn front_window() -> Option<FrontWindow> {
    // SAFETY：无参数，只读取系统状态。
    describe(unsafe { GetForegroundWindow() })
}

/// 窗口随时可能消失：读不到的部分按“没有”处理，不报错。
pub(super) fn describe(hwnd: HWND) -> Option<FrontWindow> {
    let mut pid = 0;
    // SAFETY：`pid` 由本函数持有；空句柄与已销毁的句柄只会让它返回 0。
    if unsafe { GetWindowThreadProcessId(hwnd, &mut pid) } == 0 {
        return None;
    }
    Some(FrontWindow {
        ours: pid == std::process::id(),
        exe: process_path(pid),
        fills_monitor: fills_monitor(hwnd),
    })
}

/// 进程的完整路径。只申请最低的查询权限，管理员身份的程序通常也读得到；不读它的内存与模块。
fn process_path(pid: u32) -> Option<String> {
    let mut path = vec![0u16; 32_768];
    let mut len = path.len() as u32;
    // SAFETY：句柄在这里打开、在这里关闭；缓冲区与它的长度一起传入，由本函数持有。
    let read = unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let read =
            QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut len);
        CloseHandle(process);
        read
    };
    (read != 0).then(|| String::from_utf16_lossy(&path[..len as usize]))
}

fn fills_monitor(hwnd: HWND) -> bool {
    let zero = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let mut window = zero;
    let mut monitor = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        rcMonitor: zero,
        rcWork: zero,
        dwFlags: 0,
    };
    // SAFETY：两个输出都由本函数持有，`cbSize` 已填好；失效的窗口句柄只会让调用失败。
    let known = unsafe {
        GetWindowRect(hwnd, &mut window) != 0
            && GetMonitorInfoW(
                MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
                &mut monitor,
            ) != 0
    };
    let screen = monitor.rcMonitor;
    known
        && window.left <= screen.left
        && window.top <= screen.top
        && window.right >= screen.right
        && window.bottom >= screen.bottom
}

/// 在本线程上等前台切换。离开作用域时停止监听；要在建立它的线程上使用，所以不能跨线程传。
pub struct FrontChanges(HWINEVENTHOOK);

impl FrontChanges {
    pub fn listen() -> std::io::Result<Self> {
        Self::listen_to(EVENT_SYSTEM_FOREGROUND)
    }

    pub(super) fn listen_to(event: u32) -> std::io::Result<Self> {
        // SAFETY：回调是本模块的函数；在本线程上派发，不需要模块句柄。
        let hook = unsafe {
            SetWinEventHook(
                event,
                event,
                ptr::null_mut(),
                Some(on_change),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        if hook.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        Ok(Self(hook))
    }

    /// 等到前台切换，最多等 `longest`。积着的多次切换一起算一次：醒来后读当时的前台就是最新的。
    pub fn wait(&self, longest: Duration) {
        // SAFETY：不等任何句柄，只等本线程的消息；`msg` 由本函数持有。
        unsafe {
            MsgWaitForMultipleObjectsEx(
                0,
                ptr::null(),
                longest.as_millis() as u32,
                QS_ALLINPUT,
                MWMO_INPUTAVAILABLE,
            );
            let mut msg: MSG = std::mem::zeroed();
            while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&msg);
            }
        }
    }
}

impl Drop for FrontChanges {
    fn drop(&mut self) {
        // SAFETY：句柄由 `listen_to` 在本线程上取得，只注销一次。
        unsafe { UnhookWinEvent(self.0) };
    }
}

/// 收到事件本身就让 [`FrontChanges::wait`] 醒来，这里不用做事。
unsafe extern "system" fn on_change(
    _: HWINEVENTHOOK,
    _: u32,
    _: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
}
