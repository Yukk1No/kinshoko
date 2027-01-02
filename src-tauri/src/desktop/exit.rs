use std::sync::mpsc;
use std::time::Duration;

use tauri::{AppHandle, Manager};

/// 界面线程退出前保存钉图，在线程局部变量与后台线程仍可用时释放原生窗口。
pub fn on_exit(app: &AppHandle) {
    if let Some(desktop) = app.try_state::<super::DesktopState>() {
        desktop.tray_popup.shutdown(|_owner| {
            #[cfg(windows)]
            super::win32::cancel_tray_popup(_owner);
        });
    }
    super::capture::shutdown(app);
    super::DesktopState::finish_pins(app);
}

impl super::DesktopState {
    // The updater runs off the UI thread. Keep the existing courier barrier
    // before the store flush, but leave capture usable if ShellExecute fails.
    pub(crate) fn finish_pins(app: &AppHandle) {
        #[cfg(windows)]
        super::pins::shutdown(app);
        flush_pins(app);
    }
}

fn flush_pins(app: &AppHandle) {
    if app.try_state::<super::DesktopState>().is_none() {
        return;
    }
    // Include lock contention and the disk write in the shutdown budget.
    let (done, receipt) = mpsc::channel();
    let handle = app.clone();
    if let Err(error) = std::thread::Builder::new()
        .name("pin-flush".into())
        .spawn(move || {
            super::edge::flush(&handle, true);
            let _ = done.send(());
        })
    {
        crate::run_log::warn("pin flush", error);
    } else if let Err(error) = receipt.recv_timeout(Duration::from_secs(2)) {
        crate::run_log::warn("pin flush", error);
    }
}
