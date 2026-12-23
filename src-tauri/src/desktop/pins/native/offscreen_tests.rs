//! 资料库钉图 100% 时与原图逐像素一致（sRGB 图、sRGB 显示器，#284）：走应用里真正的一条路——
//! 派生图 → `pin_colour` 转线性 → 上传 → 按显示器配置文件建查找表 → [`draw_of`] → 离屏画。
//! 要 GPU 适配器（没有显卡时是 WARP）。

use image::{ImageEncoder, RgbaImage};
use kinshoko_core::desktop::pin_colour::{self, PinLut};
use kinshoko_core::desktop::{PinContent, Placement, SavedPin, ScreenRect, pin_area};
use pin_render::{LutData, Pixels, Renderer};
use pin_shell::PinId;

use super::caption::{Caption, Painter};
use super::draw::draw_of;
use super::port::DrawJob;

/// Windows 自带的 sRGB 显示器配置文件（“sRGB 显示器”就是装着它的显示器）。
const WINDOWS_SRGB: &str = r"C:\Windows\System32\spool\drivers\color\sRGB Color Space Profile.icm";

/// 硬边、细线、逐像素噪声与平滑过渡都有的确定性测试图（不透明）。
fn test_image(w: u32, h: u32) -> RgbaImage {
    let mut state = 0x9e37_79b9_u32;
    RgbaImage::from_fn(w, h, |x, y| {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        let noise = (state & 0xff) as u8;
        match (x / 40 + y / 40) % 3 {
            0 => image::Rgba([(x * 255 / w) as u8, (y * 255 / h) as u8, noise, 255]),
            1 => image::Rgba([noise, 255 - noise, (x % 2 * 255) as u8, 255]),
            _ => image::Rgba([(x ^ y) as u8, noise / 2, 200, 255]),
        }
    })
}

fn png(image: &RgbaImage) -> Vec<u8> {
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            image::ExtendedColorType::Rgba8,
        )
        .unwrap();
    out
}

#[test]
fn a_library_pin_at_100_percent_is_the_original_pixel_for_pixel() {
    let display = std::fs::read(WINDOWS_SRGB).ok();
    if display.is_none() {
        eprintln!("没有 {WINDOWS_SRGB}，只按没有配置文件（sRGB）的显示器测");
    }
    let source = test_image(301, 207);
    let r = Renderer::new().expect("要有 GPU 适配器（或后备适配器）");
    let pixels = pin_colour::derivative(&png(&source)).unwrap();
    let image = r
        .upload(Pixels {
            width: pixels.width,
            height: pixels.height,
            rgba: &pixels.rgba,
        })
        .unwrap();
    let lut = match pin_colour::lut(None, display.as_deref()).unwrap() {
        PinLut::Identity => r.lut(LutData::Identity),
        PinLut::Table {
            clut,
            curve,
            linear,
        } => r.lut(LutData::Table {
            clut: &clut,
            curve: &curve,
            linear,
        }),
    }
    .unwrap();
    let pin = SavedPin {
        id: "p".into(),
        content: PinContent::Reference {
            library_id: "l".into(),
            image_id: "i".into(),
            source_width: 301,
            source_height: 207,
        },
        crop: None,
        width: 301,
        height: 207,
        placement: Placement {
            x: -40,
            y: 900,
            ..Placement::default()
        },
        opacity: 1.0,
        locked: false,
        grayscale: false,
        member: None,
    };
    let content = pin.rect();
    let window = pin_area(content);
    let job = DrawJob {
        pin: PinId(1),
        slot: 0,
        window,
        content,
        state: pin,
        display: display.map(Into::into),
        display_scale: 1.0,
        veil: 0.0,
        ring: false,
        appear: 0.0,
        dark: false,
        placeholder: false,
        caption_only: false,
        caption: Default::default(),
    };
    let out = r
        .render_offscreen(&image, &draw_of(&job, (301, 207), None), &lut)
        .unwrap();
    let (dx, dy) = ((content.x - window.x) as u32, (content.y - window.y) as u32);
    let mut differ = 0;
    for y in 0..207 {
        for x in 0..301 {
            if out.pixel(dx + x, dy + y) != source.get_pixel(x, y).0 {
                differ += 1;
            }
        }
    }
    assert_eq!(differ, 0, "{differ} 个像素与原图不同");
}

#[test]
fn a_standalone_notice_is_exactly_the_pin_caption_on_a_transparent_surface() {
    let r = Renderer::new().unwrap();
    let image = r
        .upload(Pixels {
            width: 1,
            height: 1,
            rgba: &[0x3c00; 4],
        })
        .unwrap();
    let lut = r.lut(LutData::Identity).unwrap();
    let window = ScreenRect {
        x: -500,
        y: 80,
        width: 520,
        height: 40,
    };
    let caption = Caption {
        notice: Some("No image in clipboard".into()),
        ..Caption::default()
    };
    let painted = Painter::default()
        .paint(&caption, (520, 40), 1.0, false)
        .unwrap();
    let overlay = r
        .overlay(painted.width, painted.height, &painted.rgba)
        .unwrap();
    let job = DrawJob {
        pin: PinId(1),
        slot: 0,
        window,
        content: window,
        state: SavedPin {
            id: String::new(),
            content: PinContent::Capture {
                capture_id: String::new(),
            },
            crop: None,
            width: 520,
            height: 40,
            placement: Placement::default(),
            opacity: 1.0,
            locked: true,
            grayscale: false,
            member: None,
        },
        display: None,
        display_scale: 1.0,
        veil: 0.0,
        ring: false,
        appear: 0.0,
        dark: false,
        placeholder: true,
        caption_only: true,
        caption,
    };
    let out = r
        .render_offscreen(
            &image,
            &draw_of(&job, (1, 1), Some((&overlay, painted.at))),
            &lut,
        )
        .unwrap();
    for y in 0..40 {
        for x in 0..520 {
            let px = x as i32 - painted.at.0;
            let py = y as i32 - painted.at.1;
            if px >= 0 && py >= 0 && px < painted.width as i32 && py < painted.height as i32 {
                let i = (py as u32 * painted.width + px as u32) as usize * 4;
                assert_eq!(out.pixel(x, y), painted.rgba[i..i + 4]);
            } else {
                assert_eq!(out.pixel(x, y), [0, 0, 0, 0]);
            }
        }
    }
}

#[test]
fn a_grayscale_pin_desaturates_image_pixels_with_rec709_luminance_and_keeps_ui_color() {
    let source = RgbaImage::from_pixel(32, 32, image::Rgba([255, 0, 0, 255]));
    let r = Renderer::new().expect("要有 GPU 适配器（或后备适配器）");
    let pixels = pin_colour::derivative(&png(&source)).unwrap();
    let image = r
        .upload(Pixels {
            width: pixels.width,
            height: pixels.height,
            rgba: &pixels.rgba,
        })
        .unwrap();
    let lut = r.lut(LutData::Identity).unwrap();
    let pin = SavedPin {
        id: "p".into(),
        content: PinContent::Reference {
            library_id: "l".into(),
            image_id: "i".into(),
            source_width: 32,
            source_height: 32,
        },
        crop: None,
        width: 32,
        height: 32,
        placement: Placement::default(),
        opacity: 1.0,
        locked: false,
        grayscale: true,
        member: None,
    };
    let content = pin.rect();
    let window = pin_area(content);
    let job = DrawJob {
        pin: PinId(1),
        slot: 0,
        window,
        content,
        state: pin,
        display: None,
        display_scale: 1.0,
        veil: 0.0,
        ring: false,
        appear: 1.0,
        dark: false,
        placeholder: false,
        caption_only: false,
        caption: Default::default(),
    };
    let out = r
        .render_offscreen(&image, &draw_of(&job, (32, 32), None), &lut)
        .unwrap();
    let (dx, dy) = ((content.x - window.x) as u32, (content.y - window.y) as u32);
    // Pure linear red (1, 0, 0) -> Rec.709 linear luma 0.2126 -> sRGB ~0.498 -> 127/255.
    let center = out.pixel(dx + 16, dy + 16);
    assert_eq!(center[0], center[1]);
    assert_eq!(center[1], center[2]);
    assert_eq!(center[3], 255);
    assert!(
        (center[0] as i32 - 127).abs() <= 2,
        "expected ~127 gray, got {center:?}"
    );
    // Appear border (2px inset) uses UI color and stays chromatic (R > G).
    let border = out.pixel(dx, dy);
    assert!(
        border[0] > border[1],
        "UI appear border should stay colored: {border:?}"
    );
}
