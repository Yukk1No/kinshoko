//! 说明层：形状有金样；字随系统字体不同，只核对摆放与有没有字。

use std::path::PathBuf;

use super::*;

fn pixel(p: &Painted, x: u32, y: u32) -> [u8; 4] {
    let i = ((y * p.width + x) * 4) as usize;
    [p.rgba[i], p.rgba[i + 1], p.rgba[i + 2], p.rgba[i + 3]]
}

fn lock() -> Caption {
    Caption {
        lock: true,
        ..Caption::default()
    }
}

#[test]
fn nothing_to_say_paints_nothing() {
    assert_eq!(
        Painter::default().paint(&Caption::default(), (400, 300), 1.0, false),
        None
    );
}

#[test]
fn the_lock_is_a_28px_seal_circle_centred_on_the_pin() {
    let p = Painter::default()
        .paint(&lock(), (400, 300), 1.5, false)
        .unwrap();
    assert_eq!((p.width, p.height), (42, 42));
    assert_eq!(p.at, ((400 - 42) / 2, (300 - 42) / 2));
    assert_eq!(pixel(&p, 0, 0)[3], 0, "圆外透明");
    assert_eq!(pixel(&p, 4, 21), [0xc8, 0x56, 0x72, 255], "圆是 --seal-acc");
    assert_eq!(
        pixel(&p, 21, 28),
        [0x2b, 0x27, 0x47, 255],
        "锁身是 --on-accent"
    );
    let dark = Painter::default()
        .paint(&lock(), (400, 300), 1.5, true)
        .unwrap();
    assert_eq!(pixel(&dark, 4, 21), [0xe3, 0xb3, 0x4f, 255]);
}

#[test]
fn golden_lock() {
    let p = Painter::default()
        .paint(&lock(), (100, 100), 2.0, false)
        .unwrap();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src/desktop/pins/native/caption/golden-lock.png");
    let got = image::RgbaImage::from_raw(p.width, p.height, p.rgba).unwrap();
    if std::env::var_os("PIN_RENDER_BLESS").is_some() {
        got.save(&path).unwrap();
        return;
    }
    let want = image::open(&path).unwrap().into_rgba8();
    assert_eq!(got, want, "与金样不同（PIN_RENDER_BLESS=1 重新生成）");
}

#[test]
fn a_notice_sits_6px_above_the_bottom_on_a_scrim() {
    let caption = Caption {
        notice: Some("已锁定".into()),
        ..Caption::default()
    };
    let p = Painter::default()
        .paint(&caption, (400, 300), 1.0, false)
        .unwrap();
    assert_eq!(p.at.1 + p.height as i32, 300 - 6);
    assert_eq!((400 - p.width as i32) / 2, p.at.0, "水平居中");
    assert!(p.height >= 16 + 4 && p.height < 30, "{}", p.height);
    // 底是黑色 60%，字是白的。
    assert_eq!(pixel(&p, 2, p.height / 2), [0, 0, 0, 153]);
    let white = (0..p.width)
        .flat_map(|x| (0..p.height).map(move |y| (x, y)))
        .any(|(x, y)| pixel(&p, x, y)[0] > 200);
    assert!(white, "写了字");
}

#[test]
fn a_long_notice_is_cut_to_the_pin_width() {
    let caption = Caption {
        notice: Some("截图要先收藏进图库，才能加入参考组".repeat(4)),
        ..Caption::default()
    };
    let p = Painter::default()
        .paint(&caption, (200, 300), 1.0, false)
        .unwrap();
    assert!(p.width <= 200 - 12, "{}", p.width);
    assert!(p.height < 30, "一行");
}

#[test]
fn the_reason_wraps_inside_the_pin_and_is_centred() {
    let caption = Caption {
        reason: Some("参考图无法读取：图库没有打开，或原图已缺失".into()),
        ..Caption::default()
    };
    let p = Painter::default()
        .paint(&caption, (120, 300), 1.0, false)
        .unwrap();
    assert!(p.width <= 120 - 16, "{}", p.width);
    assert!(p.height >= 32, "换了行：{}", p.height);
    assert_eq!(p.at.1, (300 - p.height as i32) / 2);
}

#[test]
fn the_offline_reason_is_below_the_visible_lock_when_both_fit() {
    let mut painter = Painter::default();
    let mut caption = Caption {
        reason: Some("The library is offline. Reconnect the drive to see this image.".into()),
        ..Caption::default()
    };
    for (content, scale, dark) in [
        ((314, 200), 1.0, false),
        ((338, 220), 1.0, true),
        ((120, 110), 1.0, false),
        ((180, 165), 1.5, true),
    ] {
        caption.lock = false;
        let reason = painter.paint(&caption, content, scale, dark).unwrap();
        let lock = painter.paint(&lock(), content, scale, dark).unwrap();
        caption.lock = true;
        let both = painter.paint(&caption, content, scale, dark).unwrap();
        let gap = px(8.0, scale);
        assert_eq!(
            both.height,
            lock.height + gap + reason.height,
            "the lock and reason must occupy separate rows at {content:?}"
        );
        assert_eq!(both.at.1, (content.1 - both.height) as i32 / 2);
        for (part, y) in [(&lock, 0), (&reason, lock.height + gap)] {
            let x = (part.at.0 - both.at.0) as u32;
            for row in 0..part.height {
                for col in 0..part.width {
                    assert_eq!(pixel(&both, x + col, y + row), pixel(part, col, row));
                }
            }
        }
    }
}

#[test]
fn an_offline_pin_too_small_for_both_keeps_only_the_lock() {
    let mut painter = Painter::default();
    let caption = Caption {
        lock: true,
        reason: Some("The library is offline. Reconnect the drive to see this image.".into()),
        ..Caption::default()
    };
    for content in [(120, 40), (24, 18)] {
        let both = painter.paint(&caption, content, 1.0, true).unwrap();
        let lock = painter.paint(&lock(), content, 1.0, true).unwrap();
        assert_eq!(
            (both.at, both.width, both.height),
            (lock.at, lock.width, lock.height)
        );
        assert!(both.rgba == lock.rgba, "only the lock fits at {content:?}");
        let side = content.0.min(content.1).min(28);
        assert_eq!((lock.width, lock.height), (side, side));
        assert_eq!(
            lock.at,
            (
                ((content.0 - side) / 2) as i32,
                ((content.1 - side) / 2) as i32
            )
        );
        assert_eq!(pixel(&lock, side / 2, side / 2)[3], 255);
    }
}

#[test]
fn lock_and_notice_share_one_overlay() {
    let caption = Caption {
        lock: true,
        notice: Some("已复制".into()),
        ..Caption::default()
    };
    let p = Painter::default()
        .paint(&caption, (400, 300), 1.0, false)
        .unwrap();
    assert_eq!(p.at.1, (300 - 28) / 2, "从小圆锁的顶开始");
    assert_eq!(p.at.1 + p.height as i32, 300 - 6, "到提示的底");
}

#[test]
fn tall_veiled_pin_keeps_the_notice_and_the_centred_lock_in_a_small_texture() {
    let caption = Caption {
        notice: Some("Saved".into()),
        ..lock()
    };
    let p = Painter::default()
        .paint(&caption, (400, 100_000), 1.0, false)
        .unwrap();
    let seal = p.lock.unwrap();
    assert_eq!(seal.y, 50_000 - 14);
    assert_eq!(p.at.1, seal.y);
    assert!(p.height <= 2048 && p.width <= 400);
    assert!((seal.height..p.height).any(|y| pixel(&p, p.width / 2, y)[3] != 0));
}
