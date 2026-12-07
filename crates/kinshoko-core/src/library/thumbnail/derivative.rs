//! 网格、查看器与原尺寸派生图的读取、渲染与并发合并。

use super::*;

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
