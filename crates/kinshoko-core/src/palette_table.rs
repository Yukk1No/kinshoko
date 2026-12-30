//! 内存里的色卡：按颜色找图、预告张数与画分布都要成批扫过一个位置里的每一张，而且随指针移动，
//! 不能每次去读磁盘上的缓存（[`crate::palette_cache`]）。
//!
//! 这里只按原图内容记“查过没有、有没有色卡”，不知道哪张图此刻看得见；由工作区按快照取用。
//!
//! 每张晚到的色卡记着它是哪一批到的。按同一批（[`PaletteTable::version`]）去看，后台补色期间
//! 看到的也不变，所以预告的张数、点下去的结果与翻页对得上。
//!
//! 它的锁排在最后：可以拿着缓存连接或会话的锁来取，拿着它时不取别的锁。

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use crate::library::{CompactPaletteRow, ImagePalette};
use crate::palette_cache::PaletteKey;

#[derive(Default)]
pub(crate) struct PaletteTable(Mutex<Cards>);

#[derive(Default)]
pub(crate) struct Cards {
    version: u32,
    /// `None`：查过，那时缓存里没有。没有这一条：还没查过。
    cards: HashMap<PaletteKey, Option<Card>>,
}

struct Card {
    row: CompactPaletteRow,
    since: u32,
}

/// 一份内容在某一批时的样子。
pub(crate) enum Seen<'a> {
    Unknown,
    Pending,
    Ready(&'a CompactPaletteRow),
}

impl PaletteTable {
    pub(crate) fn lock(&self) -> MutexGuard<'_, Cards> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 到此刻为止的最新一批。
    pub(crate) fn version(&self) -> u32 {
        self.lock().version
    }

    /// 记下刚从缓存读到、或刚写进缓存的。调用方拿着缓存的连接，读与写的先后就是这里的先后。
    ///
    /// 第一次查到的算本来就有；原来记着没有、现在有了的，算新的一批。
    pub(crate) fn learn<'a>(
        &self,
        found: impl IntoIterator<Item = (PaletteKey, Option<&'a ImagePalette>)>,
    ) {
        let mut held = self.lock();
        let Cards { version, cards } = &mut *held;
        let next = *version + 1;
        for (key, palette) in found {
            use std::collections::hash_map::Entry;
            let card = |palette: &ImagePalette, since| Card {
                row: palette.into(),
                since,
            };
            match (cards.entry(key), palette) {
                (Entry::Vacant(slot), value) => {
                    slot.insert(value.map(|p| card(p, 0)));
                }
                (Entry::Occupied(mut slot), Some(p)) if slot.get().is_none() => {
                    slot.insert(Some(card(p, next)));
                    *version = next;
                }
                _ => {}
            }
        }
    }
}

impl Cards {
    pub(crate) fn version(&self) -> u32 {
        self.version
    }

    pub(crate) fn knows(&self, key: &PaletteKey) -> bool {
        self.cards.contains_key(key)
    }

    pub(crate) fn seen(&self, key: &PaletteKey, version: u32) -> Seen<'_> {
        match self.cards.get(key) {
            None => Seen::Unknown,
            Some(Some(card)) if card.since <= version => Seen::Ready(&card.row),
            Some(_) => Seen::Pending,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(n: u8) -> PaletteKey {
        PaletteKey::from_sha256(&format!("{n:02x}").repeat(32)).unwrap()
    }

    fn card() -> ImagePalette {
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(2, 2, image::Rgb([200, 10, 10]))
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        crate::library::extract_palette(png.get_ref()).unwrap()
    }

    #[test]
    fn only_cards_that_were_once_missing_start_a_new_batch() {
        let table = PaletteTable::default();
        let card = card();
        let ready = |n, version| matches!(table.lock().seen(&key(n), version), Seen::Ready(_));

        table.learn([(key(1), Some(&card)), (key(2), None), (key(3), None)]);
        assert_eq!(table.version(), 0);
        assert!(ready(1, 0) && !ready(2, 0));
        assert!(!table.lock().knows(&key(4)));
        assert!(matches!(table.lock().seen(&key(4), 0), Seen::Unknown));

        // 一批一起到，算一次；第一次见的不算晚到。
        table.learn([
            (key(2), Some(&card)),
            (key(3), Some(&card)),
            (key(4), Some(&card)),
        ]);
        assert_eq!(table.version(), 1);
        assert!(!ready(2, 0) && !ready(3, 0) && ready(4, 0));
        assert!(ready(2, 1) && ready(3, 1));

        // 又读一遍，或之后读不出来，都不改变已经给出去的样子。
        table.learn([(key(2), Some(&card)), (key(1), None)]);
        assert_eq!(table.version(), 1);
        assert!(ready(1, 0) && !ready(2, 0));
    }
}
