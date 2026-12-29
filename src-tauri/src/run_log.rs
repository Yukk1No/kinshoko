//! 运行日志（#219）的应用壳一侧：按系统时区计时、把日志放在数据根目录的 `logs/`，
//! 记下 panic，并给其他模块一个不必带 `AppHandle` 的入口。能写什么见
//! `kinshoko_core::diagnostics::LogEvent`；日志不上传，由画师在设置里导出。

use kinshoko_core::error_projection::ErrorKind;
use std::fmt::Display;
use std::sync::{Arc, Once, OnceLock};
use std::time::Instant;

use kinshoko_core::diagnostics::{Clock, Detail, Level, LogEvent, Moment, RunLog, WindowKind};
use kinshoko_core::reference_groups::GroupError;
use kinshoko_core::{AppSettings, SettingsError};
use tauri::{AppHandle, State};

use crate::command_error::CommandError;
use crate::shell::ShellState;

static LOG: OnceLock<RunLog> = OnceLock::new();

struct LocalClock;

impl Clock for LocalClock {
    fn now(&self) -> Moment {
        let now = jiff::ZonedDateTime::now();
        Moment {
            unix_ms: now.timestamp().as_millisecond(),
            utc_offset_secs: now.offset().seconds(),
        }
    }
}

fn open<R: tauri::Runtime>(app: &AppHandle<R>, enabled: bool) -> &'static RunLog {
    LOG.get_or_init(|| {
        let dir = crate::data_dirs::app_data(app).logs();
        RunLog::open(dir, enabled, Arc::new(LocalClock))
    })
}

/// 打开桌面失败后进程会直接退出，只写这一条，不安装正常启动的钩子。
// 不上界面：运行日志中的固定事件
pub(crate) fn desk_open_failed<R: tauri::Runtime>(app: &AppHandle<R>, error: &GroupError) {
    if !crate::library::boot_run_log_enabled(app) {
        return;
    }
    open(app, true).record(LogEvent::Problem {
        level: Level::Error,
        site: "无法打开桌面上的参考组",
        detail: match error {
            GroupError::Io(_) => Detail::frontend("groupIo"),
            _ => Detail::new(""),
        },
    });
}

// 不上界面：运行日志中的固定事件
pub(crate) fn update_channel_failed(error: &SettingsError) {
    record(LogEvent::Problem {
        level: Level::Warn,
        site: "记下更新通道失败",
        detail: match error {
            SettingsError::Io(_) => Detail::frontend("settingsIo"),
            _ => Detail::new(""),
        },
    });
}

/// 从应用壳拿到可信设置起记录，包含已有的回退读取。之前的事件不补记。
// 不上界面：panic 写进运行日志
pub fn start<R: tauri::Runtime>(app: &AppHandle<R>, settings: &AppSettings) {
    static START: Once = Once::new();
    START.call_once(|| {
        open(app, settings.startup_run_log() == Some(true));
        kinshoko_core::diagnostics::set_timing_sink(record);
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            record(LogEvent::Panic {
                line: info.location().map_or(0, |location| location.line()),
            });
            previous(info);
        }));
        record(LogEvent::AppStarted {
            version: env!("CARGO_PKG_VERSION"),
        });
    });
}

/// 本次运行的运行日志；还没打开时为空。
pub fn log() -> Option<&'static RunLog> {
    LOG.get()
}

/// 记一条；日志关闭时什么也不做。可以在任何线程上调用。
pub fn record(event: LogEvent) {
    if let Some(log) = LOG.get() {
        log.record(event);
    }
}

/// 记一个错误。只保留事件与级别。
pub fn error(site: &'static str, detail: impl Display) {
    problem(Level::Error, site, detail);
}

/// 记一个警告。只保留事件与级别。
pub fn warn(site: &'static str, detail: impl Display) {
    problem(Level::Warn, site, detail);
}

fn problem(level: Level, site: &'static str, detail: impl Display) {
    record(LogEvent::Problem {
        level,
        site,
        detail: Detail::new(detail),
    });
}

/// 从 `started` 起到现在的毫秒数。
pub fn ms_since(started: Instant) -> u32 {
    started.elapsed().as_millis().min(u32::MAX as u128) as u32
}

/// 记下建好了一个窗口。
pub fn window_created(window: WindowKind, started: Instant) {
    record(LogEvent::WindowCreated {
        window,
        ms: ms_since(started),
    });
}

/// 开关运行日志，立即生效。关闭后已记录的内容保留，由画师决定导出或清除。
#[tauri::command]
pub async fn set_run_log(
    state: State<'_, ShellState>,
    on: bool,
) -> Result<kinshoko_core::ShellSettingsView, CommandError> {
    let mut shell = state.0.lock().map_err(CommandError::system)?;
    shell.settings.set_run_log(on).map_err(CommandError::from)?;
    if let Some(log) = log() {
        log.set_enabled(on);
    }
    if !on {
        pin_shell::trace::control("discard", false);
    }
    Ok(shell.view())
}

/// 删掉已记录的运行日志。
#[tauri::command]
pub async fn clear_run_log() -> Result<(), CommandError> {
    pin_shell::trace::control("discard", false);
    clear_log(log())
}

fn clear_log(log: Option<&RunLog>) -> Result<(), CommandError> {
    match log {
        Some(log) => log.clear().map_err(|e| {
            CommandError::new(
                ErrorKind::ClearRunLogFailed {
                    detail: e.to_string(),
                },
                format!("清除运行日志失败：{e}"),
            )
        }),
        None => Ok(()),
    }
}

/// 界面里没有接住的错误。文字在写入前脱敏；条数由界面限制（`src/runLog.ts`）。
#[tauri::command]
pub fn log_frontend(level: Level, message: String) {
    record(LogEvent::Frontend {
        level,
        detail: Detail::frontend(&message),
    });
}

/// 首屏的几个时刻（#313），界面记下；写进日志时换成写死的说明文字。
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StartupStep {
    ScriptStarted,
    LibraryOpened,
    WallFirstPage,
    FirstThumbnail,
    TwentyThumbnails,
}

// 不上界面：首屏耗时写进运行日志
impl StartupStep {
    fn label(self) -> &'static str {
        match self {
            StartupStep::ScriptStarted => "首屏：页面脚本开始执行",
            StartupStep::LibraryOpened => "首屏：资料库打开（“正在打开图库”结束）",
            StartupStep::WallFirstPage => "首屏：图片墙拿到第一页",
            StartupStep::FirstThumbnail => "首屏：第 1 张缩略图显示",
            StartupStep::TwentyThumbnails => "首屏：第 20 张缩略图显示",
        }
    }
}

/// 界面记下首屏的一个时刻；`ms` 从主窗口开始加载页面算起。
#[tauri::command]
pub fn log_timing(step: StartupStep, ms: u32) {
    record(LogEvent::Took {
        step: step.label(),
        ms,
        count: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    // 运行日志命令的失败（#866）：错误代码 JSON 与日志原文固定不变。
    fn shape(error: CommandError) -> (serde_json::Value, String) {
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    struct Noon;

    impl Clock for Noon {
        fn now(&self) -> Moment {
            Moment {
                unix_ms: 1_796_126_400_000,
                utc_offset_secs: 0,
            }
        }
    }

    #[test]
    fn clearing_without_a_run_log_does_nothing() {
        clear_log(None).unwrap();
    }

    #[test]
    fn a_failed_clear_keeps_its_code_and_log_text() {
        let dir = tempfile::tempdir().unwrap();
        let log = RunLog::open(dir.path(), false, Arc::new(Noon));
        let stuck = dir.path().join("run-2026-12-01.jsonl");
        std::fs::create_dir(&stuck).unwrap();
        let detail = std::fs::remove_file(&stuck).unwrap_err().to_string();

        let error = clear_log(Some(&log)).unwrap_err();

        assert_eq!(
            shape(error),
            (
                serde_json::json!({ "code": "clearRunLogFailed", "detail": detail }),
                format!("清除运行日志失败：{detail}")
            )
        );
    }

    #[test]
    fn a_failed_settings_write_keeps_the_settings_code_and_text() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = AppSettings::open(dir.path()).unwrap();
        std::fs::create_dir(dir.path().join("settings.json")).unwrap();
        let detail = match settings.set_run_log(true) {
            Err(kinshoko_core::SettingsError::Io(error)) => error.to_string(),
            other => panic!("expected a settings write failure, got {other:?}"),
        };

        let error = settings
            .set_run_log(true)
            .map_err(CommandError::from)
            .unwrap_err();

        assert_eq!(
            shape(error),
            (
                serde_json::json!({ "code": "settingsIo", "detail": detail }),
                format!("读写设置文件失败：{detail}")
            )
        );
    }
}

#[cfg(test)]
mod startup_log {
    use super::*;
    use kinshoko_core::desktop::CaptureHistory;
    use kinshoko_core::reference_groups::{Desk, ReferenceGroups};
    use serde_json::{Value, json};
    use std::{fs, path::Path};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    // The log, timing sink and panic hook live for the whole process.
    fn isolated(test: &str, cases: &[&str], run: impl Fn(&Path, &str)) {
        const CHILD: &str = "KINSHOKO_STARTUP_LOG_TEST";
        if let Ok(case) = std::env::var(CHILD) {
            let dir = tempfile::tempdir().unwrap();
            return run(dir.path(), &case);
        }
        for case in cases {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    &format!("run_log::startup_log::{test}"),
                    "--nocapture",
                ])
                .env(CHILD, case)
                .output()
                .unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout);
            assert!(
                output.status.success() && stdout.contains("1 passed"),
                "{case}: {stdout}{}",
                String::from_utf8_lossy(&output.stderr)
            );
        }
    }

    fn boot(root: &Path, case: &str) -> tauri::App<MockRuntime> {
        let path = root.join("settings.json");
        let builder = mock_builder().manage(crate::data_dirs::AppData::for_test(root));
        let settings = match case {
            "off" | "retry_off" => r#"{"runLog":false,"usageLog":true}"#,
            "legacy" => r#"{"usageLog":true}"#,
            "damaged" | "retry_damaged" => r#"{"version":"bad","runLog":true}"#,
            _ => r#"{"runLog":true}"#,
        };
        let retry = matches!(case, "retry_on" | "retry_off" | "retry_damaged");
        if retry || case == "retry_failed" {
            fs::create_dir(&path).unwrap();
        } else {
            fs::write(&path, settings).unwrap();
        }
        let builder = if case == "unknown" {
            builder
        } else {
            builder.plugin(crate::library::init())
        };
        let app = builder.build(mock_context(noop_assets())).unwrap();
        if retry {
            // Only the shell's existing fallback can see this file.
            fs::remove_dir(&path).unwrap();
            fs::write(&path, settings).unwrap();
        }
        if case == "off" {
            // A later read of the same path would now give the opposite answer.
            fs::write(&path, r#"{"runLog":true}"#).unwrap();
        }
        if case == "damaged" {
            assert_eq!(
                fs::read_to_string(root.join("settings.broken.json")).unwrap(),
                settings
            );
        }
        if case == "blocked" {
            fs::write(root.join("logs"), b"occupied").unwrap();
        }
        app
    }

    fn desk(app: &AppHandle<MockRuntime>) -> Result<Desk, GroupError> {
        let root = crate::data_dirs::app_data(app).device();
        let groups = ReferenceGroups::open(&root.join("reference-groups")).unwrap();
        let mut history = CaptureHistory::open_restoring(&root.join("captures")).unwrap();
        crate::desktop::open_desk(app, groups, &mut history)
    }

    fn events(root: &Path) -> Vec<Value> {
        let dir = root.join("logs");
        if !dir.exists() {
            return vec![];
        }
        let mut events = vec![];
        for file in fs::read_dir(dir).unwrap() {
            let file = file.unwrap();
            if !file.file_name().to_string_lossy().starts_with("run-") {
                continue;
            }
            let content = fs::read_to_string(file.path()).unwrap();
            for line in content.lines() {
                let mut event: Value = serde_json::from_str(line).unwrap();
                assert!(event.as_object_mut().unwrap().remove("at").is_some());
                events.push(event);
            }
        }
        events
    }

    fn check_log(root: &Path, case: &str, enabled: bool, expected: &[Value]) {
        match case {
            "blocked" => assert_eq!(fs::read(root.join("logs")).unwrap(), b"occupied"),
            _ if enabled => {
                assert_eq!(events(root), expected);
                log()
                    .unwrap()
                    .export(&root.join("report.zip"), "synthetic")
                    .unwrap();
            }
            _ => assert!(!root.join("logs").exists()),
        }
    }

    const CASES: &[&str] = &[
        "on", "legacy", "off", "unknown", "retry_on", "damaged", "blocked",
    ];

    #[test]
    fn desk_failure() {
        isolated("desk_failure", CASES, |root, case| {
            let app = boot(root, case);
            let path = root.join("desk.json");
            let bytes = if case == "legacy" {
                &br#"{"format":"synthetic-private-data","formatVersion":99}"#[..]
            } else {
                b"{ synthetic-private-data"
            };
            fs::write(&path, bytes).unwrap();
            assert!(matches!(desk(app.handle()), Err(GroupError::Io(_))));
            assert_eq!(fs::read(path).unwrap(), bytes);
            kinshoko_core::diagnostics::took("probe", Instant::now(), None);
            assert!(std::panic::catch_unwind(|| panic!("hook probe")).is_err());
            check_log(
                root,
                case,
                matches!(case, "on" | "legacy"),
                &[json!({"event":"problem","level":"error","detail":"groupIo"})],
            );
        });
    }

    #[test]
    fn channel_failure() {
        isolated("channel_failure", CASES, |root, case| {
            let app = boot(root, case);
            let path = root.join("settings.json");
            let before = fs::read(&path).unwrap();
            fs::create_dir(root.join("settings.json.tmp")).unwrap();
            let settings = crate::shell::startup_settings(app.handle(), |settings| {
                start(app.handle(), settings);
                Ok(())
            })
            .unwrap();
            assert_eq!(fs::read(path).unwrap(), before);
            if matches!(case, "unknown" | "retry_on") {
                assert!(settings.run_log());
            }
            check_log(
                root,
                case,
                matches!(case, "on" | "legacy" | "unknown" | "retry_on"),
                &[
                    json!({"event":"appStarted","level":"info"}),
                    json!({"event":"problem","level":"warn","detail":"settingsIo"}),
                ],
            );
        });
    }

    #[test]
    fn trusted_retry() {
        use kinshoko_core::{GlobalShortcuts, HotkeyFailure, HotkeyRegistrar, ShortcutAction};

        struct NoHotkeys;
        impl HotkeyRegistrar for NoHotkeys {
            fn register(&mut self, _: ShortcutAction, _: &str) -> Result<(), HotkeyFailure> {
                Ok(())
            }
            fn unregister(&mut self, _: &str) {}
        }

        let cases = &["retry_on", "retry_off", "retry_damaged", "retry_failed"];
        isolated("trusted_retry", cases, |root, case| {
            let app = boot(root, case);
            let handle = app.handle();
            assert!(!crate::library::boot_run_log_enabled(handle));
            desk(handle).unwrap();
            record(LogEvent::PinsHidden);
            assert!(!root.join("logs").exists());

            let settings = crate::shell::startup_settings(handle, |settings| {
                start(handle, settings);
                Ok(())
            });
            if case == "retry_failed" {
                assert!(settings.is_err());
                assert!(log().is_none());
                assert!(!root.join("logs").exists());
                return;
            }
            let settings = settings.unwrap();
            let view = GlobalShortcuts::start(NoHotkeys, &settings).settings_view(&settings);
            let enabled = case == "retry_on";
            if case == "retry_damaged" {
                assert_eq!(settings.startup_run_log(), None);
                assert_eq!(
                    view.run_log,
                    kinshoko_core::diagnostics::run_log_default_for_version(
                        &kinshoko_core::app_info().version
                    )
                );
            } else {
                assert_eq!(view.run_log, enabled);
            }
            record(LogEvent::CaptureStarted);
            check_log(
                root,
                case,
                enabled,
                &[
                    json!({"event":"appStarted","level":"info"}),
                    json!({"event":"captureStarted","level":"info"}),
                ],
            );
        });
    }

    #[test]
    fn success() {
        isolated("success", &["on"], |root, case| {
            let app = boot(root, case);
            let handle = app.handle();
            desk(handle).unwrap();
            assert!(log().is_none());
            let settings = crate::shell::startup_settings(handle, |settings| {
                std::thread::scope(|scope| {
                    for _ in 0..4 {
                        scope.spawn(|| start(handle, settings));
                    }
                });
                Ok(())
            })
            .unwrap();
            assert!(!serde_json::to_value(settings.snapshot()).unwrap()["updateChannel"].is_null());
            let marker = root.join("logs/usage.jsonl");
            fs::write(&marker, b"").unwrap();
            start(handle, &settings);
            assert!(marker.exists());
            kinshoko_core::diagnostics::took("probe", Instant::now(), None);
            assert!(std::panic::catch_unwind(|| panic!("hook probe")).is_err());
            assert_eq!(
                events(root)
                    .iter()
                    .map(|v| v["event"].as_str().unwrap())
                    .collect::<Vec<_>>(),
                ["appStarted", "took", "panic"]
            );
            log().unwrap().set_enabled(false);
            start(handle, &settings);
            record(LogEvent::CaptureStarted);
            assert_eq!(events(root).len(), 3);
            clear_log(log()).unwrap();
            assert!(events(root).is_empty());
        });
    }
}
