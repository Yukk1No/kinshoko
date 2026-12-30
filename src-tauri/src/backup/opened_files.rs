//! 双击 `.ksk` 打开 Kinshoko（#1143）：安装时把扩展名关联到本程序，资源管理器把文件路径放在启动参数里。
//! 第一次启动时主窗口还没挂上，已经开着时参数经单实例插件转来；两种都先排进这里的队列，
//! 再通知主窗口取走。主窗口挂上时自己也取一次，所以通知早于页面也不会丢。

use crate::app_notice::{AppNotice, publish};
use crate::sync::lock;
use kinshoko_core::package::PACKAGE_EXTENSION;
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State};

/// 等主窗口取走的文件路径，按到来的顺序。
#[derive(Default)]
pub struct OpenedFiles(Mutex<Vec<String>>);

/// 启动参数里要打开的 Kinshoko 文件：跳过程序本身与开关参数，只认 `.ksk`（不分大小写）。
/// 是不是真的 Kinshoko 文件由打开时读根清单判断。
fn kinshoko_files(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .filter(|arg| {
            Path::new(arg.as_str())
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(PACKAGE_EXTENSION))
        })
        .cloned()
        .collect()
}

/// 把参数里的 Kinshoko 文件排进队列并通知主窗口；没有时什么也不做。
pub(crate) fn receive_opened_files<R: Runtime>(
    app: &AppHandle<R>,
    args: &[String],
    cwd: Option<&Path>,
) {
    let mut files = kinshoko_files(args);
    // Resolve relative arguments before enqueueing, without changing the
    // resident process's working directory or touching the filesystem.
    if let Some(cwd) = cwd.filter(|dir| dir.is_absolute()) {
        for file in &mut files {
            if Path::new(file).is_relative() {
                *file = cwd.join(file.as_str()).to_string_lossy().into_owned();
            }
        }
    }
    if files.is_empty() {
        return;
    }
    lock(&app.state::<OpenedFiles>().0).extend(files);
    publish(app, AppNotice::OpenFilesRequested);
}

/// 取走排着的文件路径，队列随之清空。
#[tauri::command]
pub fn take_opened_files(state: State<'_, OpenedFiles>) -> Vec<String> {
    take(&state)
}

fn take(files: &OpenedFiles) -> Vec<String> {
    std::mem::take(&mut *lock(&files.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| (*arg).to_owned()).collect()
    }

    #[test]
    fn picks_ksk_paths_after_the_program() {
        let found = kinshoko_files(&args(&[
            r"C:\Program Files\Kinshoko\kinshoko.exe",
            r"D:\Backup\2026-12-10.ksk",
            r"D:\Share\Scenery.KSK",
        ]));
        assert_eq!(
            found,
            args(&[r"D:\Backup\2026-12-10.ksk", r"D:\Share\Scenery.KSK"])
        );
    }

    #[test]
    fn ignores_the_program_switches_and_other_files() {
        let found = kinshoko_files(&args(&[
            r"D:\a.ksk",
            "--autostart",
            "--fidelity-gate",
            r"D:\Images\a.png",
            r"D:\Backup",
            r"D:\a.ksk.zip",
        ]));
        assert!(found.is_empty(), "{found:?}");
    }

    #[test]
    fn taking_empties_the_queue() {
        let files = OpenedFiles(Mutex::new(args(&[r"D:\a.ksk", r"D:\b.ksk"])));
        assert_eq!(take(&files), args(&[r"D:\a.ksk", r"D:\b.ksk"]));
        assert!(take(&files).is_empty());
    }
}
