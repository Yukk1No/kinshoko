//! Prepare image formats before acquiring visibility authority or opening the OS clipboard.
//! The irreversible commit starts when Windows clears the previous contents.
//! Failures are shell rejections (#836): only the error data goes to the interface.

use std::sync::Mutex;

use image::RgbaImage;
use kinshoko_core::error_projection::ErrorKind;
use tauri::AppHandle;

use crate::command_error::CommandError;
use crate::sync::lock;

fn clipboard_sequence() -> Option<u32> {
    #[cfg(windows)]
    {
        clipboard_win::seq_num().map(|n| n.get())
    }
    #[cfg(not(windows))]
    {
        // arboard has no sequence number. Only compare local generations here.
        Some(0)
    }
}

pub(super) struct CopyRequest<'a> {
    latest: &'a Mutex<u64>,
    generation: u64,
    sequence: Option<u32>,
}

impl<'a> CopyRequest<'a> {
    pub(super) fn begin() -> CopyRequest<'static> {
        static LATEST: Mutex<u64> = Mutex::new(0);
        CopyRequest::start(&LATEST, clipboard_sequence)
    }

    fn start(latest: &'a Mutex<u64>, read_sequence: impl FnOnce() -> Option<u32>) -> Self {
        let mut generation = lock(latest);
        *generation += 1;
        Self {
            latest,
            generation: *generation,
            sequence: read_sequence(),
        }
    }

    fn write_if_current(
        self,
        read_sequence: impl FnOnce() -> Option<u32>,
        write: impl FnOnce() -> Result<(), CommandError>,
    ) -> Result<(), CommandError> {
        let Self {
            latest,
            generation,
            sequence,
        } = self;
        // Serialize registration with the final write only. A newer request must
        // not snapshot an intermediate sequence between PNG and DIBV5.
        let current = lock(latest);
        if generation != *current || sequence.is_none() || sequence != read_sequence() {
            let reason = "Clipboard changed or copy was superseded";
            return Err(CommandError::new(
                ErrorKind::ClipboardWriteFailed {
                    detail: reason.into(),
                },
                reason,
            ));
        }
        write()
    }
}

pub(super) struct PreparedImage {
    #[cfg(windows)]
    png: Vec<u8>,
    #[cfg(windows)]
    dibv5: Vec<u8>,
    #[cfg(not(windows))]
    image: RgbaImage,
}

impl PreparedImage {
    pub(super) fn prepare(image: &RgbaImage) -> Result<Self, CommandError> {
        #[cfg(debug_assertions)]
        let started = std::time::Instant::now();
        if image.width() == 0 || image.height() == 0 {
            return Err(CommandError::new(
                ErrorKind::CopiedImageEmpty,
                "复制的图片是空的",
            ));
        }
        #[cfg(debug_assertions)]
        eprintln!(
            "clipboard.prepare.begin at={} size={}x{}",
            now_ms(),
            image.width(),
            image.height()
        );
        #[cfg(windows)]
        let prepared = {
            use image::{ExtendedColorType, ImageEncoder, codecs::png::PngEncoder};
            let dibv5 = dibv5(image)?;
            let mut png = Vec::new();
            PngEncoder::new(&mut png)
                .write_image(
                    image.as_raw(),
                    image.width(),
                    image.height(),
                    ExtendedColorType::Rgba8,
                )
                .map_err(|error| {
                    CommandError::new(
                        ErrorKind::CopyPrepareFailed {
                            detail: error.to_string(),
                        },
                        format!("无法准备复制的图片：{error}"),
                    )
                })?;
            Self { png, dibv5 }
        };
        #[cfg(not(windows))]
        let prepared = Self {
            image: image.clone(),
        };
        #[cfg(debug_assertions)]
        eprintln!(
            "clipboard.prepare.end at={} ms={} size={}x{}",
            now_ms(),
            started.elapsed().as_millis(),
            image.width(),
            image.height()
        );
        Ok(prepared)
    }

    /// Caller has revalidated its authority and holds the final visibility permit.
    /// Encoding and pixel conversion have finished. Opening failure preserves the old contents.
    /// After the first OS set starts, Windows has no transaction to roll back both formats.
    pub(super) fn commit_for(
        self,
        app: &AppHandle,
        request: CopyRequest<'_>,
    ) -> Result<(), CommandError> {
        #[cfg(debug_assertions)]
        let started = std::time::Instant::now();
        #[cfg(debug_assertions)]
        eprintln!("clipboard.commit.begin at={}", now_ms());
        #[cfg(windows)]
        {
            use tauri::Manager;
            let window = app
                .get_webview_window("main")
                .or_else(|| app.webview_windows().into_values().next())
                .ok_or_else(|| {
                    CommandError::new(ErrorKind::ClipboardNoWindow, "没有可用于复制的程序窗口")
                })?;
            let owner = window.hwnd().map_err(|error| {
                CommandError::new(
                    ErrorKind::ClipboardOpenFailed {
                        detail: error.to_string(),
                    },
                    format!("无法打开剪贴板：{error}"),
                )
            })?;
            let png_format = clipboard_win::register_format("PNG").ok_or_else(|| {
                CommandError::new(
                    ErrorKind::ClipboardFormatUnavailable,
                    "无法登记图片剪贴板格式",
                )
            })?;
            let _clipboard =
                clipboard_win::Clipboard::new_attempts_for(owner.0, 10).map_err(|error| {
                    CommandError::new(
                        ErrorKind::ClipboardOpenFailed {
                            detail: error.to_string(),
                        },
                        format!("无法打开剪贴板：{error}"),
                    )
                })?;
            request.write_if_current(clipboard_sequence, || {
                // set allocates and copies the first payload BEFORE clearing. Keep PNG first,
                // as in arboard: consumers may select the first available format.
                clipboard_win::raw::set(png_format.get(), &self.png).map_err(|error| {
                    CommandError::new(
                        ErrorKind::ClipboardWriteFailed {
                            detail: error.to_string(),
                        },
                        format!("无法写入剪贴板：{error}"),
                    )
                })?;
                clipboard_win::raw::set_without_clear(clipboard_win::formats::CF_DIBV5, &self.dibv5)
                    .map_err(|error| {
                        CommandError::new(
                            ErrorKind::ClipboardPartlyWritten {
                                detail: error.to_string(),
                            },
                            format!("图片已复制，但部分程序可能无法粘贴：{error}"),
                        )
                    })
            })?;
        }
        #[cfg(not(windows))]
        {
            let _ = app;
            request.write_if_current(clipboard_sequence, || {
                arboard::Clipboard::new()
                    .and_then(|mut clipboard| {
                        clipboard.set_image(arboard::ImageData {
                            width: self.image.width() as usize,
                            height: self.image.height() as usize,
                            bytes: self.image.as_raw().into(),
                        })
                    })
                    .map_err(|error| {
                        CommandError::new(
                            ErrorKind::ClipboardWriteFailed {
                                detail: error.to_string(),
                            },
                            format!("无法写入剪贴板：{error}"),
                        )
                    })
            })?;
        }
        #[cfg(debug_assertions)]
        eprintln!(
            "clipboard.commit.end at={} ms={}",
            now_ms(),
            started.elapsed().as_millis()
        );
        Ok(())
    }
}

#[cfg(debug_assertions)]
fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[cfg(windows)]
fn too_large() -> CommandError {
    CommandError::new(ErrorKind::CopiedImageTooLarge, "复制的图片太大")
}

#[cfg(windows)]
fn dibv5(image: &RgbaImage) -> Result<Vec<u8>, CommandError> {
    const HEADER: usize = 124;
    let width = i32::try_from(image.width())
        .map_err(|_| CommandError::new(ErrorKind::CopiedImageTooWide, "复制的图片太宽"))?;
    let height = i32::try_from(image.height())
        .map_err(|_| CommandError::new(ErrorKind::CopiedImageTooTall, "复制的图片太高"))?;
    let byte_count = u32::try_from(image.as_raw().len()).map_err(|_| too_large())?;
    let length = HEADER
        .checked_add(byte_count as usize)
        .ok_or_else(too_large)?;
    let mut bytes = Vec::new();
    bytes.try_reserve_exact(length).map_err(|_| {
        CommandError::new(ErrorKind::CopiedImageNoMemory, "无法为复制的图片分配内存")
    })?;
    bytes.resize(length, 0);
    // BITMAPV5HEADER, little-endian, 32-bit BI_BITFIELDS, sRGB, straight alpha.
    // Positive height and bottom-up BGRA preserve interoperability with older consumers.
    // https://learn.microsoft.com/en-us/windows/win32/api/wingdi/ns-wingdi-bitmapv5header
    for (offset, value) in [
        (0, HEADER as u32),
        (4, width as u32),
        (8, height as u32),
        (16, 3),
        (20, byte_count),
        (40, 0x00ff_0000),
        (44, 0x0000_ff00),
        (48, 0x0000_00ff),
        (52, 0xff00_0000),
        (56, 0x7352_4742),
        (108, 4),
    ] {
        bytes[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
    }
    bytes[12..14].copy_from_slice(&1_u16.to_le_bytes());
    bytes[14..16].copy_from_slice(&32_u16.to_le_bytes());
    let row_bytes = image.width() as usize * 4;
    for (to, from) in bytes[HEADER..]
        .chunks_exact_mut(row_bytes)
        .zip(image.as_raw().rchunks_exact(row_bytes))
    {
        for (to, from) in to
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .zip(from.as_chunks::<4>().0)
        {
            to.copy_from_slice(&[from[2], from[1], from[0], from[3]]);
        }
    }
    Ok(bytes)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn both_formats_carry_srgb_pixels_from_a_calibrated_display() {
        let shot = kinshoko_core::desktop::Screenshot {
            image: RgbaImage::from_pixel(2, 1, image::Rgba([160, 80, 40, 123])),
            icc: Some(kinshoko_core::fidelity::pin_gate::calibrated_display_icc()),
        };
        let original = shot.image.clone();
        let image = shot.into_srgb().unwrap();
        assert_ne!(image, original);
        let prepared = PreparedImage::prepare(&image).unwrap();
        assert_eq!(
            image::load_from_memory(&prepared.png).unwrap().into_rgba8(),
            image
        );
        let [r, g, b, a] = image.get_pixel(0, 0).0;
        assert_eq!(&prepared.dibv5[124..], &[b, g, r, a, b, g, r, a]);
        assert_eq!(a, 123);
    }

    #[test]
    fn prepared_formats_keep_transparent_rgb_alpha_and_bottom_up_orientation() {
        let image = RgbaImage::from_fn(3, 2, |x, y| {
            image::Rgba([
                (x * 30 + y) as u8,
                (y * 40 + x) as u8,
                91,
                [0, 80, 255][x as usize],
            ])
        });
        let prepared = PreparedImage::prepare(&image).unwrap();
        assert_eq!(
            image::load_from_memory(&prepared.png).unwrap().to_rgba8(),
            image
        );
        // An independent BMP decoder consumes the public DIBV5 bytes; no OS clipboard is touched.
        let file_size = u32::try_from(prepared.dibv5.len() + 14).unwrap();
        let mut bmp = b"BM".to_vec();
        bmp.extend_from_slice(&file_size.to_le_bytes());
        bmp.extend_from_slice(&[0; 4]);
        bmp.extend_from_slice(&(14_u32 + 124).to_le_bytes());
        bmp.extend_from_slice(&prepared.dibv5);
        assert_eq!(
            image::load_from_memory_with_format(&bmp, image::ImageFormat::Bmp)
                .unwrap()
                .to_rgba8(),
            image
        );
    }
}

#[cfg(test)]
mod request_tests {
    use super::*;

    #[test]
    fn history_copy_registers_before_loading_the_capture() {
        let source = include_str!("mod.rs")
            .split_once("async fn copy_capture(")
            .unwrap()
            .1;
        let (before, worker) = source.split_once("blocking::command").unwrap();
        assert!(before.contains("CopyRequest::begin()"));
        assert!(worker.contains("copy_capture_image(&app, &id, request)"));
        assert!(include_str!("pins/commands.rs").contains("commit_for(app, request)"));
    }

    #[test]
    fn capture_pin_forwards_the_menu_request_through_conversion() {
        let menu = include_str!("pins/menu_actions.rs");
        assert!(menu.contains("copy_capture_image(&app, &capture_id, request)"));
        assert!(menu.contains("copy_to_clipboard(app, &image, request)"));
    }

    #[test]
    fn confirmed_selection_registers_only_copy_before_dispatch() {
        let finish = include_str!("capture/finish.rs");
        let (before, worker) = finish.split_once("blocking::command").unwrap();
        assert!(before.contains("matches!(action, CaptureAction::Copy).then(CopyRequest::begin)"));
        assert!(worker.contains(".commit_for("));
    }

    #[test]
    fn pending_history_pin_and_selection_cannot_replace_new_clipboard_contents() {
        let latest = Mutex::new(0);
        let history = CopyRequest::start(&latest, || Some(42));
        let pin = CopyRequest::start(&latest, || Some(42));
        let selection = CopyRequest::start(&latest, || Some(42));
        // Even before the selection writes, neither earlier worker may commit.
        for pending in [pin, history] {
            assert!(
                pending
                    .write_if_current(|| Some(42), || panic!("stale capture"))
                    .is_err()
            );
        }
        // Another application copies text while the selection is being encoded.
        assert!(
            selection
                .write_if_current(|| Some(43), || panic!("text overwritten"))
                .is_err()
        );
    }

    #[test]
    fn late_copy_cannot_overwrite_a_newer_request_even_with_the_same_sequence() {
        let latest = Mutex::new(0);
        let first = CopyRequest::start(&latest, || Some(42));
        let second = CopyRequest::start(&latest, || Some(42));
        let mut writes = Vec::new();
        second
            .write_if_current(
                || Some(42),
                || {
                    writes.push("second");
                    Ok(())
                },
            )
            .unwrap();
        let result = first.write_if_current(
            || Some(42),
            || {
                writes.push("first");
                Ok(())
            },
        );
        assert!(result.is_err());
        assert_eq!(writes, ["second"]);
    }

    #[test]
    fn changed_or_unavailable_clipboard_sequence_never_starts_the_write() {
        let latest = Mutex::new(0);
        for (before, locked) in [(Some(42), Some(43)), (Some(42), None), (None, None)] {
            let request = CopyRequest::start(&latest, || before);
            let result = request.write_if_current(|| locked, || panic!("clipboard cleared"));
            assert!(matches!(
                result.unwrap_err().kind(),
                ErrorKind::ClipboardWriteFailed { .. }
            ));
        }
    }
}

#[cfg(test)]
mod error_tests {
    use super::*;

    /// 空图在准备时就拒绝（还没碰剪贴板），代码与运行日志原文保持 #836 前的样子。
    #[test]
    fn an_empty_image_is_rejected_before_the_clipboard_opens() {
        let Err(error) = PreparedImage::prepare(&RgbaImage::new(0, 0)) else {
            panic!("空图不该准备好");
        };
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "code": "copiedImageEmpty" })
        );
        assert_eq!(error.to_string(), "复制的图片是空的");
    }
}
