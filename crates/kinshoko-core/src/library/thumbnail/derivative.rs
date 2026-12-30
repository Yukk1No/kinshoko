//! 网格、查看器与原尺寸派生图的读取、渲染与并发合并。

use super::*;
use crate::fidelity::budget::BudgetPermit;
use crate::palette_cache::PaletteKey;
use std::io::Read;

/// 核对过内容的原图字节，连同它占用的读入预算；用完就放下。
pub(crate) struct VerifiedSource {
    bytes: Vec<u8>,
    key: PaletteKey,
    _input: BudgetPermit,
}

impl VerifiedSource {
    pub(crate) fn key(&self) -> PaletteKey {
        self.key
    }

    pub(crate) fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}

pub(super) fn read_source(path: &Path, sha: &str) -> Result<VerifiedSource, Error> {
    let mut file = std::fs::File::open(path)?;
    let size = file.metadata()?.len();
    let input = INPUT_BUDGET
        .acquire(size, None)
        .expect("uncancellable read");
    // An external editor can grow the file while we queue. Never read beyond the reservation.
    let mut bytes = Vec::new();
    let capacity = usize::try_from(size).map_err(std::io::Error::other)?;
    bytes
        .try_reserve_exact(capacity)
        .map_err(std::io::Error::other)?;
    file.by_ref().take(size).read_to_end(&mut bytes)?;
    if bytes.len() != capacity || file.read(&mut [0])? != 0 {
        return Err(Error::SourceChanged);
    }
    let key = PaletteKey::digest(&bytes);
    if Some(key) != PaletteKey::from_sha256(sha) {
        return Err(Error::SourceChanged);
    }
    Ok(VerifiedSource {
        key,
        bytes,
        _input: input,
    })
}

pub(in crate::library) fn full_bytes(
    inner: &Inner,
    image_id: &str,
    expected: Option<&str>,
) -> Result<(&'static str, Vec<u8>), Error> {
    let (description, sha, path) = colour::get(inner, image_id)?;
    if expected.is_some_and(|expected| expected != sha) {
        return Err(Error::SourceChanged);
    }
    if description.needs_sdr_derivative() {
        return Ok(cached(inner, image_id, "full", u32::MAX, Some(&sha))?.into_bytes());
    }
    let bytes = read_source(&path, &sha)?.bytes;
    Ok((media_type(&bytes), bytes))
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
        full_bytes(inner, &self.image_id, Some(&self.sha256))
    }

    /// 登记的原图字节，不是派生图；在 [`crate::WorkspaceSession::read_image`] 里读。文件与登记的
    /// 内容不符时是 [`Error::SourceChanged`]。
    pub(crate) fn original(&self) -> Result<VerifiedSource, Error> {
        let path = self.library().original_path(&self.image_id)?;
        read_source(&path, &self.sha256).map_err(|error| match error {
            Error::Io(e) if e.kind() == std::io::ErrorKind::NotFound => {
                Error::OriginalMissing(path)
            }
            error => error,
        })
    }
}

pub(super) fn requested_grid_tier(target_px: u32) -> u32 {
    let px = tier(target_px);
    GRID_TIER.store(px, std::sync::atomic::Ordering::Relaxed);
    px
}

/// 图片墙最近一次请求的网格缩略图档位（全进程）。导入时按它预先生成网格缩略图（#123），
/// 浏览时不必在滚动中现场生成。档位取决于图片大小与显示缩放，只有界面请求过才知道。
static GRID_TIER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// 还没浏览过时按默认图片大小（240）与 100% 缩放的档位预先生成，与 `src/wall/Wall.tsx` 的
/// `thumbnailPx = density × 1.5 × devicePixelRatio` 一致。
const DEFAULT_GRID_PX: u32 = 360;

/// 导入时预先生成的网格缩略图档位。
pub(in crate::library) fn grid_tier() -> u32 {
    match GRID_TIER.load(std::sync::atomic::Ordering::Relaxed) {
        0 => tier(DEFAULT_GRID_PX),
        px => px,
    }
}

/// Publish the derivatives of a committed batch. The writer receives the
/// already encoded buffers; originals and source bindings are committed before here.
pub(in crate::library) fn store_imported(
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
pub(in crate::library) fn exact(inner: &Inner, image_id: &str, px: u32) -> Result<PathBuf, Error> {
    cached(inner, image_id, &px.to_string(), px, None)?.materialize(inner, image_id)
}

/// 原尺寸（转正后）的 `sdr` 派生图，供不直接显示的原图在 1:1 与放大时使用。
pub(in crate::library) fn full_size(inner: &Inner, image_id: &str) -> Result<PathBuf, Error> {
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

pub(super) fn cached(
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
        let leading = match RENDERING.lead(&flight) {
            Lead::Leading(leading) => leading,
            Lead::Finished(Some(reason)) => return Err(Error::Undecodable(reason)),
            Lead::Finished(None) => continue,
        };
        if let Some(image) = packed(inner, &sha, label) {
            return Ok(image);
        }
        let rendered = {
            let source = read_source(&original, &sha)?;
            render::render_sdr(&source.bytes, max_width, DEFAULT_DOWNSCALE)
        };
        let rendered = match rendered {
            Ok(rendered) => rendered,
            Err(reason) => {
                leading.finish(reason.clone());
                return Err(Error::Undecodable(reason));
            }
        };
        let _publication = PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
        if !original.is_file() {
            return Err(Error::SourceChanged);
        }
        let key = format!("{sha}-{label}");
        let stored = pack(&inner.root).put(&key, &rendered.bytes, 0, None, &Default::default());
        drop(_publication);
        if let Err(error) = stored {
            if !original.is_file() {
                return Err(Error::SourceChanged);
            }
            warn_cache_write(&error);
        }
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

/// 正在渲染的缓存文件（全进程）。交出的是原图解码失败的原因；渲染好的从缓存读，其余失败（读写文件）
/// 让后来的重新试。
static RENDERING: SingleFlight<String> = SingleFlight::new();

fn warn_cache_write(error: &std::io::Error) {
    use std::time::{Duration, Instant};

    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if last.is_some_and(|at| at.elapsed() < Duration::from_secs(60)) {
        return;
    }
    *last = Some(Instant::now());
    drop(last);
    // 不上界面：运行日志只记录缓存写入失败的类别，不包含原图或缓存路径。
    crate::diagnostics::warn("缩略图缓存写入失败，使用已渲染的图片", error.kind());
}

#[cfg(test)]
#[test]
fn palette_reuses_the_verified_digest_and_rejects_a_different_target() {
    use crate::palette_cache::{PaletteKey, PrepareError, PreparedPalette};
    let file = tempfile::NamedTempFile::new().unwrap();
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(2, 3)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .unwrap();
    let bytes = bytes.into_inner();
    std::fs::write(file.path(), &bytes).unwrap();
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let key = PaletteKey::from_sha256(&sha).unwrap();
    let source = read_source(file.path(), &sha).unwrap();
    PreparedPalette::verified(key, &source).unwrap();
    let other = PaletteKey::from_sha256(&"0".repeat(64)).unwrap();
    assert!(matches!(
        PreparedPalette::verified(other, &source),
        Err(PrepareError::IdentityMismatch)
    ));
    assert_eq!(crate::palette_cache::SOURCE_HASHES.get(), 1);
    PreparedPalette::extract(key, &bytes).unwrap();
    assert_eq!(crate::palette_cache::SOURCE_HASHES.get(), 2);
}
