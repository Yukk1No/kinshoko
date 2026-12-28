//! 色卡的 48 字节存储形式。多字节数按小端。
//!
//! | 字节 | 内容 |
//! | --- | --- |
//! | 0 | 版本 [`VERSION`] |
//! | 1 | 1＝有颜色，0＝算过了、没有颜色（全透明），其余字节全为 0（校验除外） |
//! | 2 | 其余 47 字节的 CRC-8 |
//! | 3..6 | 每槽 4 位标志，第 0 槽在最低位 |
//! | 6..48 | 6 槽，每槽 7 字节：sRGB 三字节；面积与配色比例各 12 位，合成 3 字节；权重 1 字节 |
//!
//! 同一张色卡只有一种写法：解码成功的字节再编码，得到原来的字节。

use std::fmt;

use super::{ImagePalette, MAIN, PaletteSlot, SLOTS, SlotKind, WHOLE};

/// 编码后的长度。
pub const ENCODED_PALETTE_LEN: usize = 48;

/// 存储版本。布局、取色的口径或算法变化时提升：旧版本的色卡与新算的不能放在一起比，要重算。
const VERSION: u8 = 1;

const COLOURED: u8 = 1;
const CHECKSUM: usize = 2;
const FLAGS: usize = 3;
const SLOT_BYTES: usize = 7;
const BODY: usize = ENCODED_PALETTE_LEN - SLOTS * SLOT_BYTES;

const VALID: u8 = 1;
const ACCENT: u8 = 1 << 1;
const BACKDROP: u8 = 1 << 2;
const SEARCHABLE: u8 = 1 << 3;

/// 存储的字节解不出色卡的原因。每一种都可以从原图重算。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaletteDecodeError {
    /// 长度不是 [`ENCODED_PALETTE_LEN`]。
    Length(usize),
    /// 由另一个版本写成。
    Version(u8),
    /// 校验不符：字节损坏。
    Checksum,
    /// 校验相符，但内容不是一张合法的色卡。
    Contents,
}

// 不上界面：还没有接到入口；接入时投影成错误代码（error_projection），Display 只进日志
impl fmt::Display for PaletteDecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PaletteDecodeError::Length(len) => {
                write!(f, "色卡应为 {ENCODED_PALETTE_LEN} 字节，实为 {len} 字节")
            }
            PaletteDecodeError::Version(version) => write!(f, "色卡版本 {version} 不能识别"),
            PaletteDecodeError::Checksum => f.write_str("色卡校验不符"),
            PaletteDecodeError::Contents => f.write_str("色卡内容不合法"),
        }
    }
}

impl std::error::Error for PaletteDecodeError {}

impl ImagePalette {
    pub fn encode(&self) -> [u8; ENCODED_PALETTE_LEN] {
        let mut out = [0; ENCODED_PALETTE_LEN];
        out[0] = VERSION;
        out[1] = if self.is_colourless() { 0 } else { COLOURED };
        for (i, slot) in self.slots.iter().enumerate() {
            let Some(slot) = slot else { continue };
            out[FLAGS + i / 2] |= flags(slot) << (i % 2 * 4);
            let at = BODY + i * SLOT_BYTES;
            out[at..at + 3].copy_from_slice(&slot.rgb);
            let parts = u32::from(slot.area) | u32::from(slot.share) << 12;
            out[at + 3..at + 6].copy_from_slice(&parts.to_le_bytes()[..3]);
            out[at + 6] = slot.weight;
        }
        out[CHECKSUM] = checksum(&out);
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<ImagePalette, PaletteDecodeError> {
        let bytes: &[u8; ENCODED_PALETTE_LEN] = bytes
            .try_into()
            .map_err(|_| PaletteDecodeError::Length(bytes.len()))?;
        if bytes[0] != VERSION {
            return Err(PaletteDecodeError::Version(bytes[0]));
        }
        if bytes[CHECKSUM] != checksum(bytes) {
            return Err(PaletteDecodeError::Checksum);
        }
        parse(bytes)
            .filter(ImagePalette::is_consistent)
            // 状态与槽对不上、空槽里有数时，重新编码得不到原来的字节。
            .filter(|palette| palette.encode() == *bytes)
            .ok_or(PaletteDecodeError::Contents)
    }

    /// 取色只会产生这样的色卡。
    fn is_consistent(&self) -> bool {
        let main = &self.slots[..MAIN];
        let filled = main.iter().flatten().count();
        let ordered = main[..filled].is_sorted_by(|a, b| match (a, b) {
            (Some(a), Some(b)) => a.share >= b.share,
            _ => false,
        });
        let sums_to_whole = |part: fn(&PaletteSlot) -> u16| {
            self.slots().map(|slot| u32::from(part(slot))).sum::<u32>() == u32::from(WHOLE)
        };
        if self.slots().next().is_none() {
            return true;
        }
        main[..filled].iter().all(Option::is_some)
            && filled > 0
            && ordered
            && main.iter().flatten().all(|slot| !slot.is_accent())
            && main.iter().flatten().filter(|s| s.is_backdrop()).count() <= 1
            && self
                .accent()
                .is_none_or(|slot| slot.is_accent() && slot.searchable)
            && self
                .slots()
                .all(|slot| slot.area > 0 && slot.share > 0 && slot.weight > 0)
            && sums_to_whole(|slot| slot.area)
            && sums_to_whole(|slot| slot.share)
    }
}

fn flags(slot: &PaletteSlot) -> u8 {
    let kind = match slot.kind {
        SlotKind::Subject => 0,
        SlotKind::Accent => ACCENT,
        SlotKind::Backdrop => BACKDROP,
    };
    VALID | kind | if slot.searchable { SEARCHABLE } else { 0 }
}

/// 逐槽读出；标志组合不存在时是 `None`。
fn parse(bytes: &[u8; ENCODED_PALETTE_LEN]) -> Option<ImagePalette> {
    let mut palette = ImagePalette::COLOURLESS;
    for (i, place) in palette.slots.iter_mut().enumerate() {
        let flags = bytes[FLAGS + i / 2] >> (i % 2 * 4) & 0xF;
        if flags & VALID == 0 {
            continue;
        }
        let kind = match flags & (ACCENT | BACKDROP) {
            0 => SlotKind::Subject,
            ACCENT => SlotKind::Accent,
            BACKDROP => SlotKind::Backdrop,
            _ => return None,
        };
        let at = BODY + i * SLOT_BYTES;
        let slot = &bytes[at..at + SLOT_BYTES];
        let parts = u32::from_le_bytes([slot[3], slot[4], slot[5], 0]);
        *place = Some(PaletteSlot {
            rgb: [slot[0], slot[1], slot[2]],
            area: (parts & 0xFFF) as u16,
            share: (parts >> 12) as u16,
            weight: slot[6],
            kind,
            searchable: flags & SEARCHABLE != 0,
        });
    }
    Some(palette)
}

/// 校验字节以外全部字节的 CRC-8（多项式 0x07）：任何一个字节单独损坏都查得出。
fn checksum(bytes: &[u8; ENCODED_PALETTE_LEN]) -> u8 {
    bytes
        .iter()
        .enumerate()
        .filter(|&(i, _)| i != CHECKSUM)
        .fold(0, |crc, (_, &byte)| {
            (0..8).fold(crc ^ byte, |crc, _| {
                if crc & 0x80 != 0 {
                    crc << 1 ^ 0x07
                } else {
                    crc << 1
                }
            })
        })
}

#[cfg(test)]
#[path = "codec_tests.rs"]
mod tests;
