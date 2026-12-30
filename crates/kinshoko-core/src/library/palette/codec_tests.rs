use super::*;

fn slot(rgb: [u8; 3], area: u16, share: u16, kind: SlotKind) -> PaletteSlot {
    PaletteSlot {
        rgb,
        area,
        share,
        weight: 200,
        kind,
        searchable: true,
    }
}

/// 六槽全满，各种标志都有。
fn full() -> ImagePalette {
    let mut grey = slot([120, 121, 122], 95, 200, SlotKind::Subject);
    grey.searchable = false;
    ImagePalette {
        slots: [
            Some(slot([255, 255, 255], 3000, 1500, SlotKind::Backdrop)),
            Some(slot([1, 2, 3], 400, 1000, SlotKind::Subject)),
            Some(slot([200, 40, 60], 300, 800, SlotKind::Subject)),
            Some(slot([40, 60, 120], 200, 500, SlotKind::Subject)),
            Some(grey),
            Some(slot([43, 143, 214], 100, 95, SlotKind::Accent)),
        ],
    }
}

/// 改动字节并补上正确的校验，只考查内容检查。
fn rewritten(palette: &ImagePalette, change: impl FnOnce(&mut [u8; 48])) -> [u8; 48] {
    let mut bytes = palette.encode();
    change(&mut bytes);
    bytes[CHECKSUM] = checksum(&bytes);
    bytes
}

#[test]
fn the_layout_is_fixed() {
    let bytes = full().encode();
    assert_eq!(bytes.len(), 48);
    // 每一位都写死：布局变了要提升版本，已存的色卡才不会被读错。
    assert_eq!(
        bytes,
        [
            1, 1, 0x1C, 0x9D, 0x99, 0xB1, //
            255, 255, 255, 0xB8, 0xCB, 0x5D, 200, //
            1, 2, 3, 0x90, 0x81, 0x3E, 200, //
            200, 40, 60, 0x2C, 0x01, 0x32, 200, //
            40, 60, 120, 0xC8, 0x40, 0x1F, 200, //
            120, 121, 122, 0x5F, 0x80, 0x0C, 200, //
            43, 143, 214, 0x64, 0xF0, 0x05, 200,
        ]
    );
}

#[test]
fn a_palette_comes_back_unchanged() {
    let mut only_main = full();
    only_main.slots[1..].fill(None);
    only_main.slots[0] = Some(slot([9, 8, 7], WHOLE, WHOLE, SlotKind::Subject));
    for palette in [full(), only_main, ImagePalette::COLOURLESS] {
        assert_eq!(ImagePalette::decode(&palette.encode()), Ok(palette));
    }
}

#[test]
fn computed_without_colour_is_not_the_same_as_empty_bytes() {
    let bytes = ImagePalette::COLOURLESS.encode();
    assert!(ImagePalette::decode(&bytes).unwrap().is_colourless());
    assert_eq!(
        ImagePalette::decode(&[0; 48]),
        Err(PaletteDecodeError::Version(0))
    );
}

#[test]
fn any_single_damaged_byte_is_rejected() {
    for palette in [full(), ImagePalette::COLOURLESS] {
        let bytes = palette.encode();
        for at in 0..bytes.len() {
            for flip in 1..=255 {
                let mut damaged = bytes;
                damaged[at] ^= flip;
                assert!(ImagePalette::decode(&damaged).is_err(), "{at} ^ {flip}");
            }
        }
    }
}

#[test]
fn wrong_lengths_and_versions_are_named() {
    let bytes = full().encode();
    for len in [0, 47] {
        assert_eq!(
            ImagePalette::decode(&bytes[..len]),
            Err(PaletteDecodeError::Length(len))
        );
    }
    let long = [&bytes[..], &[0]].concat();
    assert_eq!(
        ImagePalette::decode(&long),
        Err(PaletteDecodeError::Length(49))
    );
    let newer = rewritten(&full(), |bytes| bytes[0] = VERSION + 1);
    assert_eq!(
        ImagePalette::decode(&newer),
        Err(PaletteDecodeError::Version(VERSION + 1))
    );
}

#[test]
fn impossible_contents_with_a_valid_checksum_are_rejected() {
    type Change = fn(&mut [u8; 48]);
    let cases: [(&str, Change); 12] = [
        ("未知的状态", |b| b[1] = 2),
        ("说没有颜色却有槽", |b| b[1] = 0),
        ("点缀又是底色", |b| b[3] |= ACCENT),
        ("点缀色在主色的槽里", |b| {
            b[3] = b[3] & 0x0F | (VALID | ACCENT) << 4
        }),
        ("最后一槽不是点缀色", |b| {
            b[5] = b[5] & 0x0F | (VALID | SEARCHABLE) << 4
        }),
        ("点缀色不参加查找", |b| b[5] &= !(SEARCHABLE << 4)),
        ("两种底色", |b| b[3] |= BACKDROP << 4),
        ("中间空了一槽", |b| b[4] &= 0xF0),
        ("空槽里有数", |b| b[5] &= 0xF0 | !VALID),
        ("面积加起来不是一", |b| b[BODY + 3] ^= 1),
        ("权重为零", |b| b[BODY + 6] = 0),
        ("次序颠倒", |b| {
            let (first, second) = b[BODY..BODY + 14].split_at_mut(7);
            first.swap_with_slice(second);
        }),
    ];
    for (name, change) in cases {
        assert_eq!(
            ImagePalette::decode(&rewritten(&full(), change)),
            Err(PaletteDecodeError::Contents),
            "{name}"
        );
    }
}

/// 校验碰巧相符的随机改动也不会解出另一种写法：凡是收下的，重新编码都得到原来的字节。
#[test]
fn whatever_is_accepted_encodes_back_to_the_same_bytes() {
    let mut seed = 1u32;
    let mut random = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed >> 16) as usize
    };
    let mut accepted = 0;
    for _ in 0..40_000 {
        let bytes = rewritten(&full(), |bytes| {
            bytes[1 + random() % 47] = random() as u8;
        });
        if let Ok(palette) = ImagePalette::decode(&bytes) {
            accepted += 1;
            assert_eq!(palette.encode(), bytes);
        }
    }
    // 换一种 RGB 或权重仍然合法。
    assert!(accepted > 200);
}

#[test]
fn checksum_matches_bitwise_crc_for_every_byte_and_position() {
    for i in 0..ENCODED_PALETTE_LEN {
        let mut bytes = [0; ENCODED_PALETTE_LEN];
        for value in 0..=255 {
            bytes[i] = value;
            let mut crc = 0u8;
            for (index, byte) in bytes.iter().enumerate() {
                if index != CHECKSUM {
                    crc ^= byte;
                    for _ in 0..8 {
                        crc = (crc << 1) ^ if crc & 0x80 == 0 { 0 } else { 7 };
                    }
                }
            }
            assert_eq!(checksum(&bytes), crc, "offset {i}, value {value}");
        }
    }
}
