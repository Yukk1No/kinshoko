//! Tauri 应用壳。领域逻辑在 `kinshoko-core`，这里的命令只做转发。
//!
//! Main-window close stays resident by default (ADR 0004). Opting out routes
//! the same event through tray Quit after backup (ADR 0028).

#[macro_use]
mod command_registry;

macro_rules! command_handler {
    ($($commands:tt)*) => { tauri::generate_handler![$($commands)*] };
}

mod app_notice;
mod backup;
mod blocking;
mod command_error;
mod commands;
mod data_dirs;
mod desktop;
mod diagnostics;
mod fidelity_gate;
mod file_dialog;
#[cfg(windows)]
mod file_drop;
mod library;
mod onboarding;
mod package;
mod run_log;
mod shell;
#[cfg(windows)]
pub use shell::guide::{close_guide, open_guide};
mod subscription;
mod sync;
mod tagging;
mod ui_text;
mod updater;
mod window_events;

use app_notice::{AppNotice, AppNotices, publish};
use tauri::{Manager as _, RunEvent};

fn startup_or_exit<T>(result: Result<T, String>) -> T {
    result.unwrap_or_else(|message| {
        eprintln!("{message}");
        #[cfg(windows)]
        desktop::win32::show_error(ui_text::text(ui_text::Text::StartupFailed), &message);
        std::process::exit(1);
    })
}

fn forward_launch<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    args: &[String],
    cwd: &std::path::Path,
    open: impl FnOnce(&tauri::AppHandle<R>),
) {
    backup::receive_opened_files(app, args, Some(cwd));
    open(app);
}

// A resize can signal restoration without focus. Ordinary drag frames must
// not keep resetting the workspace monitor's polling backoff.
fn resize_activated(active: &mut bool, now_active: bool) -> bool {
    let was_active = *active;
    *active = now_active;
    now_active && !was_active
}

pub fn run() {
    shell::start_interface_language();
    let (dirs, startup_guard) = startup_or_exit(data_dirs::startup());
    let migrate = startup_guard.is_some();
    let builder = tauri::Builder::default();
    // Always removes tao's unused keyboard/mouse Raw Input registrations. Keeping them
    // breaks pin Esc/R while the main window is in the foreground (#658).
    #[cfg(windows)]
    let builder = builder.device_event_filter(tauri::DeviceEventFilter::Always);
    let app = builder
        // 第二次启动（例如开机自启后又双击图标）只把已有进程的主窗口叫出来；
        // 双击的是 `.ksk` 文件时把它交给已有进程打开（#1143）。
        // 带 `--fidelity-gate` 时改为开始还原度门槛实验。
        .plugin(tauri_plugin_single_instance::init(
            |app, args, cwd| match fidelity_gate::options(&args) {
                Some(options) => fidelity_gate::start(app, options),
                None => forward_launch(
                    app,
                    &args,
                    std::path::Path::new(&cwd),
                    shell::open_main_window,
                ),
            },
        ))
        // Resolve the primary's data before any plugin reads settings.
        .plugin(
            tauri::plugin::Builder::<_>::new("data-dirs")
                .setup(move |app, _api| {
                    let data = startup_or_exit(data_dirs::prepare(dirs, migrate));
                    let guide = kinshoko_core::onboarding::GuideStore::for_launch(
                        data.dirs.settings(),
                        data.first_run,
                    );
                    app.manage(onboarding::Progress(std::sync::Mutex::new(guide)));
                    app.manage(data);
                    Ok(())
                })
                .build(),
        )
        .manage(std::sync::Mutex::new(
            kinshoko_core::onboarding::activity::Activity::default(),
        ))
        .manage(shell::CloseLesson::default())
        .manage(backup::OpenedFiles::default())
        .manage(fidelity_gate::GateState::default())
        .manage(AppNotices::new(vec![
            library::refresh_search_on_notice,
            desktop::on_notice,
            tagging::on_notice,
            window_events::on_notice,
            library::wake_on_notice,
            subscription::on_notice,
            backup::on_notice,
        ]))
        // 对话框插件要注册在这里：插件的 setup 运行时 Tauri 持有插件表的锁，
        // 在 setup 里再调用 `app.plugin` 会死锁，应用卡在启动阶段。
        .plugin(tauri_plugin_dialog::init())
        .plugin(updater::plugin())
        .plugin(library::init())
        .plugin(desktop::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(shell::AUTOSTART_ARG)
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle();
            shell::start(handle)?;
            let input = library::start_background(handle);
            updater::manage(handle);
            backup::manage(handle);
            desktop::create_tray(handle)?;
            // 订阅开关在运行时只认订阅自己的那一个；设置里存的值只在这里交给它一次。
            let subscriptions_on = handle
                .state::<shell::ShellState>()
                .0
                .lock()
                .map(|shell| shell.settings.subscriptions())
                .unwrap_or(false);
            subscription::manage(handle, subscriptions_on, input);
            let args: Vec<String> = std::env::args().collect();
            if let Some(options) = fidelity_gate::options(&args) {
                fidelity_gate::start(handle, options);
            } else if !args.iter().any(|arg| arg == shell::AUTOSTART_ARG) {
                // 双击 `.ksk` 启动的：先排进队列，主窗口挂上后取走打开（#1143）。
                backup::receive_opened_files(handle, &args, None);
                library::begin_foreground_restore(handle);
                shell::open_main_window(handle);
            }
            shell::yield_shortcuts_to_games(handle);
            // Further launches can now forward even if we fell back to legacy.
            drop(startup_guard);
            Ok(())
        })
        // 应用内浏览的 pixiv 图片（#461）：`i.pximg.net` 要带 Referer，经后端转发并缓存。
        .register_asynchronous_uri_scheme_protocol("pximg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_owned();
            let origin = request
                .headers()
                .get(tauri::http::header::ORIGIN)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned);
            #[expect(
                clippy::disallowed_methods,
                reason = "protocol callback, not a command"
            )]
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(subscription::browse::image_response(
                    &app,
                    &path,
                    origin.as_deref(),
                ));
            });
        })
        .invoke_handler(command_registry!(app, command_handler))
        .build(tauri::generate_context!())
        .expect("启动 Kinshoko 失败");

    let mut active_on_resize = false;
    app.run(move |app, event| match event {
        // 最后一个窗口关闭时 code 为 None：留在托盘。`app.exit(code)` 带 code，照常退出。
        RunEvent::ExitRequested { code, api, .. } => {
            if code.is_none() {
                api.prevent_exit();
            } else {
                shell::observe_main_window(app, true);
            }
        }
        RunEvent::Exit => {
            library::stop_palettes(app);
            subscription::on_exit(app);
            pin_shell::trace::control("discard", false);
            tagging::with_tagging(app, kinshoko_core::tagging::Tagging::shutdown);
            desktop::on_exit(app);
        }
        RunEvent::WindowEvent {
            label,
            event:
                event @ (tauri::WindowEvent::Moved(_)
                | tauri::WindowEvent::Resized(_)
                | tauri::WindowEvent::ScaleFactorChanged { .. }),
            ..
        } => {
            if label == shell::MAIN_WINDOW {
                shell::observe_main_window(app, false);
                if matches!(event, tauri::WindowEvent::Resized(_)) {
                    let active = app
                        .get_webview_window(shell::MAIN_WINDOW)
                        .is_some_and(|window| {
                            window.is_visible().unwrap_or(false)
                                && !window.is_minimized().unwrap_or(false)
                        });
                    if resize_activated(&mut active_on_resize, active) {
                        publish(app, AppNotice::MainWindowActivated);
                    }
                }
            }
            // Tao may apply its own size after delivering WM_DPICHANGED.
            // Recheck that resize against main's physical monitor, too.
            #[cfg(windows)]
            if label == shell::MAIN_WINDOW
                || (label == shell::window_pages::GUIDE.label
                    && matches!(event, tauri::WindowEvent::Resized(_)))
            {
                shell::guide::follow(app, false);
            }
            desktop::capture_geometry_changed(app, &label);
        }
        RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Focused(true),
            ..
        } if label == shell::MAIN_WINDOW => publish(app, AppNotice::MainWindowActivated),
        RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::CloseRequested { .. },
            ..
        } if label == shell::MAIN_WINDOW => shell::observe_main_window(app, true),
        // 关闭主窗口是画师眼里的“退出”：今天第一次时在后台自动备份（#69）。
        RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } if label == shell::MAIN_WINDOW => {
            // Publishing MainClosed can immediately advance the strip to a different cue.
            let hint = app.state::<shell::CloseLesson>().at_close();
            onboarding::record(app, onboarding::Action::MainClosed);
            active_on_resize = false;
            run_log::record(kinshoko_core::diagnostics::LogEvent::WindowClosed {
                window: kinshoko_core::diagnostics::WindowKind::Main,
            });
            desktop::clear_viewer_reference(app);
            commands::resume_shortcuts(app);
            library::revoke_import_preview_context(app);
            backup::on_main_window_closed(app, hint);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn resize_wakes_once_per_visible_run() {
        let mut active = false;
        let wakes = [false, true, true, true, false, false, true]
            .map(|visible| super::resize_activated(&mut active, visible));
        assert_eq!(wakes, [false, true, false, false, false, false, true]);
    }
}
