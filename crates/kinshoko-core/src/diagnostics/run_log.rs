//! 运行日志（#219）：错误、警告与关键事件的时间点和耗时，逐行（JSON Lines）写到本机的日志目录，
//! 不上传。能写什么见 [`LogEvent`]。
//!
//! 按画师所在时区的日期切分成 `run-YYYY-MM-DD.jsonl`；一天写满 [`ROLL_BYTES`] 时把这一份改名为
//! `run-YYYY-MM-DD-NNNN.jsonl` 另起一份。只留最近 [`KEEP_DAYS`] 天，全部加起来不超过 [`CAP_BYTES`]：
//! 换日和换份时删掉最旧的，让其余各份不超过 `CAP_BYTES - ROLL_BYTES`，正在写的那份再写满也不超。
//! 取代了旧的“使用日志”（#70），打开时删掉它留下的文件。

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use jiff::civil::Date;
use jiff::tz::{Offset, TimeZone};
use jiff::{Timestamp, ToSpan as _, ZonedDateTime};
use serde::{Deserialize, Serialize};

use super::log_event::{Level, LogEvent};

const KEEP_DAYS: i64 = 7;
const CAP_BYTES: u64 = 20 * 1024 * 1024;
const ROLL_BYTES: u64 = 4 * 1024 * 1024;
const PREFIX: &str = "run-";
const SUFFIX: &str = ".jsonl";
/// 旧版“使用日志”的文件。
const LEGACY: [&str; 2] = ["usage.jsonl", "usage.1.jsonl"];
/// 导出包里诊断信息的文件名。
// 不上界面：诊断导出包里的文件名
const REPORT_NAME: &str = "诊断信息.txt";

/// 画师没选过时运行日志开不开。测试版、候选版构建（版本号带“-”）开启，好让反馈附上日志；
/// 正式版的默认值还没定（#219），暂时关闭。
pub fn run_log_default_for_version(version: &str) -> bool {
    version.contains('-')
}

/// 某一时刻与当时所在时区。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Moment {
    pub unix_ms: i64,
    /// 当时本地时间比 UTC 快多少秒。
    pub utc_offset_secs: i32,
}

/// 本地时钟。应用壳按系统时区实现，测试用固定时刻。
pub trait Clock: Send + Sync {
    fn now(&self) -> Moment;
}

/// 本机的运行日志。复制出来的句柄写同一份日志，可在多个线程里共用。
#[derive(Clone)]
pub struct RunLog {
    inner: Arc<Inner>,
}

struct Inner {
    dir: PathBuf,
    clock: Arc<dyn Clock>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    enabled: bool,
    current: Option<Current>,
    pximg: HashMap<super::PximgFailure, (i64, u32)>,
}

/// 正在写的那份。
struct Current {
    day: String,
    file: File,
    len: u64,
}

impl Current {
    fn open(dir: &Path, day: &str) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        prune(dir, day)?;
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join(file_name(day)))?;
        Ok(Self {
            day: day.to_owned(),
            len: file.metadata()?.len(),
            file,
        })
    }
}

#[derive(Serialize, Deserialize)]
struct Line {
    at: String,
    level: Level,
    #[serde(skip_serializing_if = "Option::is_none")]
    step: Option<String>,
    #[serde(flatten)]
    event: LogEvent,
}

// 不上界面：只允许程序定义的计时步骤，旧日志中的同名字段也要核对
const STEPS: &[&str] = &[
    "占位图补齐：失败张数",
    "占位图补齐：完成",
    "占位图补齐：查缺",
    "打开资料库：合计",
    "打开资料库：打开上次的库",
    "打开资料库：打开并核对可见性",
    "打开资料库：等切换锁、可见性许可与登记表",
    "打开资料库：装配（安全模式、打标、事件）",
    "打标：加载模型",
    "换位置：读屏障等待超时，照常读取",
    "浏览：一页",
    "浏览：取快照",
    "浏览：失败",
    "浏览：排出结果",
    "浏览：等资源锁",
    "浏览：读占位图",
    "统一标签目录：同步一个资料库",
    "统一标签目录：打开并装内置名称",
    "缩略图：一张",
    "缩略图：取文件（含生成）",
    "缩略图：核对（加锁路径）",
    "缩略图：核对（快路径）",
    "装配：优先打标",
    "装配：参考视角与放掉只读句柄",
    "装配：接入统一标签目录",
    "装配：等统一标签目录",
    "装配：译名表、发布门与安全模式",
    "资料库：对账（中断的导入、待清原文件）",
    "资料库：对账（找孤立原文件）",
    "资料库：打开数据库并迁移",
    "首屏：图片墙拿到第一页",
    "首屏：第 1 张缩略图显示",
    "首屏：第 20 张缩略图显示",
    "首屏：资料库打开（“正在打开图库”结束）",
    "首屏：页面脚本开始执行",
];

impl Line {
    fn encode(mut self) -> Option<Vec<u8>> {
        self.step = match self.event {
            LogEvent::Took { step, .. } => {
                let name = self.step.as_deref().unwrap_or(step);
                STEPS.contains(&name).then(|| name.to_owned())
            }
            _ => None,
        };
        let mut bytes = serde_json::to_vec(&self).ok()?;
        bytes.push(b'\n');
        Some(bytes)
    }

    fn from_disk(raw: &[u8]) -> Option<Vec<u8>> {
        let mut line: Self = serde_json::from_slice(raw).ok()?;
        line.level = line.event.projected_level(Some(line.level));
        // 时间必须严格符合本机日志格式，拒绝时区注释等任意后缀。
        let pattern = b"0000-00-00T00:00:00.000+00:00";
        if line.at.len() != pattern.len()
            || !line.at.bytes().zip(pattern).all(|(b, &p)| match p {
                b'0' => b.is_ascii_digit(),
                b'+' => matches!(b, b'+' | b'-'),
                _ => b == p,
            })
        {
            return None;
        }
        line.encode()
    }
}

impl std::fmt::Debug for RunLog {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RunLog")
            .field("dir", &self.inner.dir)
            .finish_non_exhaustive()
    }
}

impl RunLog {
    /// `dir` 为日志目录，第一次记录时才创建。打开时删掉过期的日志与旧版使用日志。
    pub fn open(dir: &Path, enabled: bool, clock: Arc<dyn Clock>) -> RunLog {
        if enabled {
            for name in LEGACY {
                let _ = fs::remove_file(dir.join(name));
            }
            let _ = prune(dir, &date(clock.now()));
        }
        RunLog {
            inner: Arc::new(Inner {
                dir: dir.to_owned(),
                clock,
                state: Mutex::new(State {
                    enabled,
                    ..State::default()
                }),
            }),
        }
    }

    pub fn set_enabled(&self, on: bool) {
        let mut state = self.lock();
        state.enabled = on;
        if !on {
            state.pximg.clear();
            state.current = None;
        }
    }

    /// 记一条；关闭时什么也不做。写入失败只丢掉这一条，不影响调用方。
    pub fn record(&self, mut event: LogEvent) {
        let mut state = self.lock();
        if !state.enabled {
            return;
        }
        let now = self.inner.clock.now();
        // Only a successful append starts a window and consumes suppressed failures.
        let pximg_kind = if let LogEvent::PximgFailed { kind, count } = &mut event {
            if let Some((last, pending)) = state.pximg.get_mut(kind) {
                if (0..60_000).contains(&now.unix_ms.saturating_sub(*last)) {
                    *pending = pending.saturating_add(*count);
                    return;
                }
                *count = count.saturating_add(*pending);
            }
            Some(*kind)
        } else {
            None
        };
        let line = Line {
            at: timestamp(now),
            level: event.level(),
            step: None,
            event,
        };
        let Some(bytes) = line.encode() else {
            return;
        };
        if let Err(e) = self.append(&mut state, &date(now), &bytes) {
            eprintln!("写运行日志失败：{}", e.kind());
        } else if let Some(kind) = pximg_kind {
            state.pximg.insert(kind, (now.unix_ms, 0));
        }
    }

    fn append(&self, state: &mut State, day: &str, line: &[u8]) -> io::Result<()> {
        let dir = &self.inner.dir;
        let mut current = match state.current.take().filter(|c| c.day == day) {
            Some(current) => current,
            None => Current::open(dir, day)?,
        };
        if current.len + line.len() as u64 > ROLL_BYTES {
            drop(current);
            fs::rename(dir.join(file_name(day)), dir.join(next_piece(dir, day)?))?;
            current = Current::open(dir, day)?;
        }
        current.file.write_all(line)?;
        current.len += line.len() as u64;
        state.current = Some(current);
        Ok(())
    }

    /// 导出成 zip：`诊断信息.txt`（换行改成 Windows 的）与 `logs/` 下留着的全部日志。
    pub fn export(&self, to: &Path, report: &str) -> io::Result<()> {
        use zip::write::SimpleFileOptions;
        let _state = self.lock();
        // 写完整才替换同名旧包；关着日志时不清理旧文件，所以这里只收保留期内的。
        let parent = to.parent().filter(|p| !p.as_os_str().is_empty());
        let mut whole = tempfile::NamedTempFile::new_in(parent.unwrap_or(Path::new(".")))?;
        let oldest_kept = shift_day(&date(self.inner.clock.now()), -(KEEP_DAYS - 1));
        let mut zip = zip::ZipWriter::new(whole.as_file_mut());
        let options = SimpleFileOptions::default();
        zip.start_file(REPORT_NAME, options)?;
        zip.write_all(report.replace('\n', "\r\n").as_bytes())?;
        for name in run_files(&self.inner.dir)? {
            if day_of(&name).is_some_and(|day| day < oldest_kept.as_str()) {
                continue;
            }
            zip.start_file(format!("logs/{name}"), options)?;
            let contents = fs::read(self.inner.dir.join(&name))?;
            for raw in contents.split(|&b| b == b'\n') {
                if let Some(line) = Line::from_disk(raw) {
                    zip.write_all(&line)?;
                }
            }
        }
        zip.finish()?.sync_all()?;
        whole.persist(to)?;
        Ok(())
    }

    /// 删掉已记录的全部日志，连同旧版“使用日志”。
    pub fn clear(&self) -> io::Result<()> {
        let mut state = self.lock();
        state.current = None;
        state.pximg.clear();
        for name in run_files(&self.inner.dir)? {
            fs::remove_file(self.inner.dir.join(name))?;
        }
        for name in LEGACY {
            match fs::remove_file(self.inner.dir.join(name)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.inner.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn file_name(day: &str) -> String {
    format!("{PREFIX}{day}{SUFFIX}")
}

/// 目录里的运行日志，旧的在前（同一天里换出去的各份排在正在写的那份前面）。
fn run_files(dir: &Path) -> io::Result<Vec<String>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut names = Vec::new();
    for entry in entries {
        if let Ok(name) = entry?.file_name().into_string()
            && day_of(&name).is_some()
        {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

/// `run-YYYY-MM-DD[-NNNN].jsonl` 的日期。
fn day_of(name: &str) -> Option<&str> {
    let rest = name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)?;
    let day = rest.get(..10)?;
    let well_formed = day.bytes().enumerate().all(|(i, b)| match i {
        4 | 7 => b == b'-',
        _ => b.is_ascii_digit(),
    });
    let piece = &rest[10..];
    let piece_ok = piece.is_empty()
        || piece
            .strip_prefix('-')
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    (well_formed && piece_ok).then_some(day)
}

fn next_piece(dir: &Path, day: &str) -> io::Result<String> {
    let last = run_files(dir)?
        .iter()
        .filter_map(|name| {
            let rest = name.strip_prefix(PREFIX)?.strip_suffix(SUFFIX)?;
            rest.strip_prefix(day)?
                .strip_prefix('-')?
                .parse::<u32>()
                .ok()
        })
        .max()
        .unwrap_or(0);
    Ok(format!(
        "{PREFIX}{day}-{:04}{SUFFIX}",
        last.checked_add(1)
            .ok_or_else(|| io::Error::other("log sequence exhausted"))?
    ))
}

/// 删掉 [`KEEP_DAYS`] 天以前的，再从最旧的删起，直到除 `today` 正在写的那份以外的不超过
/// `CAP_BYTES - ROLL_BYTES`。
fn prune(dir: &Path, today: &str) -> io::Result<()> {
    let oldest_kept = shift_day(today, -(KEEP_DAYS - 1));
    let current = file_name(today);
    let mut others = Vec::new();
    for name in run_files(dir)? {
        if day_of(&name).is_some_and(|day| day < oldest_kept.as_str()) {
            fs::remove_file(dir.join(&name))?;
        } else if name != current {
            let len = fs::metadata(dir.join(&name))?.len();
            others.push((name, len));
        }
    }
    let mut total: u64 = others.iter().map(|(_, len)| len).sum();
    for (name, len) in others {
        if total <= CAP_BYTES - ROLL_BYTES {
            break;
        }
        fs::remove_file(dir.join(name))?;
        total -= len;
    }
    Ok(())
}

/// 这一时刻按当时的偏移落在本地时间轴上。超出 jiff 范围的时间点按 1970-01-01 UTC 算。
fn local(m: Moment) -> ZonedDateTime {
    let at = Timestamp::from_millisecond(m.unix_ms).unwrap_or(Timestamp::UNIX_EPOCH);
    let offset = Offset::from_seconds(m.utc_offset_secs).unwrap_or(Offset::UTC);
    at.to_zoned_datetime(TimeZone::fixed(offset))
}

/// 本地日期 `YYYY-MM-DD`。
fn date(m: Moment) -> String {
    local(m).date().to_string()
}

/// `YYYY-MM-DD` 前后挪 `by` 天；认不出的日期原样返回。
fn shift_day(day: &str, by: i64) -> String {
    day.parse::<Date>()
        .ok()
        .and_then(|d| d.checked_add(by.days()).ok())
        .map_or_else(|| day.to_owned(), |d| d.to_string())
}

/// 本地时间，例如 `2026-10-21T14:03:05.123+08:00`。
fn timestamp(m: Moment) -> String {
    local(m).strftime("%Y-%m-%dT%H:%M:%S%.3f%:z").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn days_shift_across_months_years_and_leap_days() {
        assert_eq!(shift_day("2024-03-01", -1), "2024-02-29");
        assert_eq!(shift_day("2026-01-03", -6), "2025-12-28");
        assert_eq!(shift_day("坏的", -1), "坏的");
    }

    #[test]
    fn timestamps_west_of_utc_keep_their_sign() {
        let m = Moment {
            unix_ms: 1_709_224_200_007,
            utc_offset_secs: -(3 * 3600 + 30 * 60),
        };
        assert_eq!(timestamp(m), "2024-02-29T13:00:00.007-03:30");
        assert_eq!(date(m), "2024-02-29");
    }
}
