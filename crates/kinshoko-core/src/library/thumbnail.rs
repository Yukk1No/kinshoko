//! 缩略图：还原度管线（`crate::fidelity`，ADR-0005）生成的 `sdr` 派生图。
//!
//! Derivatives live in immutable segments under cache/thumbs/<pipeline>/sdr/pack.
//! `full` 是不直接显示的原图在 1:1 与放大时用的原尺寸派生图。
//! 管线版本变化时旧目录整体作废：打开资料库时在后台删除，缩略图按需在新目录重建。
//!
//! 占位图（#110）是同一管线的另一份派生图，长边约 32 px，存在资料库的 `placeholder` 表里（#313）：
//! 只有几百字节，单独存成文件时打开、杀毒扫描与占用的簇都比数据本身大得多。导入时生成，打开资料库
//! 时在后台为缺少的补齐（之前存成 `<sha>-p32.<webp|png>` 文件的，读进来后删掉文件）；浏览一页一条
//! 查询读出已有的，缺少时界面退回中性底色。

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};

use super::{
    CACHE_DIR, Error, Inner, colour,
    media_cache_pack::{MediaCachePack, media_type, verified_bytes},
};
use crate::fidelity::{DEFAULT_DOWNSCALE, Downscale, render};

/// 缩略图管线版本。解码器、色彩策略、缩放或存储格式变化时提升。
/// v0：#44 的 sRGB 管线；v1：#45 的色彩管理管线。
/// 缩小方式（#48）也是版本的一部分：改 `DEFAULT_DOWNSCALE` 即换目录，旧缓存整体作废。
pub(crate) const PIPELINE: &str = pipeline(DEFAULT_DOWNSCALE);

const fn pipeline(downscale: Downscale) -> &'static str {
    match downscale {
        Downscale::LinearLight => "v2",
        Downscale::EncodedValue => "v2-encoded",
    }
}

/// 动态范围变体。首版只有 `sdr`；HDR 显示上线时加 `hdr`，不覆盖 `sdr`。
const SDR: &str = "sdr";

const THUMBS_DIR: &str = "thumbs";

/// 缩略图宽度档位（设备像素）。请求取整到不小于它的最小档位，避免每种列宽各存一份。
/// 图片墙按同一组档位决定何时重新浏览（`src/wall/thumbnailTier.ts`），两边一起改。
const TIERS: [u32; 9] = [128, 192, 256, 384, 512, 768, 1024, 1536, 2048];

pub(super) fn tier(px: u32) -> u32 {
    TIERS
        .iter()
        .copied()
        .find(|&t| t >= px)
        .unwrap_or(TIERS[TIERS.len() - 1])
}

pub(super) fn get(inner: &Inner, image_id: &str, target_px: u32) -> Result<PathBuf, Error> {
    use rusqlite::OptionalExtension;
    let epoch = verified_bytes::epoch();
    let px = requested_grid_tier(target_px);
    let sha: String = inner
        .readers
        .get()
        .prepare_cached("SELECT sha256 FROM image WHERE id=?1")?
        .query_row([image_id], |r| r.get(0))
        .optional()?
        .ok_or(Error::UnknownImage)?;
    let key = (sha, px);
    let remembered = inner
        .readers
        .materialized
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&key)
        .cloned();
    if let Some(proof) = remembered
        && let Ok(bytes) = std::fs::read(&proof.path)
    {
        if let Some(known) = proof.small.as_ref().and_then(std::sync::Weak::upgrade) {
            if known.as_ref() == bytes.as_slice() {
                return Ok(proof.path);
            }
        } else if Sha256::digest(&bytes)[..] == proof.digest {
            if let Some(small) =
                pack(&inner.root).remember_file(&format!("{}-{px}", key.0), &bytes, epoch)
                && let Some(stored) = inner
                    .readers
                    .materialized
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get_mut(&key)
                && stored.digest == proof.digest
            {
                stored.small = Some(small);
            }
            return Ok(proof.path);
        }
    }
    let derivative = cached(inner, image_id, &px.to_string(), px, Some(&key.0))?;
    let digest = Sha256::digest(&derivative.bytes).into();
    let small = pack(&inner.root).remember_file(&derivative.key, &derivative.bytes, epoch);
    let path = derivative.materialize(inner, image_id)?;
    let mut remembered = inner
        .readers
        .materialized
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if remembered.len() >= 256 {
        remembered.clear();
    }
    remembered.insert(
        key,
        PathProof {
            path: path.clone(),
            digest,
            small,
        },
    );
    Ok(path)
}

/// A loose file requested by a path consumer is also a usable copy after it
/// has been compared to the verified pack payload. Recheck its contents on reuse.
pub(super) type Materialized = std::collections::HashMap<(String, u32), PathProof>;

#[derive(Clone)]
pub(super) struct PathProof {
    path: PathBuf,
    digest: [u8; 32],
    small: Option<std::sync::Weak<[u8]>>,
}

fn requested_grid_tier(target_px: u32) -> u32 {
    let px = tier(target_px);
    GRID_TIER.store(px, std::sync::atomic::Ordering::Relaxed);
    px
}

fn pack(root: &Path) -> MediaCachePack {
    MediaCachePack::new(
        root.join(CACHE_DIR)
            .join(THUMBS_DIR)
            .join(PIPELINE)
            .join(SDR)
            .join("pack"),
    )
}

fn valid_sha(sha: &str) -> bool {
    sha.len() == 64 && sha.bytes().all(|b| b.is_ascii_hexdigit())
}

struct Derivative {
    key: String,
    container: render::Container,
    bytes: Vec<u8>,
}

// Serializes publication against permanent deletion, including compatibility files.
static PUBLISH: Mutex<()> = Mutex::new(());

impl Derivative {
    fn into_bytes(self) -> (&'static str, Vec<u8>) {
        (media_type(&self.bytes), self.bytes)
    }

    fn materialize(self, inner: &Inner, image_id: &str) -> Result<PathBuf, Error> {
        let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
        // A still-registered image can use its verified derivative while the source
        // file is offline. A deleted image cannot recreate a compatibility file.
        inner.original_path(image_id)?;
        let path = placeholder_dir(&inner.root, &self.key[..64]).join(format!(
            "{}.{}",
            self.key,
            self.container.extension()
        ));
        if std::fs::read(&path).ok().as_deref() != Some(self.bytes.as_slice()) {
            write_atomic(&path, &self.bytes)?;
        }
        Ok(path)
    }
}

impl crate::session::ImageAccess {
    fn grid(&self, target_px: u32) -> Result<Derivative, Error> {
        let px = requested_grid_tier(target_px);
        cached(
            &self.library().inner,
            &self.image_id,
            &px.to_string(),
            px,
            Some(&self.sha256),
        )
    }

    pub fn thumbnail_bytes(&self, target_px: u32) -> Result<(&'static str, Vec<u8>), Error> {
        Ok(self.grid(target_px)?.into_bytes())
    }

    /// Viewer reads inside WorkspaceSession::read_image. Only consumers needing a real
    /// filesystem path materialize a compatibility file.
    pub fn display_bytes(&self, fit: Option<u32>) -> Result<(&'static str, Vec<u8>), Error> {
        let inner = &self.library().inner;
        let conn = inner.readers.get();
        inner.require_visible(&conn, &self.image_id)?;
        let width: u32 = conn.query_row(
            "SELECT width FROM image WHERE id=?1",
            [&self.image_id],
            |r| r.get(0),
        )?;
        drop(conn);
        if let Some(px) = fit {
            if px == 0 {
                return Err(Error::InvalidDisplaySize);
            }
            if px < width {
                let image = cached(
                    inner,
                    &self.image_id,
                    &px.to_string(),
                    px,
                    Some(&self.sha256),
                )?;
                return Ok(image.into_bytes());
            }
        }
        let (description, sha, path) = colour::get(inner, &self.image_id)?;
        if sha != self.sha256 {
            return Err(Error::SourceChanged);
        }
        if description.needs_sdr_derivative() {
            let image = cached(inner, &self.image_id, "full", u32::MAX, Some(&sha))?;
            return Ok(image.into_bytes());
        }
        let bytes = std::fs::read(&path)?;
        Ok((media_type(&bytes), bytes))
    }

    pub fn thumbnail(&self, target_px: u32) -> Result<PathBuf, Error> {
        self.grid(target_px)?
            .materialize(&self.library().inner, &self.image_id)
    }
}

/// 图片墙最近一次请求的网格缩略图档位（全进程）。导入时按它预先生成网格缩略图（#123），
/// 浏览时不必在滚动中现场生成。档位取决于图片大小与显示缩放，只有界面请求过才知道。
static GRID_TIER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// 还没浏览过时按默认图片大小（240）与 100% 缩放的档位预先生成，与 `src/wall/Wall.tsx` 的
/// `thumbnailPx = density × 1.5 × devicePixelRatio` 一致。
const DEFAULT_GRID_PX: u32 = 360;

/// 导入时预先生成的网格缩略图档位。
pub(super) fn grid_tier() -> u32 {
    match GRID_TIER.load(std::sync::atomic::Ordering::Relaxed) {
        0 => tier(DEFAULT_GRID_PX),
        px => px,
    }
}

/// Publish the derivatives of a committed batch. The writer receives the
/// already encoded buffers; originals and source bindings are committed before here.
pub(super) fn store_imported(
    inner: &Inner,
    placeholders: Vec<PlaceholderRow>,
    grids: Vec<(String, String, u32, Vec<u8>)>,
) {
    if !placeholders.is_empty() {
        let _ = inner
            .writer
            .run(move |conn| insert_placeholders(conn, &placeholders));
    }
    if grids.is_empty() {
        return;
    }
    let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let entries: Vec<_> = grids
        .iter()
        .filter(|(sha, path, _, _)| valid_sha(sha) && inner.root.join(path).is_file())
        .map(|(sha, _, px, bytes)| (format!("{sha}-{px}"), bytes.as_slice()))
        .collect();
    let _ = pack(&inner.root).put_missing(&entries);
}

/// 精确宽度（设备像素，不取档位）的 `sdr` 派生图，供查看器缩小显示（#47）。
pub(super) fn exact(inner: &Inner, image_id: &str, px: u32) -> Result<PathBuf, Error> {
    cached(inner, image_id, &px.to_string(), px, None)?.materialize(inner, image_id)
}

/// 原尺寸（转正后）的 `sdr` 派生图，供不直接显示的原图在 1:1 与放大时使用。
pub(super) fn full_size(inner: &Inner, image_id: &str) -> Result<PathBuf, Error> {
    cached(inner, image_id, "full", u32::MAX, None)?.materialize(inner, image_id)
}

fn packed(inner: &Inner, sha: &str, label: &str) -> Option<Derivative> {
    let key = format!("{sha}-{label}");
    let bytes = inner.readers.thumbnails.get(|| pack(&inner.root), &key)?;
    let container = match media_type(&bytes) {
        "image/png" => render::Container::Png16,
        "image/webp" => render::Container::WebP,
        _ => return None,
    };
    Some(Derivative {
        key,
        container,
        bytes,
    })
}

fn cached(
    inner: &Inner,
    image_id: &str,
    label: &str,
    max_width: u32,
    authorized: Option<&str>,
) -> Result<Derivative, Error> {
    if let Some(sha) = authorized {
        if !valid_sha(sha) {
            return Err(Error::SourceChanged);
        }
        if let Some(image) = packed(inner, sha, label) {
            return Ok(image);
        }
    }
    // Rendering inspects its input. A cold thumbnail needs the registered source
    // and hash, without separately decoding and backfilling a colour description.
    use rusqlite::OptionalExtension;
    let (sha, rel): (String, String) = inner
        .readers
        .get()
        .prepare_cached("SELECT sha256, rel_path FROM image WHERE id=?1")?
        .query_row([image_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or(Error::UnknownImage)?;
    let original = inner.root.join(rel);
    if authorized.is_some_and(|expected| expected != sha) || !valid_sha(&sha) {
        return Err(Error::SourceChanged);
    }
    let flight = placeholder_dir(&inner.root, &sha).join(format!("{sha}-{label}"));
    loop {
        if let Some(image) = packed(inner, &sha, label) {
            return Ok(image);
        }
        let leading = match Flight::lead(&flight) {
            Lead::Leading(leading) => leading,
            Lead::Finished(Some(reason)) => return Err(Error::Undecodable(reason)),
            Lead::Finished(None) => continue,
        };
        if let Some(image) = packed(inner, &sha, label) {
            return Ok(image);
        }
        let bytes = std::fs::read(&original)?;
        let rendered = match render::render_sdr(&bytes, max_width, DEFAULT_DOWNSCALE) {
            Ok(rendered) => rendered,
            Err(reason) => {
                leading.undecodable(reason.clone());
                return Err(Error::Undecodable(reason));
            }
        };
        let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
        if !original.is_file() {
            return Err(Error::SourceChanged);
        }
        let key = format!("{sha}-{label}");
        pack(&inner.root).put(&key, &rendered.bytes, 0, None, &Default::default())?;
        return Ok(Derivative {
            key,
            container: if rendered.mime == "image/png" {
                render::Container::Png16
            } else {
                render::Container::WebP
            },
            bytes: rendered.bytes,
        });
    }
}

/// 正在渲染的缓存文件（全进程）。
static RENDERING_FILES: Mutex<Vec<Arc<Flight>>> = Mutex::new(Vec::new());

/// 一次正在进行的渲染：持有它的线程负责生成 `path`，放开时唤醒等着同一文件的请求。
struct Flight {
    path: PathBuf,
    outcome: Mutex<Outcome>,
    finished: Condvar,
}

#[derive(Default)]
struct Outcome {
    done: bool,
    /// 原图解码失败的原因；其余失败（读写文件）让后来的重新试。
    undecodable: Option<String>,
}

enum Lead {
    /// 由这个线程渲染。
    Leading(Leading),
    /// 别人刚渲染完：缓存已写好，或给出解码失败的原因。
    Finished(Option<String>),
}

/// 由这个线程渲染；放开时（包括失败与 panic）登记撤下并唤醒等待者。
struct Leading(Arc<Flight>);

impl Leading {
    fn undecodable(&self, reason: String) {
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .undecodable = Some(reason);
    }
}

impl Flight {
    /// 没有人在渲染 `path` 时登记由自己渲染；已经有人在渲染时等它结束。
    fn lead(path: &Path) -> Lead {
        let mut flights = RENDERING_FILES.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flight) = flights.iter().find(|f| f.path == path).cloned() {
            drop(flights);
            let mut outcome = flight.outcome.lock().unwrap_or_else(|e| e.into_inner());
            while !outcome.done {
                outcome = flight
                    .finished
                    .wait(outcome)
                    .unwrap_or_else(|e| e.into_inner());
            }
            return Lead::Finished(outcome.undecodable.clone());
        }
        let flight = Arc::new(Flight {
            path: path.to_path_buf(),
            outcome: Mutex::default(),
            finished: Condvar::new(),
        });
        flights.push(flight.clone());
        Lead::Leading(Leading(flight))
    }
}

impl Drop for Leading {
    fn drop(&mut self) {
        RENDERING_FILES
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

/// 占位图长边（像素）。
const PLACEHOLDER_PX: u32 = 32;
const PLACEHOLDER: &str = "p32";

/// 占位图的宽度上限：长边不超过 [`PLACEHOLDER_PX`]，按转正后的尺寸保持比例。
pub(super) fn placeholder_width(width: u32, height: u32) -> u32 {
    if width >= height {
        PLACEHOLDER_PX
    } else {
        ((u64::from(PLACEHOLDER_PX) * u64::from(width) + u64::from(height) / 2)
            / u64::from(height).max(1))
        .max(1) as u32
    }
}

fn placeholder_dir(root: &Path, sha: &str) -> PathBuf {
    root.join(CACHE_DIR)
        .join(THUMBS_DIR)
        .join(PIPELINE)
        .join(SDR)
        .join(&sha[..2])
}

/// 旧版存成文件的占位图；容器随来源分档（`webp` 或 `png`），两种都找。
fn placeholder_file(root: &Path, sha: &str) -> Option<(PathBuf, &'static str)> {
    if sha.len() < 2 {
        return None;
    }
    let dir = placeholder_dir(root, sha);
    [("webp", "image/webp"), ("png", "image/png")]
        .into_iter()
        .map(|(ext, mime)| (dir.join(format!("{sha}-{PLACEHOLDER}.{ext}")), mime))
        .find(|(path, _)| path.is_file())
}

/// 这些原图（按 SHA-256）已生成的占位图，作为 `data:` 地址；还没有的不在结果里。一条查询，只读，
/// 不生成。只认当前管线版本生成的。
pub(super) fn placeholders(
    conn: &rusqlite::Connection,
    shas: &[&str],
) -> Result<std::collections::HashMap<String, String>, Error> {
    use base64::Engine;
    if shas.is_empty() {
        return Ok(Default::default());
    }
    let mut stmt = conn.prepare_cached(
        "SELECT sha256, mime, bytes FROM placeholder
         WHERE pipeline = ?2 AND sha256 IN (SELECT value FROM json_each(?1))",
    )?;
    let wanted = serde_json::to_string(shas).map_err(std::io::Error::other)?;
    let rows = stmt.query_map(rusqlite::params![wanted, PIPELINE], |row| {
        let (sha, mime, bytes): (String, String, Vec<u8>) = (row.get(0)?, row.get(1)?, row.get(2)?);
        let payload = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok((sha, format!("data:{mime};base64,{payload}")))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// 生成占位图要知道的事实：原图位置与转正后的尺寸。只涉及文件，不占用资料库连接。
struct PlaceholderSource {
    sha: String,
    rel_path: String,
    width: u32,
    height: u32,
}

/// 一行要写进 `placeholder` 表的占位图：SHA-256、内容类型、字节。
type PlaceholderRow = (String, &'static str, Vec<u8>);

/// 与缩略图同一管线（ADR-0005）：同样的色彩声明规则、f32 预乘缩放与按来源分档的无损容器。
/// 之前存成文件的直接读进来，第二个值是读进来后要删掉的文件。
fn load_placeholder(
    root: &Path,
    source: &PlaceholderSource,
) -> Result<(PlaceholderRow, Option<PathBuf>), Error> {
    if let Some((path, mime)) = placeholder_file(root, &source.sha)
        && let Ok(bytes) = std::fs::read(&path)
    {
        return Ok(((source.sha.clone(), mime, bytes), Some(path)));
    }
    let bytes = std::fs::read(root.join(&source.rel_path))?;
    let max_width = placeholder_width(source.width, source.height);
    let rendered =
        render::render_sdr(&bytes, max_width, DEFAULT_DOWNSCALE).map_err(Error::Undecodable)?;
    Ok(((source.sha.clone(), rendered.mime, rendered.bytes), None))
}

/// 写进 `placeholder` 表，已有的（包括旧管线版本的）换掉。占位图是可重建的缓存，这个事务不等
/// 落盘（WAL 下 `synchronous=NORMAL`）：断电时最多丢掉最近几张，下次打开资料库补齐；导入每张图
/// 也就不多一次刷盘。
fn insert_placeholders(
    conn: &mut rusqlite::Connection,
    rows: &[PlaceholderRow],
) -> Result<(), Error> {
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    let written = (|| {
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "INSERT INTO placeholder (sha256, pipeline, mime, bytes) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (sha256) DO UPDATE SET pipeline = excluded.pipeline,
                     mime = excluded.mime, bytes = excluded.bytes",
            )?;
            for (sha, mime, bytes) in rows {
                stmt.execute(rusqlite::params![sha, PIPELINE, mime, bytes])?;
            }
        }
        tx.commit()
    })();
    conn.pragma_update(None, "synchronous", "FULL")?;
    Ok(written?)
}

#[path = "thumbnail/fill.rs"]
mod fill;
pub(super) use fill::fill_placeholders;

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), Error> {
    std::fs::create_dir_all(path.parent().expect("缓存路径有父目录"))?;
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4().simple()));
    let written = std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(written?)
}

/// 删除一个原文件（按 SHA-256）的全部缩略图与派生图（永久删除后）。失败只影响磁盘占用。
pub(super) fn remove_for(root: &Path, sha: &str) {
    if !valid_sha(sha) {
        return;
    }
    let _ = cleanup::remove(root, sha);
}

#[path = "thumbnail/cleanup.rs"]
mod cleanup;

/// 删除其他管线版本的缩略图目录。在后台线程里调用；失败只影响磁盘占用。
pub(super) fn remove_stale(root: &Path) {
    let _ = pack(root).recover();
    cleanup::retry(root);
    let Ok(entries) = std::fs::read_dir(root.join(CACHE_DIR).join(THUMBS_DIR)) else {
        return;
    };
    for entry in entries.flatten() {
        if matches!(
            entry.file_name().to_str(),
            Some("v0" | "v1" | "v1-encoded" | "v2" | "v2-encoded")
        ) && entry.file_name() != PIPELINE
        {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
#[path = "thumbnail/tests.rs"]
mod tests;
