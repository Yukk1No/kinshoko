//! 按密集整数编号聚合词表（#147 S5）。
//!
//! [`DenseIds`] 只在一次构建里、对一份不可变快照有效：把原图 SHA-256 与统一标签 id 编成从 0 起的
//! `u32`，用完即弃。它不是标签或图片的身份，不进 IPC、不进游标、不跨快照；
//! `local_tag_id`、`catalog_id`、`sha256` 的含义一概不变。
//!
//! 计数是“看得见的图里，带着映射到这个统一标签的本库标签的不同原图字节”的张数。直方图里计数的图
//! 原图只此一处，按统一标签直接相加（同库几个本库标签映射到同一个统一标签时用整组的计数，#147 S24）；
//! 列出的图先按统一标签去一次重（同一张图上两个本库标签映射到同一个统一标签只算一次），再记成
//! （统一标签，原图）对，排序去重后计数。不再为每个标签复制一份 SHA-256 字符串。

use super::*;
use crate::search::fast_hash::FastMap;

/// 单代快照内把字符串编成从 0 起的连续 `u32`；超出 `u32` 时为空。
#[derive(Default)]
pub(super) struct DenseIds<'a> {
    ids: FastMap<&'a str, u32>,
    keys: Vec<&'a str>,
}

impl<'a> DenseIds<'a> {
    /// `key` 的编号；第一次见到时编一个新号。
    pub(super) fn intern(&mut self, key: &'a str) -> Option<u32> {
        if let Some(&id) = self.ids.get(key) {
            return Some(id);
        }
        // 最多 `u32::MAX` 个号（0 ..= u32::MAX - 1）：计数本身也要装回 `u32`。
        if self.keys.len() >= u32::MAX as usize {
            return None;
        }
        let id = self.keys.len() as u32;
        self.ids.insert(key, id);
        self.keys.push(key);
        Some(id)
    }

    pub(super) fn get(&self, key: &str) -> Option<u32> {
        self.ids.get(key).copied()
    }

    pub(super) fn key(&self, id: u32) -> &'a str {
        self.keys[id as usize]
    }

    pub(super) fn count(&self) -> usize {
        self.keys.len()
    }
}

/// 一个资料库里参与计数的本库标签：词表里第一次出现、且有映射的那些，按词表顺序。
struct Slots<'a> {
    /// 本库标签 id → 槽位。
    by_local: FastMap<&'a str, u32>,
    /// 槽位 → （词表下标，统一标签编号）。
    slots: Vec<(usize, u32)>,
    /// 槽位是否出现在看得见的图上。
    used: Vec<bool>,
}

/// 与 `count::aggregate_by_sets` 结果相同；编号超出 `u32` 时为空，由调用方退回逐个集合。
pub(super) fn aggregate(
    catalog: &CatalogInspection,
    sources: &[Source<'_>],
    lens: &Lens<'_>,
) -> Option<Vec<VocabularyTag>> {
    let mut catalog_ids = DenseIds::default();
    let mut tables = Vec::with_capacity(sources.len());
    let mut counts = Vec::<u32>::new();
    for source in sources {
        let slots = count::slots(catalog, source.library, source.vocabulary);
        let mut table = Slots {
            by_local: FastMap::default(),
            slots: Vec::with_capacity(slots.len()),
            used: Vec::with_capacity(slots.len()),
        };
        for &(position, catalog_id) in &slots {
            let local = source.vocabulary.tags[position].id.as_str();
            let slot = u32::try_from(table.slots.len()).ok()?;
            table.by_local.insert(local, slot);
            table
                .slots
                .push((position, catalog_ids.intern(catalog_id)?));
            table
                .used
                .push(lens.visible(source.tags.counted(local)) > 0);
        }
        // 直方图里计数的图：原图只此一处，按统一标签各算一张（#147 S24）。
        counts.resize(catalog_ids.count(), 0);
        for (catalog_id, n) in count::counted(source, &slots, lens) {
            let id = catalog_ids.get(catalog_id)? as usize;
            counts[id] = counts[id].checked_add(n)?;
        }
        tables.push(table);
    }

    // 列出的图：原图可能出现在多处，记成（统一标签，原图）对，排序去重后再计数。
    let mut shas = DenseIds::default();
    let mut stamps = vec![0u32; catalog_ids.count()];
    let mut shared = Vec::<u64>::new();
    let mut stamp = 0u32;
    for (source, table) in sources.iter().zip(&mut tables) {
        for (image, tags) in source.listed() {
            if image.deleted || lens.hides(&image.sha256) {
                continue;
            }
            // 每张图一个非零的戳。
            stamp = stamp.checked_add(1)?;
            let sha = shas.intern(&image.sha256)?;
            for local in tags {
                let Some(&slot) = table.by_local.get(local.as_str()) else {
                    continue;
                };
                table.used[slot as usize] = true;
                let id = table.slots[slot as usize].1;
                if stamps[id as usize] == stamp {
                    continue;
                }
                stamps[id as usize] = stamp;
                shared.push((u64::from(id) << 32) | u64::from(sha));
            }
        }
    }
    shared.sort_unstable();
    shared.dedup();
    for pair in shared {
        let id = (pair >> 32) as usize;
        counts[id] = counts[id].checked_add(1)?;
    }

    // 名称、别名与外部对应按资料库顺序、再按词表顺序合并，第一个用到的本库标签打底（同逐个集合）。
    let definitions = catalog
        .tags
        .iter()
        .map(|tag| (tag.id.as_str(), tag))
        .collect::<FastMap<_, _>>();
    let mut tags: Vec<Option<VocabularyTag>> = vec![None; catalog_ids.count()];
    for (source, table) in sources.iter().zip(&tables) {
        if !table.used.contains(&true) {
            continue;
        }
        let view = catalog.search_vocabulary(source.library, source.vocabulary);
        for (&(position, id), _) in table
            .slots
            .iter()
            .zip(&table.used)
            .filter(|(_, used)| **used)
        {
            let local = &view.tags[position];
            let catalog_id = catalog_ids.key(id);
            let entry = tags[id as usize].get_or_insert_with(|| VocabularyTag {
                id: catalog_id.to_owned(),
                count: 0,
                // 跨库显示：名称偏好 > 默认名称 > 按资料库顺序的第一个来源名称（ADR-0012）。
                names: definitions
                    .get(catalog_id)
                    .map_or_else(|| local.names.clone(), |tag| tag.names.clone()),
                source_names: Vec::new(),
                ..local.clone()
            });
            merge(entry, local);
        }
    }
    let mut tags: Vec<VocabularyTag> = tags
        .into_iter()
        .zip(counts)
        .filter_map(|(tag, count)| {
            let mut tag = tag?;
            tag.count = count;
            Some(tag)
        })
        .collect();
    tags.sort_unstable_by(|a, b| a.id.cmp(&b.id));
    Some(tags)
}
