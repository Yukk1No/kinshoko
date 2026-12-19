//! 诊断（#70）：“强制 sRGB”的 WebView2 启动参数与诊断信息。
//!
//! 规则与脱敏在 `kinshoko_core::diagnostics`；这里只向 Windows 查询系统信息、接保存对话框。
//! 诊断信息连同最近几天的运行日志（`crate::run_log`）一起存成 zip（#219）。

use crate::blocking;
use crate::command_error::CommandError;
use crate::ui_text::{self, Text};
use kinshoko_core::error_projection::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use kinshoko_core::AppSettings;
use kinshoko_core::diagnostics::{
    AppFacts, DisplayColourMode, DisplayFacts, RunLog, RuntimeCapabilities, RuntimeStatus,
    SystemFacts, report_with_runtime, scrub, webview_browser_args,
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt as _;

use crate::shell::ShellState;

static BROWSER_ARGS: OnceLock<String> = OnceLock::new();

/// 按启动时的设置定下 WebView2 启动参数、打开运行日志。在建任何窗口之前调用一次。
pub fn start(app: &AppHandle, settings: &AppSettings) -> tauri::Result<()> {
    let _ = BROWSER_ARGS.set(webview_browser_args(settings.force_srgb_in_effect()));
    crate::run_log::start(app, settings);
    Ok(())
}

/// 本进程所有窗口共用的 WebView2 启动参数（同一 WebView2 环境要求参数一致）。
pub fn browser_args() -> &'static str {
    BROWSER_ARGS.get_or_init(|| webview_browser_args(false))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// 不上界面：只写进诊断报告
fn system_facts() -> SystemFacts {
    let monitors = xcap::Monitor::all().unwrap_or_default();
    #[cfg(windows)]
    {
        use crate::desktop::win32;
        let colours = win32::display_colours();
        let displays = monitors
            .iter()
            .map(|m| {
                let gdi = m.name().unwrap_or_default();
                let colour = colours.iter().find(|c| c.gdi_name == gdi);
                DisplayFacts {
                    name: colour
                        .map(|c| c.friendly_name.clone())
                        .filter(|n| !n.is_empty())
                        .unwrap_or_else(|| "（未知型号）".to_owned()),
                    primary: m.is_primary().unwrap_or(false),
                    width: m.width().unwrap_or(0),
                    height: m.height().unwrap_or(0),
                    scale: m.scale_factor().unwrap_or(1.0) as f64,
                    colour_mode: colour.map_or(DisplayColourMode::Unknown, |c| c.mode),
                    bits_per_channel: colour.and_then(|c| c.bits_per_channel),
                    icc: win32::display_profile(&gdi),
                }
            })
            .collect();
        SystemFacts {
            windows: win32::windows_version(),
            cpu: win32::cpu_name(),
            memory_bytes: win32::total_memory(),
            gpus: win32::gpu_names(),
            webview2: tauri::webview_version().ok(),
            displays,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = monitors;
        SystemFacts {
            windows: std::env::consts::OS.to_owned(),
            cpu: String::new(),
            memory_bytes: 0,
            gpus: Vec::new(),
            webview2: tauri::webview_version().ok(),
            displays: Vec::new(),
        }
    }
}

fn app_facts(app: &AppHandle, state: &State<'_, ShellState>) -> Result<AppFacts, CommandError> {
    let migration_problem = crate::data_dirs::migration_problem(app);
    let shell = state.0.lock().map_err(CommandError::system)?;
    Ok(AppFacts {
        data_migration_problem: migration_problem,
        version: env!("CARGO_PKG_VERSION").to_owned(),
        force_srgb: shell.settings.force_srgb(),
        force_srgb_in_effect: shell.settings.force_srgb_in_effect(),
        run_log: shell.settings.run_log(),
    })
}

/// 诊断日志全文（纯文本），设置界面显示并可复制。
#[tauri::command]
pub async fn diagnostics_report(
    app: AppHandle,
    state: State<'_, ShellState>,
    runtime: Option<RuntimeCapabilities>,
) -> Result<String, CommandError> {
    let app = app_facts(&app, &state)?;
    blocking::command(move || {
        Ok(report_with_runtime(
            &app,
            &system_facts(),
            now(),
            runtime.as_ref(),
        ))
    })
    .await
}

#[tauri::command]
pub async fn pin_diagnostics(
    state: State<'_, ShellState>,
    action: String,
) -> Result<i32, CommandError> {
    let shell = state.0.lock().map_err(CommandError::system)?;
    Ok(pin_shell::trace::control(&action, shell.settings.run_log()))
}

/// 把诊断信息连同最近几天的运行日志存成 zip；画师取消时返回 false。
#[tauri::command]
pub async fn export_diagnostics(
    app: AppHandle,
    state: State<'_, ShellState>,
    runtime: Option<RuntimeCapabilities>,
    pin_session: Option<u32>,
) -> Result<bool, CommandError> {
    let facts = app_facts(&app, &state)?;
    blocking::command(move || {
        let mut text = report_with_runtime(&facts, &system_facts(), now(), runtime.as_ref());
        let name = format!(
            "{}-{}.zip",
            ui_text::text(Text::DiagnosticsFileName),
            jiff::ZonedDateTime::now().strftime("%Y%m%d-%H%M")
        );
        let Some(path) = save_dialog(&app, &name, ui_text::text(Text::FilterZip), "zip") else {
            return Ok(false);
        };
        if let Some(rows) = pin_shell::trace::attachment(pin_session) {
            text.push_str(&rows);
        }
        save_report(crate::run_log::log(), &path, &text).map(|()| true)
    })
    .await
}

/// 诊断信息连同运行日志存进 `path`；运行日志没有打开也算保存失败。
fn save_report(log: Option<&RunLog>, path: &Path, report: &str) -> Result<(), CommandError> {
    let saved = match log {
        Some(log) => log.export(path, report).map_err(CommandError::system),
        None => Err(CommandError::new(
            ErrorKind::RunLogNotOpen,
            "运行日志没有打开",
        )),
    };
    saved.map_err(|e| {
        CommandError::caused_by(
            e,
            |cause| ErrorKind::DiagnosticsSaveFailed { cause },
            |e| format!("保存诊断信息失败：{e}"),
        )
    })
}

/// 只解释当前窗口实测状态。版本查询失败不能替代能力检查，也不能用版本豁免质量失败。
#[tauri::command]
pub fn runtime_status(runtime: RuntimeCapabilities) -> RuntimeStatus {
    RuntimeStatus {
        webview2: tauri::webview_version().ok().map(|version| scrub(&version)),
        assessment: runtime.assess(),
    }
}

/// 固定的官方入口。只由用户点击打开，不接收任意 URL，不下载安装、不重启或退出程序。
#[tauri::command]
pub fn open_runtime_update() -> Result<(), CommandError> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer.exe")
            .arg("https://developer.microsoft.com/en-us/microsoft-edge/webview2/")
            .spawn()
            .map(|_| ())
            .map_err(|_| {
                CommandError::new(
                    ErrorKind::WebView2PageFailed,
                    "无法打开微软 WebView2 下载页。请在浏览器访问 https://developer.microsoft.com/en-us/microsoft-edge/webview2/",
                )
            })
    }
    #[cfg(not(windows))]
    Err(CommandError::new(
        ErrorKind::VisitWebView2Page,
        "请在浏览器访问 https://developer.microsoft.com/en-us/microsoft-edge/webview2/",
    ))
}

fn save_dialog(app: &AppHandle, name: &str, filter: &str, ext: &str) -> Option<PathBuf> {
    app.dialog()
        .file()
        .set_file_name(name)
        .add_filter(filter, &[ext])
        .blocking_save_file()
        .and_then(|p| p.into_path().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 在本机实际查询一遍：每台显示器都查到了，报告里没有用户目录与配置文件位置。
    #[test]
    fn the_report_of_this_machine_lists_its_displays_without_paths() {
        let app = AppFacts {
            version: "0.0.0".into(),
            force_srgb: false,
            force_srgb_in_effect: false,
            run_log: false,
            data_migration_problem: None,
        };
        let facts = system_facts();
        let text = report_with_runtime(&app, &facts, now(), None);
        println!("{text}");
        assert_eq!(
            facts.displays.len(),
            xcap::Monitor::all().unwrap_or_default().len()
        );
        assert!(!text.contains(r"\Users\"), "{text}");
        assert!(!text.contains(r"spool\drivers"), "{text}");
    }

    // 保存诊断信息的失败（#866）：错误代码 JSON 与日志原文固定不变。
    fn shape(error: CommandError) -> (serde_json::Value, String) {
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    struct Noon;

    impl kinshoko_core::diagnostics::Clock for Noon {
        fn now(&self) -> kinshoko_core::diagnostics::Moment {
            kinshoko_core::diagnostics::Moment {
                unix_ms: 1_796_126_400_000,
                utc_offset_secs: 0,
            }
        }
    }

    #[test]
    fn saving_without_a_run_log_reports_it_as_the_cause() {
        let dir = tempfile::tempdir().unwrap();
        let error = save_report(None, &dir.path().join("report.zip"), "report").unwrap_err();
        assert_eq!(
            shape(error),
            (
                serde_json::json!({
                    "code": "diagnosticsSaveFailed",
                    "cause": { "code": "runLogNotOpen" }
                }),
                "保存诊断信息失败：运行日志没有打开".to_owned()
            )
        );
    }

    #[test]
    fn a_failed_write_is_a_system_cause() {
        let dir = tempfile::tempdir().unwrap();
        let log = RunLog::open(&dir.path().join("logs"), false, std::sync::Arc::new(Noon));
        let path = dir.path().join("missing").join("report.zip");
        let detail = std::fs::File::create(&path).unwrap_err().to_string();

        let error = save_report(Some(&log), &path, "report").unwrap_err();

        assert_eq!(
            shape(error),
            (
                serde_json::json!({
                    "code": "diagnosticsSaveFailed",
                    "cause": { "code": "system", "detail": detail }
                }),
                format!("保存诊断信息失败：{detail}")
            )
        );
    }

    #[test]
    fn a_poisoned_settings_lock_is_a_system_error() {
        let lock = std::sync::Mutex::new(());
        let _ = std::panic::catch_unwind(|| {
            let _guard = lock.lock().unwrap();
            panic!("poison the lock");
        });
        let detail = lock.lock().unwrap_err().to_string();

        let error = lock.lock().map_err(CommandError::system).unwrap_err();

        assert_eq!(
            shape(error),
            (
                serde_json::json!({ "code": "system", "detail": detail }),
                detail
            )
        );
    }
}
