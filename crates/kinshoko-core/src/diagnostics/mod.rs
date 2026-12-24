//! 诊断（#70）：“强制 sRGB”开关的 WebView2 启动参数，以及给画师导出、贴到问题反馈里的诊断日志。
//!
//! 诊断日志只写硬件型号、系统与 WebView2 版本、显示器的色彩状态与 Kinshoko 的诊断开关，
//! **不含文件名、路径与图片**（沿用 Eagle 检查报告的脱敏规则）：系统报来的文字一律经
//! [`scrub`]，像路径或带扩展名的文件名的部分换成 `<路径>`；显示器配置文件只写它自带的名称、
//! 版本与类型，不写文件位置。

mod log_event;
mod run_log;
mod runtime;
mod timing;

use std::fmt::Write as _;

use moxcms::{ColorProfile, ProfileText};

use crate::fidelity::IccKind;
use crate::fidelity::inspect::summarise;

pub use log_event::{Detail, Level, LibraryNo, LogEvent, PauseReason, PinSource, WindowKind};
pub use run_log::{Clock, Moment, RunLog, run_log_default_for_version};
pub use runtime::{
    CapabilityCheck, RuntimeAssessment, RuntimeCapabilities, RuntimeProblem, RuntimeStatus,
};
pub(crate) use timing::warn;
pub use timing::{HeldLock, set_timing_sink, took, took_if_slow};

/// Tauri（wry）在没有指定启动参数时给 WebView2 的参数：关掉迷你菜单与 SmartScreen 检查。
/// 自己指定参数时 wry 不再补上，这里照抄（wry 0.57 `webview2/mod.rs`）。
const WRY_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Chromium 的开关：把显示器当作 sRGB，不按显示器配置文件做色彩管理。
const FORCE_SRGB_ARG: &str = "--force-color-profile=srgb";

/// 本进程所有 WebView2 窗口的启动参数。同一进程里的窗口共用一个 WebView2 环境，
/// 参数必须完全一致，所以只在启动时按设置算一次。
pub fn webview_browser_args(force_srgb: bool) -> String {
    if force_srgb {
        format!("{WRY_DEFAULT_ARGS} {FORCE_SRGB_ARG}")
    } else {
        WRY_DEFAULT_ARGS.to_owned()
    }
}

/// Kinshoko 自身的版本与诊断开关。
#[derive(Debug, Clone)]
pub struct AppFacts {
    pub version: String,
    /// 设置里保存的“强制 sRGB”。
    pub force_srgb: bool,
    /// 本次运行实际采用的“强制 sRGB”。
    pub force_srgb_in_effect: bool,
    /// 运行日志是否开启。
    pub run_log: bool,
    /// 首次启动把旧数据搬进数据根目录失败的原因（#145）；本次运行仍用旧位置。
    pub data_migration_problem: Option<String>,
}

/// 本机的系统、硬件与 WebView2。由应用壳向 Windows 查询后填写。
#[derive(Debug, Clone)]
pub struct SystemFacts {
    /// 例如 `Windows 11 Pro 25H2（26200.9550）`。
    pub windows: String,
    pub cpu: String,
    pub memory_bytes: u64,
    pub gpus: Vec<String>,
    /// WebView2 运行时版本；查询失败时为空。
    pub webview2: Option<String>,
    pub displays: Vec<DisplayFacts>,
}

/// 一台显示器。
#[derive(Debug, Clone)]
pub struct DisplayFacts {
    /// 显示器型号（EDID 里的名称）。
    pub name: String,
    pub primary: bool,
    /// 物理像素。
    pub width: u32,
    pub height: u32,
    /// Windows 缩放比例，1.25 即 125%。
    pub scale: f64,
    pub colour_mode: DisplayColourMode,
    /// 每通道位数；查询不到时为空。
    pub bits_per_channel: Option<u32>,
    /// Windows 为这台显示器设的配置文件字节；没有设时为空。
    pub icc: Option<Vec<u8>>,
}

/// 显示器当前的色彩模式（Windows“高级颜色”）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisplayColourMode {
    Sdr,
    /// SDR，开着 Windows 自动色彩管理（ACM）。
    AutoColourManagement,
    Hdr,
    Unknown,
}

// 不上界面：只写进诊断报告
impl DisplayColourMode {
    fn label(self) -> &'static str {
        match self {
            DisplayColourMode::Sdr => "SDR",
            DisplayColourMode::AutoColourManagement => "SDR（自动色彩管理）",
            DisplayColourMode::Hdr => "HDR",
            DisplayColourMode::Unknown => "未知",
        }
    }
}

/// 生成诊断日志（纯文本，中文）。`generated_at` 为 Unix 秒。
pub fn report(app: &AppFacts, system: &SystemFacts, generated_at: u64) -> String {
    report_with_runtime(app, system, generated_at, None)
}

/// 含当前窗口能力检查的同一脱敏报告。没有测量时明确保留未执行状态。
// 不上界面：诊断报告，导出后贴进问题反馈
pub fn report_with_runtime(
    app: &AppFacts,
    system: &SystemFacts,
    generated_at: u64,
    runtime: Option<&RuntimeCapabilities>,
) -> String {
    let mut out = String::new();
    let _ = writeln!(out, "Kinshoko {} 诊断信息", scrub(&app.version));
    let _ = writeln!(out, "生成时间：{}", utc(generated_at));
    let _ = writeln!(out, "本报告不含文件名、路径与图片。");
    out.push('\n');

    let _ = writeln!(out, "[系统]");
    let _ = writeln!(out, "系统：{}", scrub(&system.windows));
    let _ = writeln!(out, "处理器：{}", scrub(&system.cpu));
    let _ = writeln!(
        out,
        "内存：{:.1} GB",
        system.memory_bytes as f64 / (1u64 << 30) as f64
    );
    if system.gpus.is_empty() {
        let _ = writeln!(out, "显卡：未查询到");
    }
    for gpu in &system.gpus {
        let _ = writeln!(out, "显卡：{}", scrub(gpu));
    }
    let _ = writeln!(
        out,
        "WebView2：{}",
        system
            .webview2
            .as_deref()
            .map(scrub)
            .unwrap_or_else(|| "未查询到".to_owned())
    );
    out.push('\n');

    let _ = writeln!(out, "[运行时能力]");
    if let Some(runtime) = runtime {
        out.push_str(&runtime.describe());
    } else {
        let _ = writeln!(
            out,
            "本窗口未执行能力检查；系统与 WebView2 版本不代表显示能力通过。"
        );
    }
    out.push('\n');

    let _ = writeln!(out, "[显示器]");
    if system.displays.is_empty() {
        let _ = writeln!(out, "未查询到");
    }
    for (i, d) in system.displays.iter().enumerate() {
        let _ = writeln!(
            out,
            "{}. {}{}：{}×{}，缩放 {:.0}%，{}{}",
            i + 1,
            scrub(&d.name),
            if d.primary { "（主显示器）" } else { "" },
            d.width,
            d.height,
            d.scale * 100.0,
            d.colour_mode.label(),
            d.bits_per_channel
                .map(|b| format!("，每通道 {b} 位"))
                .unwrap_or_default(),
        );
        let _ = writeln!(out, "   配置文件：{}", describe_profile(d.icc.as_deref()));
    }
    out.push('\n');

    let _ = writeln!(out, "[Kinshoko 设置]");
    let force = match (app.force_srgb, app.force_srgb_in_effect) {
        (true, true) => "已开启",
        (false, false) => "关闭",
        (true, false) => "已开启，重启后生效",
        (false, true) => "已关闭，重启后生效（本次运行仍强制 sRGB）",
    };
    let _ = writeln!(out, "强制 sRGB：{force}");
    let _ = writeln!(
        out,
        "运行日志：{}",
        if app.run_log { "开启" } else { "关闭" }
    );
    match &app.data_migration_problem {
        None => {
            let _ = writeln!(out, "数据位置：数据根目录");
        }
        Some(problem) => {
            let _ = writeln!(
                out,
                "数据位置：旧位置（迁移到数据根目录失败：{}；数据未改动，下次启动重试）",
                scrub(problem)
            );
        }
    }
    out
}

/// 显示器配置文件只写它自带的名称、ICC 版本与类型，以及字节的 SHA-256 前 12 位（便于比对）。
// 不上界面：只写进诊断报告
fn describe_profile(icc: Option<&[u8]>) -> String {
    let Some(icc) = icc else {
        return "无配置文件（按 sRGB）".to_owned();
    };
    let summary = summarise(icc);
    if summary.kind == IccKind::Invalid {
        return format!("无法解析（{} 字节）", icc.len());
    }
    let name = ColorProfile::new_from_slice(icc)
        .ok()
        .and_then(|p| p.description.as_ref().and_then(profile_text))
        .map(|s| scrub(&s))
        .unwrap_or_else(|| "（无名称）".to_owned());
    let kind = match summary.kind {
        IccKind::Matrix => "矩阵＋曲线",
        IccKind::Lut => "查找表型",
        IccKind::Gray => "灰度",
        IccKind::Invalid => "无法解析",
    };
    format!(
        "{name}，ICC {}，{kind}，SHA-256 {}",
        summary.version,
        &summary.sha256[..12]
    )
}

fn profile_text(text: &ProfileText) -> Option<String> {
    let s = match text {
        ProfileText::PlainString(s) => s.clone(),
        ProfileText::Localizable(list) => list.first()?.value.clone(),
        ProfileText::Description(d) => d.ascii_string.clone(),
    };
    let s = s.trim_matches(|c: char| c == '\0' || c.is_whitespace());
    (!s.is_empty()).then(|| s.to_owned())
}

/// 系统报来的文字去掉控制字符；从第一个像路径或文件名的词起，到行尾都换成 `<路径>`。
/// 文件名里可以有空格，前面几个词也可能是名字：在引号里时从引号起换；这个词自己带着盘符、网址或根目录时，
/// 名字就从它开始；都没有时看不出从哪个字开始，退到文件名里不可能有的字符（[`NOT_IN_NAMES`]）为止。
// 不上界面：诊断报告与运行日志的脱敏占位
pub fn scrub(text: &str) -> String {
    let clean: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let mut out = String::new();
    for word in clean.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        if looks_like_path(word) {
            if let Some(quote) = open_quote(&out) {
                out.truncate(quote);
            } else if !starts_path(word) {
                out.truncate(out.rfind(NOT_IN_NAMES).map_or(0, |at| at + 1));
                if !out.is_empty() {
                    out.push(' ');
                }
            }
            out.push_str("<路径>");
            return out;
        }
        out.push_str(word);
    }
    out
}

/// Windows 文件名里不能有的字符，都是单字节。路径分隔符不算：它前面可能是文件夹名。
const NOT_IN_NAMES: [char; 7] = [':', '"', '<', '>', '|', '*', '?'];

/// 五个字母以内的扩展名按样子认；更长或数字开头的，列出画师常用的。
const OTHER_EXTENSIONS: [&str; 8] = [
    "3fr",
    "7z",
    "afdesign",
    "afphoto",
    "afpub",
    "eaglepack",
    "library",
    "procreate",
];

/// 路径或网址就从这个词里开始，前面的词不是它的一部分。
fn starts_path(word: &str) -> bool {
    let bytes = word.as_bytes();
    let drive = |at: usize| {
        bytes[at] == b':'
            && at > 0
            && bytes[at - 1].is_ascii_alphabetic()
            && (at == 1
                || !bytes[at - 2].is_ascii_alphanumeric()
                    && matches!(bytes.get(at + 1), Some(b'\\' | b'/')))
    };
    word.contains("://")
        || (0..bytes.len()).any(drive)
        || word
            .trim_start_matches(|c: char| c.is_ascii_punctuation() && !matches!(c, '\\' | '/'))
            .starts_with(['\\', '/'])
}

// 不上界面：认日志原文里的引号
/// 到结尾还没合上的引号从哪个字节开始。英文单引号只在词首算引号，`can't` 里的不算。
fn open_quote(text: &str) -> Option<usize> {
    let mut open: Option<(usize, char)> = None;
    let mut previous = ' ';
    for (at, c) in text.char_indices() {
        match open {
            Some((_, close)) if c == close => open = None,
            Some(_) => {}
            None => {
                let close = match c {
                    '"' | '`' => Some(c),
                    '\'' if !previous.is_alphanumeric() => Some(c),
                    '“' => Some('”'),
                    '‘' => Some('’'),
                    '「' => Some('」'),
                    '『' => Some('』'),
                    '《' => Some('》'),
                    _ => None,
                };
                open = close.map(|close| (at, close));
            }
        }
        previous = c;
    }
    open.map(|(at, _)| at)
}

/// 带目录分隔符、盘符、URL 协议，或“.字母开头的扩展名”的词；扩展名后面可以紧跟引号或标点。
fn looks_like_path(word: &str) -> bool {
    if word.contains(['\\', '/']) {
        return true;
    }
    let bytes = word.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return true;
    }
    word.match_indices('.').any(|(at, _)| {
        let tail = &bytes[at + 1..];
        let ext = tail
            .iter()
            .take_while(|b| b.is_ascii_alphanumeric())
            .count();
        at > 0
            && ((1..=5).contains(&ext) && tail[0].is_ascii_alphabetic()
                || OTHER_EXTENSIONS
                    .iter()
                    .any(|known| tail[..ext].eq_ignore_ascii_case(known.as_bytes())))
    })
}

/// Unix 秒 → `YYYY-MM-DD hh:mm:ss UTC`。
fn utc(secs: u64) -> String {
    let at = i64::try_from(secs)
        .ok()
        .and_then(|s| jiff::Timestamp::from_second(s).ok())
        .unwrap_or(jiff::Timestamp::UNIX_EPOCH);
    at.strftime("%Y-%m-%d %H:%M:%S UTC").to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_generation_time_is_written_in_utc() {
        assert_eq!(super::utc(1_709_224_200), "2024-02-29 16:30:00 UTC");
    }
}
