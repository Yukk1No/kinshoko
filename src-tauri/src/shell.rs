//! 应用壳：常驻进程的设置、全局快捷键、开机自启与主窗口。
//!
//! 线程规则（沿用 #7 钉图原型）：**持有 [`ShellState`] 的锁时，主线程不能来等这把锁。**
//! 注册快捷键和开关自启会把调用派发到主线程并等待结果，所以只在 async 命令（不在主线程上）
//! 和启动时（主线程上、还没有别的事件）持有这把锁；托盘、快捷键与窗口事件的回调一律不碰它。

use std::sync::Mutex;

use kinshoko_core::diagnostics::{LogEvent, WindowKind};
use kinshoko_core::interface_lang::{self, InterfaceLanguageSetting};
use kinshoko_core::{
    AppSettings, GlobalShortcuts, HotkeyFailure, HotkeyRegistrar, ShellSettingsView,
    ShortcutAction, UiScale,
};
use tauri::{AppHandle, Manager, WebviewWindowBuilder};
#[cfg(not(windows))]
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt as _, Shortcut, ShortcutState};

use crate::app_notice::{AppNotice, publish};
use crate::command_error::CommandError;
use crate::data_dirs::SharedWebview as _;
use crate::desktop;

mod close_lesson;
pub(crate) use close_lesson::{CloseLesson, TrayHint};
#[cfg(windows)]
pub(crate) mod guide;
pub mod window_pages;
mod window_state;
use window_pages::{Seed, WindowPage};
use window_state::{Placement, WorkArea};
#[cfg(windows)]
mod game_watch;
#[cfg(windows)]
mod windows_autostart;
#[cfg(windows)]
use windows_autostart::Startup;

/// 主窗口的标签，与 `tauri.conf.json` 一致。
pub const MAIN_WINDOW: &str = window_pages::MAIN.label;

/// 开机自启时附带的参数：带着它启动时只进托盘，不打开主窗口。
pub const AUTOSTART_ARG: &str = "--autostart";

pub struct Shell {
    pub settings: AppSettings,
    pub shortcuts: GlobalShortcuts<TauriHotkeys>,
    #[cfg(windows)]
    autostart_name: String,
}

pub struct ShellState(pub Mutex<Shell>);

impl ShellState {
    pub fn rebind(
        &self,
        app: &AppHandle,
        action: ShortcutAction,
        accelerator: Option<&str>,
    ) -> Result<ShellSettingsView, CommandError> {
        let mut guard = crate::sync::command_lock(&self.0)?;
        let shell = &mut *guard;
        let before = shell.shortcuts.bindings(&shell.settings);
        if let Err(error) = shell
            .shortcuts
            .rebind(&mut shell.settings, action, accelerator)
        {
            // A rejected command returns no view. Recording or rollback may have lost a key.
            let changed = before != shell.shortcuts.bindings(&shell.settings);
            drop(guard);
            if changed {
                publish(app, AppNotice::ShortcutProblemsChanged);
            }
            return Err(error.into());
        }
        Ok(shell.view())
    }
}

/// 设置里选的界面语言（#358）。与 [`ShellState`] 分开一把锁，命令不在持锁时通知窗口。
pub struct InterfaceLanguageState(pub Mutex<InterfaceLanguageSetting>);

/// 主窗口的界面缩放（#173）。与 [`ShellState`] 分开一把锁：打开主窗口（托盘、第二次启动的
/// 回调，在主线程上）要读它；改档位的命令不在持锁时调用 WebView。
pub struct UiScaleState(pub Mutex<UiScale>);

struct MainWindowState(Mutex<Placement>);

impl Shell {
    pub fn view(&self) -> ShellSettingsView {
        let view = self.shortcuts.settings_view(&self.settings);
        #[cfg(windows)]
        if !skip_autostart() {
            match Startup::current_user(&self.autostart_name).and_then(|startup| startup.read()) {
                Ok(registration) => {
                    return ShellSettingsView {
                        autostart: registration.enabled(),
                        ..view
                    };
                }
                Err(error) => crate::run_log::warn("read Windows startup registration", error),
            }
        }
        view
    }
}

pub(crate) fn startup_settings<R: tauri::Runtime>(
    app: &AppHandle<R>,
    diagnostics: impl FnOnce(&AppSettings) -> tauri::Result<()>,
) -> Result<AppSettings, Box<dyn std::error::Error>> {
    // 资料库插件装配时已经读过一次设置，接着用那份，不再读盘。
    let mut settings = crate::library::boot_settings(app)?;
    // 先定下 WebView2 启动参数（强制 sRGB），之后才建窗口。
    diagnostics(&settings)?;
    // 在装上新版本之前记下按本构建推定的更新通道（#204）。
    if let Err(e) = settings.remember_update_channel() {
        crate::run_log::update_channel_failed(&e);
    }
    Ok(settings)
}

/// 打开设置、注册快捷键、按设置同步开机自启。在 `setup` 里调用一次。
pub fn start(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let settings = startup_settings(app, |settings| crate::diagnostics::start(app, settings))?;
    // 托盘与第一个窗口建好之前按设置里的界面语言来（#358）。
    let language = InterfaceLanguageSetting::open(crate::data_dirs::app_data(app).settings())?;
    interface_lang::set(choose_interface_language(language.choice()));
    app.manage(InterfaceLanguageState(Mutex::new(language)));
    let ui_scale = UiScale::open(crate::data_dirs::app_data(app).settings())?;
    app.manage(UiScaleState(Mutex::new(ui_scale)));
    let placement =
        Placement::open(crate::data_dirs::app_data(app).settings()).unwrap_or_else(|error| {
            crate::run_log::warn("read main window placement", error);
            Placement::default()
        });
    app.manage(MainWindowState(Mutex::new(placement)));
    let shortcuts = GlobalShortcuts::start(TauriHotkeys { app: app.clone() }, &settings);
    if let Err(e) = sync_autostart(app, settings.autostart()) {
        crate::run_log::warn("同步开机自启失败", e);
    }
    app.manage(ShellState(Mutex::new(Shell {
        settings,
        shortcuts,
        #[cfg(windows)]
        autostart_name: app.package_info().name.clone(),
    })));
    Ok(())
}

/// 开始在游戏处于前台时让出全局快捷键（ADR 0027）。放在 `setup` 的最后：它一启动就可能持着
/// [`ShellState`] 的锁等主线程，而 `setup` 里主线程自己还要取这把锁。
pub fn yield_shortcuts_to_games(app: &AppHandle) {
    #[cfg(windows)]
    game_watch::start(app);
    #[cfg(not(windows))]
    let _ = app;
}

/// 先按系统语言定下界面语言（#354）。在准备数据目录之前调用：迁移旧数据时留下的说明与
/// 启动失败的对话框也按界面语言写。设置里的选择在数据目录准备好之后由 [`start`] 读进来。
pub fn start_interface_language() {
    interface_lang::set(choose_interface_language(interface_lang::SYSTEM));
}

/// 设置里的选择（`system` 或某种界面语言）对应的界面语言。`KINSHOKO_INTERFACE_LANG`
/// （`zh-CN`、`en` 或 `system`）供开发时指定，优先于设置。
pub fn choose_interface_language(choice: &str) -> &'static str {
    let specified = std::env::var("KINSHOKO_INTERFACE_LANG").ok();
    let system = sys_locale::get_locale();
    interface_lang::choose(
        Some(specified.as_deref().unwrap_or(choice)),
        system.as_deref(),
    )
}

/// 告诉各窗口界面语言改了。
pub fn announce_interface_language(app: &AppHandle, lang: &str) {
    desktop::relabel_tray(app);
    publish(app, AppNotice::InterfaceLanguageChanged(lang.to_owned()));
}

/// Apply an explicit change from the startup switch.
pub fn apply_autostart<R: tauri::Runtime>(
    app: &AppHandle<R>,
    on: bool,
) -> Result<(), CommandError> {
    update_autostart(app, on, true)
}

/// Sync a saved preference without overriding a Windows startup veto.
pub fn sync_autostart<R: tauri::Runtime>(app: &AppHandle<R>, on: bool) -> Result<(), CommandError> {
    update_autostart(app, on, false)
}

fn skip_autostart() -> bool {
    cfg!(debug_assertions) || std::env::var_os("KINSHOKO_SKIP_AUTOSTART").is_some()
}

fn update_autostart<R: tauri::Runtime>(
    app: &AppHandle<R>,
    on: bool,
    explicit: bool,
) -> Result<(), CommandError> {
    if skip_autostart() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        Startup::current_user(&app.package_info().name)
            .map_err(CommandError::system)?
            .update(on, explicit)
    }
    #[cfg(not(windows))]
    {
        let launcher = app.autolaunch();
        let _ = explicit;
        let current = launcher.is_enabled().map_err(CommandError::system)?;
        apply_autostart_change(current, on, || launcher.enable(), || launcher.disable())
            .map_err(CommandError::system)
    }
}

fn apply_autostart_change<E>(
    current: bool,
    on: bool,
    enable: impl FnOnce() -> Result<(), E>,
    disable: impl FnOnce() -> Result<(), E>,
) -> Result<(), E> {
    match (current, on) {
        (false, true) => enable(),
        (true, false) => disable(),
        _ => Ok(()),
    }
}

/// 按本机的界面缩放档位缩放主窗口的 WebView。截图遮罩、钉图等其他窗口不缩放。
pub fn apply_ui_scale(app: &AppHandle, factor: f64) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW)
        && let Err(e) = window.set_zoom(factor)
    {
        crate::run_log::warn("应用界面缩放失败", e);
    }
}

fn work_area(monitor: &tauri::Monitor) -> Option<WorkArea<'_>> {
    let work = monitor.work_area();
    Some(WorkArea {
        monitor: monitor.name()?,
        origin: [work.position.x, work.position.y],
        size: [work.size.width, work.size.height],
        scale: monitor.scale_factor(),
    })
}

pub fn observe_main_window(app: &AppHandle, save: bool) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let observation = match window.is_minimized() {
        Ok(false) => window
            .is_maximized()
            .and_then(|maximized| {
                let size = window
                    .inner_size()?
                    .to_logical::<f64>(window.scale_factor()?);
                let position = if maximized {
                    None
                } else {
                    window
                        .current_monitor()
                        .ok()
                        .flatten()
                        .zip(window.outer_position().ok())
                };
                Ok((maximized, [size.width, size.height], position))
            })
            .ok(),
        _ => None,
    };
    let state = app.state::<MainWindowState>();
    let placement = {
        let mut placement = crate::sync::lock(&state.0);
        if let Some((maximized, size, position)) = observation {
            let bounds = position.as_ref().and_then(|(monitor, point)| {
                work_area(monitor).map(|work| (work, [point.x, point.y]))
            });
            placement.observe(maximized, size, bounds);
        }
        save.then(|| placement.clone())
    };
    if let Some(placement) = placement
        && let Err(error) = placement.save(crate::data_dirs::app_data(app).settings())
    {
        crate::run_log::warn("save main window placement", error);
    }
}

/// 第一次关主窗口：提示软件还在托盘里，以后不再提示。
///
/// 要等 [`ShellState`] 的锁，不能在主线程上调用。
pub fn show_tray_hint_once(app: &AppHandle, hint: TrayHint) {
    if crate::backup::quitting(app) {
        return;
    }
    // 取托盘句柄要派发到主线程，先取好再拿锁。
    let tray = match hint {
        TrayHint::Windows => desktop::tray_window(app),
        TrayHint::Guide => None,
    };
    let state = app.state::<ShellState>();
    let saved = hint.explain(&mut crate::sync::lock(&state.0).settings, || {
        tray.is_some_and(desktop::show_tray_hint)
    });
    if let Err(error) = saved {
        crate::run_log::warn("save tray hint", error);
    }
}

/// 核心预先写给页面的值（#147）：窗口清单里这个页面要的那几项，作为建窗口时的
/// `initialization_script`。页面首帧就按它们排版、取文案，不等命令往返；英文界面的辅助窗口
/// 因此不先闪一下中文。
pub fn window_seed(app: &AppHandle, page: &WindowPage) -> String {
    let mut seed = String::new();
    for item in page.seeds {
        match item {
            Seed::UiScale => {
                let percent = app
                    .try_state::<UiScaleState>()
                    .and_then(|state| state.0.lock().ok().map(|scale| scale.percent()))
                    .unwrap_or(100);
                seed.push_str(&format!("window.__KINSHOKO_UI_SCALE__ = {percent};"));
            }
            Seed::Lang => {
                let lang = serde_json::to_string(interface_lang::current()).expect("lang JSON");
                seed.push_str(&format!("window.__KINSHOKO_INTERFACE_LANG__ = {lang};"));
            }
        }
    }
    seed
}

#[cfg(windows)]
pub(crate) fn app_origin(config: &tauri::utils::config::Config) -> tauri::Url {
    let main = config
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW);
    let scheme = if main.is_some_and(|window| window.use_https_scheme) {
        "https"
    } else {
        "http"
    };
    if tauri::is_dev() {
        config.build.dev_url.clone()
    } else {
        None
    }
    .unwrap_or_else(|| {
        tauri::Url::parse(&format!("{scheme}://tauri.localhost")).expect("app origin")
    })
}

fn show_main(app: &AppHandle, window: &tauri::WebviewWindow) {
    if window.show().is_ok() {
        crate::onboarding::record(app, crate::onboarding::Action::MainShown);
        #[cfg(windows)]
        guide::follow(app, false);
    }
    let _ = window.set_focus();
    publish(app, AppNotice::MainWindowActivated);
}

/// 打开主窗口；关闭后 WebView 已销毁，这里按配置重新建一个。
///
/// 新建的窗口先不显示，套上界面缩放再显示，首帧就是保存的档位。
pub fn open_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        show_main(app, &window);
        return;
    }
    let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
    else {
        return;
    };
    crate::desktop::clear_viewer_reference(app);
    crate::run_log::record(LogEvent::MainWindowOpened);
    let started = std::time::Instant::now();
    let scale = app
        .try_state::<UiScaleState>()
        .and_then(|state| state.0.lock().ok().map(|scale| scale.clone()));
    let factor = scale.as_ref().map_or(1.0, UiScale::factor);
    // 档位也预先写给页面：图片墙首帧就按它排，不等 `ui_scale` 命令。界面语言同样，首帧就是它。
    let seed = window_seed(app, &window_pages::MAIN);
    #[cfg(windows)]
    let seed = format!("{seed}{}", crate::file_drop::initialization_script(app));
    let mut placement = crate::sync::lock(&app.state::<MainWindowState>().0).clone();
    if let Some([width, height]) = &mut placement.normal_size {
        *width = width.max(config.min_width.unwrap_or_default());
        *height = height.max(config.min_height.unwrap_or_default());
    }
    let position = app.available_monitors().ok().and_then(|monitors| {
        monitors
            .iter()
            .filter_map(work_area)
            .find_map(|work| placement.restore(&work))
    });
    match WebviewWindowBuilder::from_config(app, config).and_then(|mut b| {
        if let Some([width, height]) = placement.normal_size {
            b = b.inner_size(width, height);
            if position.is_none() {
                b = b.prevent_overflow().center();
            }
        }
        // A browser command may bypass DOM mouse/key events. Only the main SPA
        // entry (including an explicit recovery reload) belongs in this WebView.
        #[cfg(windows)]
        {
            let origin = app_origin(app.config()).origin();
            b = b
                .on_navigation(move |url| {
                    url.origin() == origin && matches!(url.path(), "/" | "/index.html")
                })
                .initialization_script(
                    "navigation.addEventListener('navigate', e => { if (e.navigationType === 'traverse') e.preventDefault(); });",
                );
        }
        b.visible(false)
            .maximized(placement.maximized && position.is_none())
            .initialization_script(seed)
            .shared_webview(app)
            .build()
    }) {
        Ok(window) => {
            // Builder positions are logical. Move in physical desktop pixels while
            // hidden, then maximize on the chosen display.
            if let Some([x, y]) = position {
                let point = tauri::PhysicalPosition::new(x, y);
                if let Err(error) = window.set_position(point) {
                    crate::run_log::warn("restore main window position", error);
                } else if let Some([width, height]) = placement.normal_size {
                    // Windows can suggest different bounds on a DPI transition.
                    let size = tauri::LogicalSize::new(width, height);
                    if let Err(error) = window
                        .set_size(size)
                        .and_then(|()| window.set_position(point))
                    {
                        crate::run_log::warn("restore main window bounds", error);
                    }
                }
                if placement.maximized
                    && let Err(error) = window.maximize()
                {
                    crate::run_log::warn("maximize main window", error);
                }
            }
            #[cfg(windows)]
            if let Err(error) = crate::file_drop::install(&window) {
                crate::run_log::error("file drop bridge", error);
            }
            crate::run_log::window_created(WindowKind::Main, started);
            apply_ui_scale(app, factor);
            show_main(app, &window);
        }
        Err(e) => crate::run_log::error("打开主窗口失败", e),
    }
}

/// 用 Tauri 全局快捷键插件实现的系统热键表。每个键注册时带上自己的动作，
/// 按下时直接派发，不查设置、不加锁。
pub struct TauriHotkeys {
    app: AppHandle,
}

impl HotkeyRegistrar for TauriHotkeys {
    fn register(&mut self, action: ShortcutAction, accelerator: &str) -> Result<(), HotkeyFailure> {
        let shortcut: Shortcut = accelerator.parse().map_err(|_| HotkeyFailure::UnknownKey)?;
        self.app
            .global_shortcut()
            .on_shortcut(shortcut, move |app, _, event| {
                if let Some(action) = pressed_action(event.state(), action) {
                    desktop::on_shortcut(app, action);
                }
            })
            .map_err(|e| {
                let message = e.to_string();
                if message.contains("already registered") {
                    HotkeyFailure::Taken
                } else {
                    HotkeyFailure::Refused { detail: message }
                }
            })
    }

    fn unregister(&mut self, accelerator: &str) {
        if let Ok(shortcut) = accelerator.parse::<Shortcut>()
            && let Err(e) = self.app.global_shortcut().unregister(shortcut)
        {
            crate::run_log::warn("注销快捷键失败", format!("{accelerator}：{e}"));
        }
    }
}

fn pressed_action(state: ShortcutState, action: ShortcutAction) -> Option<ShortcutAction> {
    (state == ShortcutState::Pressed).then_some(action)
}

#[test]
fn one_press_and_release_dispatches_the_registered_action_once() {
    use ShortcutAction::{Capture, HideAllPins, PinClipboard};
    for action in [Capture, PinClipboard, HideAllPins] {
        let dispatched = [ShortcutState::Pressed, ShortcutState::Released]
            .into_iter()
            .filter_map(|state| pressed_action(state, action))
            .collect::<Vec<_>>();
        assert_eq!(dispatched, [action]);
    }
}
