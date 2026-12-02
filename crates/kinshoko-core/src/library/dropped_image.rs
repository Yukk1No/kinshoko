use std::fmt;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Why browser-provided image bytes could not be staged. `Display` is the run-log text.
#[derive(Debug)]
pub enum DroppedImageError {
    Empty,
    /// The format sniffer or the decoder rejected the bytes, with its own message.
    Decode(String),
    Unsupported,
    Io(std::io::Error),
}

impl fmt::Display for DroppedImageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DroppedImageError::Empty => f.write_str("Empty file"),
            DroppedImageError::Decode(detail) => f.write_str(detail),
            DroppedImageError::Unsupported => f.write_str("Unsupported dropped image format"),
            DroppedImageError::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for DroppedImageError {}

/// Stage browser-provided image bytes for the ordinary import dialog.
pub fn stage_dropped_image(
    dir: &Path,
    name: &str,
    bytes: &[u8],
) -> Result<PathBuf, DroppedImageError> {
    if bytes.is_empty() {
        return Err(DroppedImageError::Empty);
    }
    let image = crate::fidelity::inspect::inspect(bytes)
        .map_err(DroppedImageError::Decode)?
        .ok_or(DroppedImageError::Unsupported)?;
    image::load_from_memory_with_format(bytes, image.format)
        .map_err(|e| DroppedImageError::Decode(e.to_string()))?;
    let extension = match image.format {
        image::ImageFormat::Jpeg => "jpg",
        image::ImageFormat::Png => "png",
        image::ImageFormat::Gif => "gif",
        image::ImageFormat::WebP => "webp",
        _ => {
            return Err(DroppedImageError::Unsupported);
        }
    };
    let name = safe_stem(name);
    std::fs::create_dir_all(dir).map_err(DroppedImageError::Io)?;
    super::forget_staged_clipboard_images(dir);
    for attempt in 0u64.. {
        let suffix = if attempt == 0 {
            String::new()
        } else {
            format!("-{attempt}")
        };
        let path = dir.join(format!("{name}{suffix}.{extension}"));
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(DroppedImageError::Io(e)),
        };
        if let Err(error) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            drop(file);
            let _ = std::fs::remove_file(&path);
            return Err(DroppedImageError::Io(error));
        }
        return Ok(path);
    }
    unreachable!()
}

fn safe_stem(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let stem = leaf.rsplit_once('.').map_or(leaf, |(stem, _)| stem);
    let clean: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .scan(0, |bytes, c| {
            *bytes += c.len_utf8();
            (*bytes <= 160).then_some(c)
        })
        .collect();
    let clean = clean.trim_matches([' ', '.']);
    let device = clean
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            device.strip_prefix(prefix).is_some_and(|n| {
                matches!(
                    n,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        });
    if clean.is_empty() {
        "image".into()
    } else if reserved {
        format!("_{clean}")
    } else {
        clean.into()
    }
}
