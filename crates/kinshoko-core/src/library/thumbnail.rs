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
use std::sync::Mutex;

use super::{
    CACHE_DIR, Error, Inner, colour,
    media_cache_pack::{MediaCachePack, media_type, verified_bytes},
};
use crate::fidelity::{DEFAULT_DOWNSCALE, render, thumbnail_pipeline, thumbnail_tier};
use crate::single_flight::{Lead, SingleFlight};

/// 缩略图管线版本：共享常量的说明见 `fidelity`。管线变化时旧目录整体作废。
pub(crate) const PIPELINE: &str = thumbnail_pipeline(DEFAULT_DOWNSCALE);

/// 动态范围变体。首版只有 `sdr`；HDR 显示上线时加 `hdr`，不覆盖 `sdr`。
const SDR: &str = "sdr";

const THUMBS_DIR: &str = "thumbs";

// Compressed originals stay resident while waiting for the separate pixel decode budget.
static INPUT_BUDGET: crate::fidelity::budget::MemoryBudget =
    crate::fidelity::budget::MemoryBudget::new(256 * 1024 * 1024);

pub(super) fn tier(px: u32) -> u32 {
    thumbnail_tier(px)
}

pub(super) fn get(inner: &Inner, image_id: &str, target_px: u32) -> Result<PathBuf, Error> {
    use rusqlite::OptionalExtension;
    let epoch = verified_bytes::epoch();
    let px = derivative::requested_grid_tier(target_px);
    let sha: String = inner
        .readers
        .get()
        .prepare_cached("SELECT sha256 FROM image WHERE id=?1")?
        .query_row([image_id], |r| r.get(0))
        .optional()?
        .ok_or(Error::UnknownImage)?;
    let key = (sha, px);
    let cache = || {
        inner
            .readers
            .materialized
            .lock()
            .unwrap_or_else(|e| e.into_inner())
    };
    let remembered = cache().get(&key).cloned();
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
                && let Some(stored) = cache().get_mut(&key)
                && stored.digest == proof.digest
            {
                stored.small = Some(small);
            }
            return Ok(proof.path);
        }
    }
    let derivative = derivative::cached(inner, image_id, &px.to_string(), px, Some(&key.0))?;
    let digest = Sha256::digest(&derivative.bytes).into();
    let small = pack(&inner.root).remember_file(&derivative.key, &derivative.bytes, epoch);
    let path = derivative.materialize(inner, image_id)?;
    let mut remembered = cache();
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

fn pipeline_dir(root: &Path) -> PathBuf {
    root.join(CACHE_DIR).join(THUMBS_DIR).join(PIPELINE)
}

pub(super) fn pack(root: &Path) -> MediaCachePack {
    MediaCachePack::new(pipeline_dir(root).join(SDR).join("pack"))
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

#[path = "thumbnail/derivative.rs"]
mod derivative;
pub(crate) use derivative::VerifiedSource;
pub(super) use derivative::{exact, full_bytes, full_size, grid_tier, store_imported};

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
    pipeline_dir(root).join(SDR).join(&sha[..2])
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
        let mime = row.get_ref(1)?.as_str()?;
        let bytes = row.get_ref(2)?.as_blob()?;
        let mut url = format!("data:{mime};base64,");
        base64::engine::general_purpose::STANDARD.encode_string(bytes, &mut url);
        Ok((row.get(0)?, url))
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

fn valid_placeholder(bytes: &[u8]) -> bool {
    let Ok(mut reader) = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()
    else {
        return false;
    };
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(PLACEHOLDER_PX);
    limits.max_image_height = Some(PLACEHOLDER_PX);
    reader.limits(limits);
    reader.decode().is_ok()
}

/// 与缩略图同一管线（ADR-0005）：同样的色彩声明规则、f32 预乘缩放与按来源分档的无损容器。
/// 之前存成文件的直接读进来，第二个值是读进来后要删掉的文件。
fn load_placeholder(
    root: &Path,
    source: &PlaceholderSource,
) -> Result<(PlaceholderRow, Option<PathBuf>), Error> {
    if valid_sha(&source.sha) {
        let dir = placeholder_dir(root, &source.sha);
        for (ext, mime) in [("webp", "image/webp"), ("png", "image/png")] {
            let path = dir.join(format!("{}-{PLACEHOLDER}.{ext}", source.sha));
            if let Ok(bytes) = std::fs::read(&path)
                && media_type(&bytes) == mime
                && valid_placeholder(&bytes)
            {
                return Ok(((source.sha.clone(), mime, bytes), Some(path)));
            }
        }
    }
    let original = derivative::read_source(&root.join(&source.rel_path), &source.sha)?;
    let max_width = placeholder_width(source.width, source.height);
    let rendered = render::render_sdr(original.bytes(), max_width, DEFAULT_DOWNSCALE)
        .map_err(Error::Undecodable)?;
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
                // A permanent delete may have committed while the batch was rendering.
                "INSERT INTO placeholder (sha256, pipeline, mime, bytes)
                 SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM image WHERE sha256 = ?1)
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
    cleanup::remove(root, [sha]);
}

pub(super) fn remove_many(root: &Path, shas: &[String]) {
    if !shas.is_empty() {
        cleanup::remove(root, shas.iter().map(String::as_str));
    }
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
