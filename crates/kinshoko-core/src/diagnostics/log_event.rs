//! 运行日志只序列化固定事件、经过核对的代码和数值。
//! 旧版调用方传入的错误、文件名与系统文字都不能进入记录。

use std::fmt::Display;

use serde::{Deserialize, Serialize};

use crate::error_projection::ErrorKind;
use crate::tagging::Device;

/// 一条记录的级别。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Error,
    Warn,
    Info,
}

// 从磁盘读回时，实际级别由外层 Line.level 保留，事件内部的级别不参与序列化。
fn placeholder_level() -> Level {
    Level::Info
}

/// 只有固定前端事件或经 ErrorKind 验证的代码可以替代占位符。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "String")]
pub struct Detail(String);

impl Detail {
    /// 兼容打标进程、计时等旧入口，丢弃整个原文，连 Display 都不调用。
    pub fn new(_: impl Display) -> Self {
        Self("redacted".into())
    }

    pub fn frontend(message: &str) -> Self {
        match message {
            "redacted" | "uncaught" | "rejection" | "render" | "failure" | "unexpected" => {
                Self(message.into())
            }
            _ => {
                // 兼容旧 IPC 的「出错位置: 错误码」和「错误码: 详情」。
                let first = message.split_once(": ").map_or(message, |(s, _)| s);
                let last = message.rsplit_once(": ").map(|(_, s)| s);
                if let Some(code) = [Some(first), last]
                    .into_iter()
                    .flatten()
                    .find(|s| is_error_code(s))
                {
                    return Self(code.into());
                }
                let fallback = if first.starts_with("render:") {
                    "render"
                } else if last.is_some() {
                    "failure"
                } else {
                    "redacted"
                };
                Self(fallback.into())
            }
        }
    }
}

/// 只接受无需参数或仅需要 detail 的错误码，绝不解析调用方提供的参数。
fn is_error_code(code: &str) -> bool {
    if code.len() > 100 || !code.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return false;
    }
    let value = serde_json::json!({"code": code, "detail": ""});
    serde_json::from_value::<ErrorKind>(value).is_ok()
}

impl From<String> for Detail {
    fn from(old: String) -> Self {
        Self::frontend(&old)
    }
}

/// 资料库在本设备登记表里的编号，从 1 起，写作“资料库 #n”。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LibraryNo(usize);

impl LibraryNo {
    /// 登记表里从 0 起的位置。
    pub fn from_index(index: usize) -> LibraryNo {
        LibraryNo(index + 1)
    }
}

// 不上界面：只写进运行日志
impl Serialize for LibraryNo {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(&format_args!("资料库 #{}", self.0))
    }
}

// 不上界面：旧日志只保留资料库序号
impl<'de> Deserialize<'de> for LibraryNo {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        text.strip_prefix("资料库 #")
            .and_then(|n| n.parse().ok())
            .map(Self)
            .ok_or_else(|| serde::de::Error::custom("invalid library number"))
    }
}

/// 记下创建与隐藏的窗口。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WindowKind {
    Main,
    /// 截图的框选窗口。
    Capture,
    PinMenu,
}

/// 钉图从哪里来。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PinSource {
    Clipboard,
    /// 截图历史。
    Capture,
    /// 资料库里的参考图。
    Reference,
}

/// 打标暂停的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PauseReason {
    /// 画师点了暂停。
    Artist,
    /// 有全屏程序或“请勿打扰”在前台，自动让出（#212）。
    FullScreen,
}

/// Closed set: no address, account, response text or OS error can enter the log.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PximgFailure {
    Timeout,
    Network,
    RateLimited,
    #[serde(rename = "http_4xx")]
    Http4xx,
    #[serde(rename = "http_5xx")]
    Http5xx,
    Unreadable,
    CacheIo,
    AccountUnavailable,
}

/// 运行日志里的一件事。只能带数量、耗时、编号与 [`Detail`]。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LogEvent {
    PximgFailed {
        kind: PximgFailure,
        count: u32,
    },
    AppStarted {
        #[serde(skip)]
        version: &'static str,
    },
    Panic {
        line: u32,
    },
    PinForeground {
        elevated: bool,
        verified: bool,
    },
    PinKey {
        over_pin: bool,
        enabled: bool,
        injected: bool,
        passed: bool,
        error: Option<i32>,
    },
    PinHook {
        ms: Option<u32>,
        error: Option<i32>,
    },
    MainWindowOpened,
    WindowCreated {
        window: WindowKind,
        ms: u32,
    },
    WindowHidden {
        window: WindowKind,
    },
    WindowClosed {
        window: WindowKind,
    },
    ImportStarted {
        library: Option<LibraryNo>,
        paths: u32,
    },
    SearchResolved {
        terms: u32,
    },
    CaptureStarted,
    /// 框选完成后的收尾（复制、钉图或存入资料库）用了多久。
    CaptureFinished {
        ms: u32,
    },
    /// 钉住一张图用了多久。
    Pinned {
        from: PinSource,
        ms: u32,
    },
    PinsHidden,
    /// 前台是游戏，全局快捷键让给它（ADR 0027）。不写是哪个程序。
    ShortcutsYielded,
    /// 离开游戏，全局快捷键注册回来；`unregistered` 是没能注册上的个数。
    ShortcutsRestored {
        unregistered: u32,
    },
    TaggingStarted {
        library: Option<LibraryNo>,
        device: Device,
    },
    TaggingPaused {
        reason: PauseReason,
    },
    TaggingResumed,
    /// 没有待打标的图了；`tagged` 是本次运行打过的张数，`ms` 从开始打标算起。
    TaggingFinished {
        tagged: u32,
        ms: u64,
    },
    /// 出错，稍后自动重试。
    TaggingFailed {
        detail: Detail,
    },
    /// 本机条件不满足任何模型。
    TaggingUnavailable {
        detail: Detail,
    },
    /// 打标子进程探测到的显卡与显存额度。
    VramBudget {
        gpu: Detail,
        budget_mb: u64,
    },
    /// 打标子进程写到标准错误的一行（运行库的警告、崩溃信息）。
    TaggerOutput {
        detail: Detail,
    },
    /// 打开资料库、首屏等一步用了多久（#313）；`step` 是代码里写死的步骤名，`count` 是处理了多少项。
    Took {
        #[serde(skip)]
        step: &'static str,
        ms: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        count: Option<u32>,
    },
    /// 等一把锁等了 100 毫秒以上（#337）；`source`、`line` 是取锁处的源文件名与行号（不叫 `at`：那是每行日志的时间）。
    LockWaited {
        #[serde(skip)]
        lock: &'static str,
        #[serde(skip)]
        source: &'static str,
        line: u32,
        ms: u32,
    },
    /// 拿着一把锁 100 毫秒以上才放开（#337）。
    LockHeld {
        #[serde(skip)]
        lock: &'static str,
        #[serde(skip)]
        source: &'static str,
        line: u32,
        ms: u32,
    },
    /// 应用壳里的错误或警告；`site` 是代码里写死的出错位置。
    Problem {
        #[serde(skip, default = "placeholder_level")]
        level: Level,
        #[serde(skip)]
        site: &'static str,
        detail: Detail,
    },
    /// 界面里没有接住的错误。
    Frontend {
        #[serde(skip, default = "placeholder_level")]
        level: Level,
        detail: Detail,
    },
}

impl LogEvent {
    pub fn level(&self) -> Level {
        match self {
            LogEvent::Problem { level, .. } | LogEvent::Frontend { level, .. } => *level,
            LogEvent::Panic { .. } => Level::Error,
            LogEvent::PximgFailed { .. }
            | LogEvent::PinForeground { .. }
            | LogEvent::PinKey { .. }
            | LogEvent::PinHook { .. }
            | LogEvent::TaggingFailed { .. }
            | LogEvent::TaggingUnavailable { .. }
            | LogEvent::TaggerOutput { .. } => Level::Warn,
            _ => Level::Info,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frontend_accepts_only_known_codes_or_fixed_events() {
        for (message, expected) in [
            ("render:小林: 委托 私稿.kinshoko-settings", "render"),
            ("window control: pinClosed", "pinClosed"),
            ("system: 画师小林-项目A", "system"),
            ("fakeUserCode", "redacted"),
            ("用户名 小林 标签 委托", "redacted"),
        ] {
            assert_eq!(
                serde_json::to_value(Detail::frontend(message)).unwrap(),
                expected
            );
        }
    }
}
