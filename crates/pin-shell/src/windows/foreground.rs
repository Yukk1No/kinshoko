//! 前台切换只取 PID。进程名、令牌与完整性级别由跑腿线程查询。

use std::cell::Cell;
use std::ffi::c_void;

use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, SetLastError, WIN32_ERROR};
use windows::Win32::Security::{
    GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TOKEN_MANDATORY_LABEL,
    TOKEN_QUERY, TokenIntegrityLevel,
};
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::WindowsAndMessaging::{
    EVENT_SYSTEM_FOREGROUND, GetForegroundWindow, GetWindowThreadProcessId, WINEVENT_OUTOFCONTEXT,
};
use windows::core::{Error, PWSTR};

thread_local! {
    static ON_CHANGE: Cell<Option<fn(u32)>> = const { Cell::new(None) };
    static LAST_PID: Cell<u32> = const { Cell::new(0) };
}

pub(super) struct Watch(HWINEVENTHOOK);

impl Watch {
    pub fn start(on_change: fn(u32)) -> windows::core::Result<Watch> {
        ON_CHANGE.with(|f| f.set(Some(on_change)));
        // SAFETY: the hook is dispatched on this thread and needs no module handle.
        let hook = unsafe {
            SetLastError(WIN32_ERROR(0));
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(on_foreground),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        let result = if hook.is_invalid() {
            Err(Error::from_thread())
        } else {
            Ok(Watch(hook))
        };
        // The foreground may already have higher integrity before the first switch.
        changed(current_pid());
        result
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        // SAFETY: the watch was installed on this thread.
        let _ = unsafe { UnhookWinEvent(self.0) };
    }
}

pub(super) fn current_pid() -> u32 {
    // SAFETY: reads the current foreground HWND. It can disappear before pid_of.
    pid_of(unsafe { GetForegroundWindow() })
}

fn pid_of(hwnd: HWND) -> u32 {
    let mut pid = 0;
    if !hwnd.is_invalid() {
        // SAFETY: pid is writable and a disappeared window leaves it zero.
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    }
    pid
}

unsafe extern "system" fn on_foreground(
    _: HWINEVENTHOOK,
    _: u32,
    hwnd: HWND,
    _: i32,
    _: i32,
    _: u32,
    _: u32,
) {
    changed(pid_of(hwnd));
}

fn changed(pid: u32) {
    if LAST_PID.with(|last| last.replace(pid)) != pid
        && pid != 0
        && let Some(report) = ON_CHANGE.with(Cell::get)
    {
        report(pid);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Integrity {
    Level(u32),
    ProcessUnavailable(i32),
    TokenUnavailable(i32),
    NoForeground,
}

#[derive(Debug)]
pub struct ForegroundProcess {
    /// Name stem only. Paths and window titles never leave this module.
    pub name: String,
    pub integrity: Integrity,
}

impl ForegroundProcess {
    /// Queries the PID sampled by the hook or the foreground watch. Call off the hook thread.
    pub fn inspect(pid: u32) -> Self {
        if pid == 0 {
            return Self {
                name: String::new(),
                integrity: Integrity::NoForeground,
            };
        }
        // SAFETY: only requests a read-only query handle.
        let process = match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
            Ok(handle) => handle,
            Err(error) => {
                return Self {
                    name: String::new(),
                    integrity: Integrity::ProcessUnavailable(error.code().0),
                };
            }
        };
        let name = image_name(process);
        let integrity = integrity(process);
        // SAFETY: process is the owned handle opened above.
        let _ = unsafe { CloseHandle(process) };
        Self { name, integrity }
    }

    pub fn own_integrity() -> Integrity {
        // SAFETY: the current process pseudo-handle needs no close.
        integrity(unsafe { GetCurrentProcess() })
    }
}

fn integrity(process: HANDLE) -> Integrity {
    let mut token = HANDLE::default();
    // SAFETY: token is writable and is closed below.
    if let Err(error) = unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } {
        return Integrity::TokenUnavailable(error.code().0);
    }
    let level = integrity_rid(token);
    // SAFETY: token is the owned handle opened above.
    let _ = unsafe { CloseHandle(token) };
    match level {
        Ok(rid) => Integrity::Level(rid),
        Err(error) => Integrity::TokenUnavailable(error.code().0),
    }
}

fn integrity_rid(token: HANDLE) -> windows::core::Result<u32> {
    // Aligned storage for TOKEN_MANDATORY_LABEL and its SID, including on 32-bit.
    let mut buf = [0usize; 32];
    let mut len = 0;
    // SAFETY: buf is writable, aligned, and large enough for the label and a maximum-size SID.
    unsafe {
        GetTokenInformation(
            token,
            TokenIntegrityLevel,
            Some(buf.as_mut_ptr().cast::<c_void>()),
            size_of_val(&buf) as u32,
            &mut len,
        )?;
        let label = &*buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>();
        let sid = label.Label.Sid;
        let count = *GetSidSubAuthorityCount(sid);
        Ok(*GetSidSubAuthority(sid, u32::from(count - 1)))
    }
}

fn image_name(process: HANDLE) -> String {
    let mut buf = [0u16; 260];
    let mut len = buf.len() as u32;
    // SAFETY: buf and its length are passed together and writable.
    let result = unsafe {
        QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
    };
    if result.is_err() {
        return String::new();
    }
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    std::path::Path::new(&path)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_current_process_has_the_same_integrity_when_opened_by_pid() {
        let own = ForegroundProcess::own_integrity();
        assert!(matches!(own, Integrity::Level(_)), "{own:?}");
        let process = ForegroundProcess::inspect(std::process::id());
        assert_eq!(process.integrity, own);
        assert!(!process.name.is_empty());
    }
}
