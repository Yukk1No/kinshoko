#[cfg(debug_assertions)]
pub(crate) fn probe_style(hwnd: isize) -> u32 {
    // SAFETY: Only reads flags of the live guide HWND on the isolated runner.
    unsafe {
        use windows_sys::Win32::UI::WindowsAndMessaging::GW_OWNER;
        assert!(
            GetWindow(hwnd as HWND, GW_OWNER).is_null(),
            "guide has an owner"
        );
        GetWindowLongW(hwnd as HWND, GWL_EXSTYLE) as u32
    }
}

#[cfg(debug_assertions)]
pub(crate) fn probe_drag(handle: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        PostMessageW, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MOUSEMOVE,
    };
    let hwnd = handle as HWND;
    // SAFETY: the test sends only value-based button messages to our own visible reference slot.
    unsafe {
        let mut pid = 0;
        assert!(GetWindowThreadProcessId(hwnd, &mut pid) != 0 && pid == std::process::id());
        assert_ne!(IsWindowVisible(hwnd), 0);
        for (msg, down, x) in [
            (WM_LBUTTONDOWN, 1, 64),
            (WM_MOUSEMOVE, 1, 137),
            (WM_LBUTTONUP, 0, 137),
        ] {
            assert_ne!(PostMessageW(hwnd, msg, down, (60 << 16) | x), 0);
        }
    }
}
