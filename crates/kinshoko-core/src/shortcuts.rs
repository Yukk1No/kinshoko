//! 全局快捷键：按应用壳设置注册到系统，记录每个动作是否注册成功，更换时立即生效。
//!
//! 系统热键表是一个 port（[`HotkeyRegistrar`]）：生产中由 Tauri 的全局快捷键插件实现，
//! 测试中用内存假实现。这里只决定注册什么、失败了怎么办，不关心按键怎样到达。

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::settings::{AppSettings, SettingsError, ShortcutAction};

mod game;
pub use game::{FrontWindow, game_in_front};

/// 系统的全局热键表。
///
/// 实现者在 `register` 里把按键和 `action` 绑在一起，按下时直接派发该动作；
/// 按键回调不应再回头读取设置或加锁，以免在主线程上等待。
pub trait HotkeyRegistrar {
    /// 注册一个快捷键；失败时返回原因，例如被别的程序占用。
    fn register(&mut self, action: ShortcutAction, accelerator: &str) -> Result<(), HotkeyFailure>;
    fn unregister(&mut self, accelerator: &str);
}

/// 系统没能注册一个快捷键的原因。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum HotkeyFailure {
    /// 系统不认识这个按键。
    UnknownKey,
    /// 已被其他程序占用。
    Taken,
    /// 系统拒绝注册；`detail` 是系统给出的原文。
    Refused { detail: String },
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for HotkeyFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HotkeyFailure::UnknownKey => f.write_str("无法识别这个按键"),
            HotkeyFailure::Taken => f.write_str("已被其他程序占用"),
            HotkeyFailure::Refused { detail } => write!(f, "系统拒绝注册（{detail}）"),
        }
    }
}

/// 快捷键写法不合要求的地方。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShortcutProblem {
    TwoMainKeys,
    NoMainKey,
    /// 单独一个字母、数字或符号键会妨碍打字。
    HindersTyping,
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for ShortcutProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            ShortcutProblem::TwoMainKeys => "一个快捷键只能有一个主键",
            ShortcutProblem::NoMainKey => "快捷键需要一个主键，不能只有修饰键",
            ShortcutProblem::HindersTyping => {
                "字母、数字和符号键要配合 Ctrl、Alt 或 Win，否则会妨碍打字"
            }
        })
    }
}

/// 设置界面显示的一行：动作、绑定的键、以及没能注册的原因。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShortcutBinding {
    pub action: ShortcutAction,
    /// `None` 表示画师清除了这个动作的快捷键。
    pub accelerator: Option<String>,
    /// 有值时这个键当前没有生效（界面显示“未注册”）。
    pub problem: Option<HotkeyFailure>,
}

/// 设置界面里应用壳一节的内容。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShellSettingsView {
    pub autostart: bool,
    pub close_to_tray: bool,
    pub shortcuts: Vec<ShortcutBinding>,
    /// 查找条件里标出相近标签的来源（内置／个人）。
    pub show_approx_source: bool,
    /// 诊断开关“强制 sRGB”的保存值（下次启动生效）。
    pub force_srgb: bool,
    /// 本次运行实际采用的“强制 sRGB”；与保存值不同时界面提示重启。
    pub force_srgb_in_effect: bool,
    /// 运行日志是否开启。
    pub run_log: bool,
    /// 切换安全模式时保留当前选择。
    pub keep_selection_on_safe_mode: bool,
    /// 增强钉图边缘：钉图阴影外加一圈浅色细线（#239）。
    pub pin_edge_contrast: bool,
    /// 安全模式范围（#223）：安全模式从哪一档内容分级开始作用。
    pub safe_mode_scope: crate::library::SafeModeScope,
    #[ts(optional)]
    pub viewer_background: Option<crate::ViewerBackground>,
    /// 标签外观与可信度分档（#160）。
    pub tag_display: crate::TagDisplay,
    /// 主窗口详情面板的宽度；没有时用 320。
    #[ts(optional)]
    pub inspector_width: Option<u32>,
    /// 主窗口详情面板是否打开。
    pub inspector_open: bool,
    pub wall_density: u32,
    /// 检查更新用的通道（#204）：画师选的，没选过时按当前构建的版本号。
    pub update_channel: crate::UpdateChannel,
}

impl<R: HotkeyRegistrar> GlobalShortcuts<R> {
    pub fn settings_view(&self, settings: &AppSettings) -> ShellSettingsView {
        ShellSettingsView {
            autostart: settings.autostart(),
            close_to_tray: settings.close_to_tray(),
            shortcuts: self.bindings(settings),
            show_approx_source: settings.show_approx_source(),
            force_srgb: settings.force_srgb(),
            force_srgb_in_effect: settings.force_srgb_in_effect(),
            run_log: settings.run_log(),
            keep_selection_on_safe_mode: settings.keep_selection_on_safe_mode(),
            pin_edge_contrast: settings.pin_edge_contrast(),
            safe_mode_scope: settings.safe_mode_scope(),
            viewer_background: settings.viewer_background(),
            tag_display: settings.tag_display(),
            inspector_width: settings.inspector_width(),
            inspector_open: settings.inspector_open(),
            wall_density: settings.wall_density(),
            update_channel: settings.update_channel(),
        }
    }
}

/// 更换快捷键失败的原因。`Display` 是给画师看的中文。
#[derive(Debug)]
pub enum ShortcutError {
    /// 写法不对，或单独一个字母、数字会妨碍打字。
    Invalid(ShortcutProblem),
    /// 这个键已经分给了另一个动作。
    UsedBy(ShortcutAction),
    /// 系统拒绝注册，通常是被别的程序占用。
    Unavailable(HotkeyFailure),
    Settings(SettingsError),
}

// 不上界面：领域错误交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for ShortcutError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ShortcutError::Invalid(why) => why.fmt(f),
            ShortcutError::UsedBy(other) => {
                write!(f, "这个快捷键已用于“{}”", other.label())
            }
            ShortcutError::Unavailable(why) => write!(f, "无法使用这个快捷键：{why}"),
            ShortcutError::Settings(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for ShortcutError {}

/// 暂时不占用任何键的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Hold {
    /// 设置里正在录新键，按键交给设置界面。
    Recording,
    /// 前台是游戏，按键交给游戏。
    Game,
}

/// 已注册到系统的全局快捷键。
pub struct GlobalShortcuts<R: HotkeyRegistrar> {
    registrar: R,
    /// 绑定了但没注册上的动作及原因。
    problems: BTreeMap<ShortcutAction, HotkeyFailure>,
    /// 有任何一条原因时，所有键都已从系统放掉；全部消失后才按当时的设置注册回来。
    holds: BTreeSet<Hold>,
}

impl<R: HotkeyRegistrar> GlobalShortcuts<R> {
    /// 按设置注册全部快捷键。个别键注册失败不影响其他键，失败原因留给设置界面显示。
    pub fn start(registrar: R, settings: &AppSettings) -> Self {
        let mut shortcuts = GlobalShortcuts {
            registrar,
            problems: BTreeMap::new(),
            holds: BTreeSet::new(),
        };
        shortcuts.register_all(settings);
        shortcuts
    }

    /// Adopt a complete restored configuration; unavailable OS keys remain visible as problems.
    pub fn reload(&mut self, previous: &AppSettings, next: &AppSettings) {
        if self.holds.is_empty() {
            self.release_all(previous);
        }
        self.holds.remove(&Hold::Recording);
        self.problems.clear();
        if self.holds.is_empty() {
            self.register_all(next);
        }
    }

    /// 设置里录新键期间暂停全部快捷键：放掉系统热键，按下已绑定的键时交给设置界面录下，
    /// 而不是执行原来的动作。[`resume`](Self::resume)、[`rebind`](Self::rebind) 或
    /// [`reload`](Self::reload) 结束暂停。
    pub fn pause(&mut self, settings: &AppSettings) {
        self.hold(settings, Hold::Recording);
    }

    /// 结束暂停，按设置重新注册；暂停期间被别的程序占去的键标出原因。
    pub fn resume(&mut self, settings: &AppSettings) {
        self.unhold(settings, Hold::Recording);
    }

    /// 前台换成了游戏（`true`）或离开了游戏：游戏在前台时放掉全部快捷键，离开后按当时的设置
    /// 注册回来。和录新键的暂停互不影响，两者都结束才恢复。重复报同一个状态什么都不做。
    pub fn set_game_in_front(&mut self, settings: &AppSettings, in_front: bool) {
        if in_front {
            self.hold(settings, Hold::Game);
        } else {
            self.unhold(settings, Hold::Game);
        }
    }

    fn hold(&mut self, settings: &AppSettings, why: Hold) {
        if self.holds.is_empty() {
            self.release_all(settings);
        }
        self.holds.insert(why);
    }

    fn unhold(&mut self, settings: &AppSettings, why: Hold) {
        if self.holds.remove(&why) && self.holds.is_empty() {
            self.register_all(settings);
        }
    }

    /// 放掉正在生效的键（调用前没有暂停）；没注册上的键不算。
    fn release_all(&mut self, settings: &AppSettings) {
        for action in ShortcutAction::ALL {
            if !self.problems.contains_key(&action)
                && let Some(key) = settings.shortcut(action)
            {
                self.registrar.unregister(key);
            }
        }
    }

    /// 按设置注册全部键（调用前它们都没在生效），记下注册失败的原因。
    fn register_all(&mut self, settings: &AppSettings) {
        self.problems.clear();
        for action in ShortcutAction::ALL {
            if let Some(key) = settings.shortcut(action)
                && let Err(why) = self.registrar.register(action, key)
            {
                self.problems.insert(action, why);
            }
        }
    }

    /// 把 `action` 换成新的快捷键（`None` 为清除），立即生效并写入设置。
    ///
    /// 新键注册不上时保留旧设置，恢复旧键失败则记下原因。录下新键即结束录制，暂停的键先恢复。
    /// 游戏在前台时只试一下新键能不能注册，随即放掉，离开游戏后才生效。
    pub fn rebind(
        &mut self,
        settings: &mut AppSettings,
        action: ShortcutAction,
        accelerator: Option<&str>,
    ) -> Result<(), ShortcutError> {
        self.resume(settings);
        let accelerator = accelerator.map(normalize).transpose()?;
        let accelerator = accelerator.as_deref();
        if let Some(new) = accelerator
            && let Some(other) = ShortcutAction::ALL
                .into_iter()
                .find(|&other| other != action && settings.shortcut(other) == Some(new))
        {
            return Err(ShortcutError::UsedBy(other));
        }

        // 能用的旧键；没注册上的旧键不算。
        let usable_old = settings
            .shortcut(action)
            .filter(|_| !self.problems.contains_key(&action))
            .map(str::to_owned);
        if usable_old.is_some() && usable_old.as_deref() == accelerator {
            return Ok(());
        }
        let held = !self.holds.is_empty();
        // 正在系统里生效的旧键。
        let live_old = usable_old.filter(|_| !held);

        // 先放掉旧键再注册新键；新键注册不上或设置写不进去，就把旧键注册回去。
        let restore_old = |shortcuts: &mut Self| {
            if let Some(old) = &live_old
                && let Err(why) = shortcuts.registrar.register(action, old)
            {
                shortcuts.problems.insert(action, why);
            }
        };
        if let Some(old) = &live_old {
            self.registrar.unregister(old);
        }
        if let Some(new) = accelerator
            && let Err(why) = self.registrar.register(action, new)
        {
            restore_old(self);
            return Err(ShortcutError::Unavailable(why));
        }
        if let Err(e) = settings.set_shortcut(action, accelerator) {
            if let Some(new) = accelerator {
                self.registrar.unregister(new);
            }
            restore_old(self);
            return Err(ShortcutError::Settings(e));
        }
        if held && let Some(new) = accelerator {
            self.registrar.unregister(new);
        }
        self.problems.remove(&action);
        Ok(())
    }

    pub fn bindings(&self, settings: &AppSettings) -> Vec<ShortcutBinding> {
        ShortcutAction::ALL
            .into_iter()
            .map(|action| ShortcutBinding {
                action,
                accelerator: settings.shortcut(action).map(str::to_owned),
                problem: self.problems.get(&action).cloned(),
            })
            .collect()
    }
}

/// 修饰键的统一写法，按保存时的先后顺序排列。
const MODIFIERS: [(&str, &[&str]); 4] = [
    (
        "Ctrl",
        &["ctrl", "control", "cmdorctrl", "commandorcontrol"],
    ),
    ("Alt", &["alt", "option"]),
    ("Shift", &["shift"]),
    ("Super", &["super", "win", "meta", "cmd", "command"]),
];

/// 单独按下会和打字冲突的主键（`KeyboardEvent.code` 的名称，小写）。
const TYPING_KEYS: [&str; 15] = [
    "space",
    "enter",
    "tab",
    "backspace",
    "backquote",
    "minus",
    "equal",
    "bracketleft",
    "bracketright",
    "backslash",
    "semicolon",
    "quote",
    "comma",
    "period",
    "slash",
];

/// 把设置界面传来的组合键整理成统一写法，例如 `shift + control+KeyQ` → `Ctrl+Shift+Q`。
///
/// 主键接受 `KeyboardEvent.code` 的名称，也接受单个字符。字母、数字和标点要配合
/// Ctrl、Alt 或 Win，否则画师在别的程序里打字时会被吞掉。
pub(crate) fn normalize(accelerator: &str) -> Result<String, ShortcutError> {
    let mut modifiers = [false; MODIFIERS.len()];
    let mut main_key: Option<String> = None;
    for part in accelerator.split('+').map(str::trim) {
        if part.is_empty() {
            continue;
        }
        let lower = part.to_ascii_lowercase();
        if let Some(i) = MODIFIERS
            .iter()
            .position(|(_, names)| names.contains(&lower.as_str()))
        {
            modifiers[i] = true;
        } else if main_key.is_some() {
            return Err(ShortcutError::Invalid(ShortcutProblem::TwoMainKeys));
        } else {
            main_key = Some(canonical_key(part));
        }
    }
    let Some(main_key) = main_key else {
        return Err(ShortcutError::Invalid(ShortcutProblem::NoMainKey));
    };

    let types_text = main_key.chars().count() == 1
        || TYPING_KEYS.contains(&main_key.to_ascii_lowercase().as_str());
    let (ctrl, alt, super_) = (modifiers[0], modifiers[1], modifiers[3]);
    if types_text && !(ctrl || alt || super_) {
        return Err(ShortcutError::Invalid(ShortcutProblem::HindersTyping));
    }

    let mut parts: Vec<&str> = MODIFIERS
        .iter()
        .zip(modifiers)
        .filter(|(_, on)| *on)
        .map(|((name, _), _)| *name)
        .collect();
    parts.push(&main_key);
    Ok(parts.join("+"))
}

/// `KeyQ` → `Q`，`Digit2` → `2`，`f4` → `F4`，`space` → `Space`。
fn canonical_key(key: &str) -> String {
    let lower = key.to_ascii_lowercase();
    let strip = |prefix: &str| {
        lower
            .strip_prefix(prefix)
            .filter(|rest| rest.len() == 1)
            .map(str::to_ascii_uppercase)
    };
    if let Some(key) = strip("key").or_else(|| strip("digit")) {
        return key;
    }
    let mut chars = key.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}
