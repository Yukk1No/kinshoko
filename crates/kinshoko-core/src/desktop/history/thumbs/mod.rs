//! 截图历史的缩略图派生：只消费截图原文件租约与还原度管线，不认识资料库存储。
//!
//! 缓存放在 `captures/thumbs/<截图 id>/<管线>/sdr/<档位>-<设备像素宽>.<webp|png>`。
//! 截图 id 不复用、源字节不改，因此 key 不含内容哈希；条目被定删或淘汰时随最后一个租约回收。

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use image::ImageReader;

use super::CaptureLease;
use crate::fidelity::{
    DEFAULT_DOWNSCALE, THUMBNAIL_TIERS, render_sdr, thumbnail_pipeline, thumbnail_tier,
};

/// 截图缩略图使用的管线版本，与资料库缩略图共享档位与管线常量。
pub const CAPTURE_THUMB_PIPELINE: &str = thumbnail_pipeline(DEFAULT_DOWNSCALE);
const SDR: &str = "sdr";
const THUMBS_DIR: &str = "thumbs";

/// 一条已解析的截图缩略图请求。`width` 是稳定布局的实际设备像素宽；只有档位时等于档位。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptureThumbRequest {
    pub capture_id: String,
    pub tier: u32,
    pub width: u32,
}

/// 截图缩略图读取或派生失败。协议层据此映射状态码，不把内部细节交给界面。
#[derive(Debug)]
pub enum CaptureThumbError {
    BadRequest,
    Io(io::Error),
    Render(String),
}

// 不上界面：协议只交状态码，错误说明写进运行日志。
impl std::fmt::Display for CaptureThumbError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CaptureThumbError::BadRequest => write!(f, "截图缩略图请求不合法"),
            CaptureThumbError::Io(e) => write!(f, "读写截图缩略图失败：{e}"),
            CaptureThumbError::Render(e) => write!(f, "生成截图缩略图失败：{e}"),
        }
    }
}

impl std::error::Error for CaptureThumbError {}

impl From<io::Error> for CaptureThumbError {
    fn from(e: io::Error) -> Self {
        CaptureThumbError::Io(e)
    }
}

/// 解析 `<id>/thumb/<tier>?v=<pipeline>&w=<设备像素>`。不是缩略图路由时为 `None`；
/// 形如缩略图路由但参数不合法时是 `Some(Err(BadRequest))`。
pub fn parse_thumb_route(
    path: &str,
    query: Option<&str>,
) -> Option<Result<CaptureThumbRequest, CaptureThumbError>> {
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 2 || parts[1] != "thumb" {
        return None;
    }
    Some(parse_thumb(path, query))
}

fn parse_thumb(path: &str, query: Option<&str>) -> Result<CaptureThumbRequest, CaptureThumbError> {
    let bad = || CaptureThumbError::BadRequest;
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() != 3 || parts[1] != "thumb" {
        return Err(bad());
    }
    let id = parts[0];
    if id.is_empty()
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(bad());
    }
    let tier_text = parts[2];
    if tier_text.is_empty() || !tier_text.chars().all(|c| c.is_ascii_digit()) {
        return Err(bad());
    }
    let tier: u32 = tier_text.parse().map_err(|_| bad())?;
    if tier.to_string() != tier_text || !THUMBNAIL_TIERS.contains(&tier) {
        return Err(bad());
    }

    let query = query.ok_or_else(bad)?;
    if query.is_empty() {
        return Err(bad());
    }
    let mut version = None;
    let mut width = None;
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if value.is_empty() {
            return Err(bad());
        }
        match key {
            "v" if version.is_none() => version = Some(value),
            "w" if width.is_none() => width = Some(value),
            _ => return Err(bad()),
        }
    }
    if version != Some(CAPTURE_THUMB_PIPELINE) {
        return Err(bad());
    }
    // 只有档位时按档位输出；带 `w` 时它必须是属于这个档位的精确设备像素宽。
    let width = match width {
        None => tier,
        Some(text) => {
            if text.is_empty() || !text.chars().all(|c| c.is_ascii_digit()) {
                return Err(bad());
            }
            let width: u32 = text.parse().map_err(|_| bad())?;
            if width.to_string() != text
                || width == 0
                || width > THUMBNAIL_TIERS[THUMBNAIL_TIERS.len() - 1]
                || thumbnail_tier(width) != tier
            {
                return Err(bad());
            }
            width
        }
    };
    Ok(CaptureThumbRequest {
        capture_id: id.to_owned(),
        tier,
        width,
    })
}

/// 一份可以交给协议响应的派生图。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptureThumb {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
}

/// 截图缩略图磁盘缓存。应用壳在设备数据根下持有一个；并发 miss 按实际派生 key 合并。
pub struct CaptureThumbCache {
    captures_dir: PathBuf,
}

// 不上界面：派生失败原因只写进运行日志，协议响应不携带这些文字。
impl CaptureThumbCache {
    pub fn new(captures_dir: PathBuf) -> CaptureThumbCache {
        CaptureThumbCache { captures_dir }
    }

    /// 读取或生成 `request`。调用方先确认条目此刻仍可列出，并在历史短锁里取来 `lease`；
    /// 原文件读取、派生、写回都在这里完成，租约直到最后一次写回后才由调用方放下。
    pub fn serve(
        &self,
        lease: &CaptureLease,
        request: &CaptureThumbRequest,
    ) -> Result<CaptureThumb, CaptureThumbError> {
        if lease.capture_id() != request.capture_id {
            return Err(CaptureThumbError::BadRequest);
        }
        // 命中也只服务此刻仍能读到的登记条目：原文件外部丢失时不能靠旧缓存装作还在。
        fs::File::open(lease.path())?;
        if let Some(hit) = self.read_cached(request)? {
            return Ok(hit);
        }
        let key = self.key(request);
        match Flight::lead(key) {
            Lead::Finished(why) => {
                if let Some(why) = why {
                    return Err(CaptureThumbError::Render(why));
                }
                self.read_cached(request)?
                    .ok_or_else(|| CaptureThumbError::Render("派生图没有落盘".into()))
            }
            Lead::Leading(leading) => {
                let generated = self.generate(lease, request);
                if let Err(e) = &generated {
                    leading.failed(e.to_string());
                }
                drop(leading);
                generated
            }
        }
    }

    fn key(&self, request: &CaptureThumbRequest) -> PathBuf {
        self.derivative_dir(&request.capture_id)
            .join(format!("{}-{}", request.tier, request.width))
    }

    fn derivative_dir(&self, id: &str) -> PathBuf {
        capture_thumbs_dir(&self.captures_dir, id)
            .join(CAPTURE_THUMB_PIPELINE)
            .join(SDR)
    }

    /// 命中：两个合法扩展都试一下；损坏的同 key 缓存删掉一次，按 miss 重建。
    fn read_cached(
        &self,
        request: &CaptureThumbRequest,
    ) -> Result<Option<CaptureThumb>, CaptureThumbError> {
        let base = self.key(request);
        for extension in ["webp", "png"] {
            let path = base.with_extension(extension);
            let bytes = match fs::read(&path) {
                Ok(bytes) => bytes,
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(e) => return Err(e.into()),
            };
            match decode_derivative(&bytes, extension) {
                Ok((mime, width, height)) => {
                    return Ok(Some(CaptureThumb {
                        bytes,
                        mime,
                        width,
                        height,
                    }));
                }
                Err(_) => {
                    let _ = fs::remove_file(&path);
                }
            }
        }
        Ok(None)
    }

    fn generate(
        &self,
        lease: &CaptureLease,
        request: &CaptureThumbRequest,
    ) -> Result<CaptureThumb, CaptureThumbError> {
        let bytes = fs::read(lease.path())?;
        let rendered = render_sdr(&bytes, request.width, DEFAULT_DOWNSCALE)
            .map_err(CaptureThumbError::Render)?;
        let dir = self.derivative_dir(&request.capture_id);
        fs::create_dir_all(&dir)?;
        let extension = extension_of(rendered.mime)
            .ok_or_else(|| CaptureThumbError::Render("未知派生图格式".into()))?;
        let file = format!("{}-{}.{}", request.tier, request.width, extension);
        write_atomically(&dir.join(&file), &rendered.bytes)?;
        prune_exact_widths(&dir, request.tier, &file);
        Ok(CaptureThumb {
            bytes: rendered.bytes,
            mime: rendered.mime,
            width: rendered.width,
            height: rendered.height,
        })
    }
}

// 不上界面：缓存损坏原因只用于日志与重建决策，不直接显示。
fn decode_derivative(bytes: &[u8], extension: &str) -> Result<(&'static str, u32, u32), String> {
    let reader = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let format = reader.format().ok_or("无法识别格式")?;
    let mime = match (extension, format) {
        ("webp", image::ImageFormat::WebP) => "image/webp",
        ("png", image::ImageFormat::Png) => "image/png",
        _ => return Err("格式与扩展名不符".into()),
    };
    let image = reader.decode().map_err(|e| e.to_string())?;
    Ok((mime, image.width(), image.height()))
}

fn extension_of(mime: &str) -> Option<&'static str> {
    match mime {
        "image/webp" => Some("webp"),
        "image/png" => Some("png"),
        _ => None,
    }
}

static TEMP_FILE: AtomicU64 = AtomicU64::new(0);

/// 在同一派生子目录独占写临时文件，完整后替换目标。目标已存在时它是不可变缓存，先让位给同 key 的新字节。
fn write_atomically(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("thumb");
    let tmp = path.with_file_name(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        TEMP_FILE.fetch_add(1, Ordering::Relaxed)
    ));
    // `std::fs::rename` 在两个平台都替换已存在目标；同 key 的缓存字节不可变，替换只是补上同一份。
    let written = fs::write(&tmp, bytes).and_then(|()| fs::rename(&tmp, path));
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

/// 同一 `id/tier` 只保留档位版与最近一次精确宽；拖动纸宽留下的旧精确宽与临时文件在这里清掉。
fn prune_exact_widths(dir: &Path, tier: u32, keep: &str) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    for file in read.flatten() {
        if !file.file_type().is_ok_and(|t| t.is_file()) {
            continue;
        }
        let name = file.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name == keep {
            continue;
        }
        let stale_temp = name.ends_with(".tmp");
        let same_tier = name
            .split_once('-')
            .is_some_and(|(head, _)| head == tier.to_string());
        let tier_version = parse_cache_file(name).is_some_and(|(_, width, _)| width == tier);
        if stale_temp || (same_tier && !tier_version) {
            let _ = fs::remove_file(file.path());
        }
    }
}

pub(super) fn capture_thumbs_dir(captures_dir: &Path, id: &str) -> PathBuf {
    captures_dir.join(THUMBS_DIR).join(id)
}

pub(super) fn remove_capture_thumbs(captures_dir: &Path, id: &str) {
    let _ = fs::remove_dir_all(capture_thumbs_dir(captures_dir, id));
}
/// 启动时按可信索引与当前管线单独清 `captures/thumbs/`。不扫描 `captures/` 根下的截图 PNG。
pub(super) fn remove_thumb_strays(captures_dir: &Path, valid_id: impl Fn(&str) -> bool) {
    let root = captures_dir.join(THUMBS_DIR);
    let Ok(read) = fs::read_dir(&root) else {
        return;
    };
    for entry in read.flatten() {
        let id = entry.file_name().to_string_lossy().into_owned();
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if !is_dir || !valid_id(&id) {
            if is_dir {
                let _ = fs::remove_dir_all(entry.path());
            } else {
                let _ = fs::remove_file(entry.path());
            }
            continue;
        }
        clean_pipeline_dirs(&entry.path());
    }
    let _ = fs::remove_dir(&root);
}

fn clean_pipeline_dirs(id_dir: &Path) {
    let Ok(read) = fs::read_dir(id_dir) else {
        return;
    };
    for entry in read.flatten() {
        let current = entry.file_name() == CAPTURE_THUMB_PIPELINE;
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if !current || !is_dir {
            remove_entry(&entry);
        } else {
            clean_variant_dirs(&entry.path());
        }
    }
    let _ = fs::remove_dir(id_dir);
}

fn clean_variant_dirs(pipeline_dir: &Path) {
    let Ok(read) = fs::read_dir(pipeline_dir) else {
        return;
    };
    for entry in read.flatten() {
        let current = entry.file_name() == SDR;
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if !current || !is_dir {
            remove_entry(&entry);
        } else {
            clean_sdr_files(&entry.path());
        }
    }
    let _ = fs::remove_dir(pipeline_dir);
}

fn remove_entry(entry: &fs::DirEntry) {
    if entry.file_type().is_ok_and(|t| t.is_dir()) {
        let _ = fs::remove_dir_all(entry.path());
    } else {
        let _ = fs::remove_file(entry.path());
    }
}

/// 去掉不合法文件、临时文件与同一档位下不是最近修改的精确宽。元数据读不到时保守删除：
/// 缩略图随时能由原图重建，启动清扫不能把它当成需要保留的用户数据。
fn clean_sdr_files(dir: &Path) {
    let Ok(read) = fs::read_dir(dir) else {
        return;
    };
    let mut newest_exact: HashMap<u32, (std::time::SystemTime, PathBuf)> = HashMap::new();
    let mut tier_versions: HashMap<u32, (std::time::SystemTime, PathBuf)> = HashMap::new();
    let mut files = Vec::new();
    for entry in read.flatten() {
        if !entry.file_type().is_ok_and(|t| t.is_file()) {
            if entry.file_type().is_ok_and(|t| t.is_dir()) {
                let _ = fs::remove_dir_all(entry.path());
            }
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some((tier, width, _)) = parse_cache_file(&name) else {
            let _ = fs::remove_file(entry.path());
            continue;
        };
        let modified = entry
            .metadata()
            .and_then(|m| m.modified())
            .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        files.push(entry.path());
        let newest = if width == tier {
            &mut tier_versions
        } else {
            &mut newest_exact
        };
        let replace = newest.get(&tier).is_none_or(|(at, _)| modified >= *at);
        if replace {
            newest.insert(tier, (modified, entry.path()));
        }
    }
    let keep: std::collections::HashSet<PathBuf> = newest_exact
        .values()
        .chain(tier_versions.values())
        .map(|(_, path)| path.clone())
        .collect();
    for path in files {
        if !keep.contains(&path) {
            let _ = fs::remove_file(path);
        }
    }
    let _ = fs::remove_dir(dir);
}
fn parse_cache_file(name: &str) -> Option<(u32, u32, &str)> {
    let (stem, extension) = name.rsplit_once('.')?;
    if !matches!(extension, "webp" | "png") {
        return None;
    }
    let (tier, width) = stem.split_once('-')?;
    let tier: u32 = tier.parse().ok()?;
    let width: u32 = width.parse().ok()?;
    if tier.to_string() != stem.split_once('-')?.0
        || width.to_string() != stem.split_once('-')?.1
        || !THUMBNAIL_TIERS.contains(&tier)
        || width == 0
        || width > THUMBNAIL_TIERS[THUMBNAIL_TIERS.len() - 1]
        || thumbnail_tier(width) != tier
    {
        return None;
    }
    Some((tier, width, extension))
}

#[derive(Default)]
struct FlightOutcome {
    done: bool,
    failed: Option<String>,
}

struct Flight {
    key: PathBuf,
    outcome: Mutex<FlightOutcome>,
    finished: Condvar,
}

enum Lead {
    Leading(Leading),
    Finished(Option<String>),
}

/// 由这个线程派生；放开时（包括失败与 panic）登记撤下并唤醒等待者。
struct Leading(Arc<Flight>);

impl Leading {
    fn failed(&self, reason: String) {
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .failed = Some(reason);
    }
}

fn flights() -> &'static Mutex<Vec<Arc<Flight>>> {
    static FLIGHTS: OnceLock<Mutex<Vec<Arc<Flight>>>> = OnceLock::new();
    FLIGHTS.get_or_init(|| Mutex::new(Vec::new()))
}

impl Flight {
    /// 没有人在派生 `key` 时登记由自己派生；已经有人在派生时等它结束。
    fn lead(key: PathBuf) -> Lead {
        let mut flights = flights().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flight) = flights.iter().find(|f| f.key == key).cloned() {
            drop(flights);
            let mut outcome = flight.outcome.lock().unwrap_or_else(|e| e.into_inner());
            while !outcome.done {
                outcome = flight
                    .finished
                    .wait(outcome)
                    .unwrap_or_else(|e| e.into_inner());
            }
            return Lead::Finished(outcome.failed.clone());
        }
        let flight = Arc::new(Flight {
            key,
            outcome: Mutex::default(),
            finished: Condvar::new(),
        });
        flights.push(flight.clone());
        Lead::Leading(Leading(flight))
    }
}

impl Drop for Leading {
    fn drop(&mut self) {
        flights()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|f| !Arc::ptr_eq(f, &self.0));
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .done = true;
        self.0.finished.notify_all();
    }
}

#[cfg(test)]
mod tests;
