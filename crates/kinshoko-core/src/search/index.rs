//! 候选的前置索引（#147 S5）：打字时不再逐个标签比对全部叫法。
//!
//! 只负责给出“可能命中”的标签（`entries` 下标）的超集，判定与排序仍由
//! [`super::Entry::candidate`] 逐个做，所以结果与逐个扫描完全相同。分三层取：
//! - 完全相同：全部叫法（折叠后）排好序，完全相同的是连续的一段；
//! - 开头相同：按折叠后叫法开头的单字、双字、三字分桶。一两个字的查询直接取同长的桶，
//!   更长的查询取开头三个字的桶，再逐个核对；
//! - 包含：按折叠后叫法里任意位置的单字、双字、三字切分分桶。更长的查询取它各个三字片段里
//!   最短的桶，再逐个核对。
//!
//! 各层名次不重叠（完全相同 < 开头相同 < 包含），桶内按张数从多到少排，所以前几名凑满后
//! 剩下的标签名次或张数已经比不过时就停。下标只在这份 Search 里有效。

use std::cmp::{Ordering, Reverse};
use std::collections::BinaryHeap;

use super::fast_hash::FastMap;
use super::{Candidate, Entry, by_display};

/// 一份 Search 的前置索引。
pub(super) struct CandidateIndex {
    /// 有图的标签的全部叫法：（`entries` 下标，`words` 下标），按折叠后的叫法排序。
    words: Vec<(u32, u32)>,
    /// 开头的单字、双字、三字 → 以这个片段开头的标签（`entries` 下标），按张数从多到少。
    prefixes: [FastMap<u64, Vec<u32>>; 3],
    /// 单字、双字、三字片段 → 叫法含这个片段的标签（`entries` 下标），按张数从多到少。
    grams: [FastMap<u64, Vec<u32>>; 3],
}

const LONGEST_GRAM: usize = 3;

/// 把至多三个字压成一个键：每个字不超过 21 位。
fn gram_key(chars: &[char]) -> u64 {
    chars
        .iter()
        .fold(0u64, |key, &c| (key << 21) | u64::from(c))
}

impl CandidateIndex {
    /// 标签数超出 `u32` 时不建索引，由调用方逐个扫描。
    pub(super) fn new(entries: &[Entry]) -> Option<CandidateIndex> {
        u32::try_from(entries.len()).ok()?;
        let mut order: Vec<u32> = (0..entries.len() as u32)
            .filter(|&i| entries[i as usize].count > 0)
            .collect();
        order.sort_by_key(|&i| (Reverse(entries[i as usize].count), i));
        let mut words = Vec::new();
        let mut prefixes: [FastMap<u64, Vec<u32>>; 3] = Default::default();
        let mut grams: [FastMap<u64, Vec<u32>>; 3] = Default::default();
        let mut chars = Vec::new();
        for &i in &order {
            for (w, (folded, _)) in entries[i as usize].words.iter().enumerate() {
                words.push((i, u32::try_from(w).ok()?));
                chars.clear();
                chars.extend(folded.chars());
                for (n, postings) in prefixes.iter_mut().enumerate() {
                    if chars.len() > n {
                        let list = postings.entry(gram_key(&chars[..=n])).or_default();
                        if list.last() != Some(&i) {
                            list.push(i);
                        }
                    }
                }
                for (n, postings) in grams.iter_mut().enumerate() {
                    for window in chars.windows(n + 1) {
                        let list = postings.entry(gram_key(window)).or_default();
                        if list.last() != Some(&i) {
                            list.push(i);
                        }
                    }
                }
            }
        }
        let word = |&(e, w): &(u32, u32)| entries[e as usize].words[w as usize].0.as_str();
        words.sort_unstable_by(|a, b| word(a).cmp(word(b)).then(a.cmp(b)));
        Some(CandidateIndex {
            words,
            prefixes,
            grams,
        })
    }

    /// 叫法与 `needle` 完全相同的一段。
    fn exact<'a>(&'a self, entries: &[Entry], needle: &str) -> &'a [(u32, u32)] {
        let word = |&(e, w): &(u32, u32)| entries[e as usize].words[w as usize].0.as_str();
        let start = self.words.partition_point(|p| word(p) < needle);
        let rest = &self.words[start..];
        let exact = rest.partition_point(|p| word(p) == needle);
        &rest[..exact]
    }

    /// 叫法可能以 `needle` 开头的标签，按张数从多到少。更长的查询按开头三个字取桶。
    fn prefixed(&self, needle: &str) -> &[u32] {
        let chars: Vec<char> = needle.chars().collect();
        let n = chars.len().min(LONGEST_GRAM);
        if n == 0 {
            return &[];
        }
        self.prefixes[n - 1]
            .get(&gram_key(&chars[..n]))
            .map_or(&[], Vec::as_slice)
    }

    /// 叫法可能含 `needle` 的标签，按张数从多到少；一个片段都对不上时为空。
    fn containing(&self, needle: &str) -> &[u32] {
        let chars: Vec<char> = needle.chars().collect();
        if chars.is_empty() {
            return &[];
        }
        let n = chars.len().min(LONGEST_GRAM);
        let mut best: Option<&[u32]> = None;
        for window in chars.windows(n) {
            let Some(list) = self.grams[n - 1].get(&gram_key(window)) else {
                return &[];
            };
            if best.is_none_or(|b| list.len() < b.len()) {
                best = Some(list.as_slice());
            }
        }
        best.unwrap_or(&[])
    }

    /// 按索引取前 `limit` 个候选；与逐个扫描后排序截断的结果相同。
    pub(super) fn candidates(
        &self,
        entries: &[Entry],
        needle: &str,
        lang: &str,
        limit: usize,
    ) -> Vec<Candidate> {
        let mut top = Top::new(limit);
        let mut seen = Seen::new(entries.len());
        for &(e, _) in self.exact(entries, needle) {
            top.offer(&mut seen, entries, e as usize, needle, lang);
        }
        // 其余标签至少是“开头相同”。
        if top.beaten(2, u32::MAX) {
            return top.into_candidates();
        }
        for &e in self.prefixed(needle) {
            // 桶内按张数从多到少：后面的张数都不超过这一个。开头相同也排不过时，包含更排不过。
            if top.beaten(2, entries[e as usize].count) {
                return top.into_candidates();
            }
            top.offer(&mut seen, entries, e as usize, needle, lang);
        }
        // 其余标签至少是“包含”。
        if top.beaten(4, u32::MAX) {
            return top.into_candidates();
        }
        for &e in self.containing(needle) {
            if top.beaten(4, entries[e as usize].count) {
                break;
            }
            top.offer(&mut seen, entries, e as usize, needle, lang);
        }
        top.into_candidates()
    }
}

/// 本次查询已看过的标签。
struct Seen(Vec<u64>);

impl Seen {
    fn new(len: usize) -> Seen {
        Seen(vec![0; len.div_ceil(64)])
    }

    /// 第一次看到时为真。
    fn first(&mut self, i: usize) -> bool {
        let (word, bit) = (i / 64, 1u64 << (i % 64));
        let fresh = self.0[word] & bit == 0;
        self.0[word] |= bit;
        fresh
    }
}

/// 一个候选及其名次与在 `entries` 里的下标（下标是排序的最后一层，同原来稳定排序的先后）。
struct Found {
    rank: u8,
    candidate: Candidate,
    index: usize,
}

/// 候选的全序：名次，张数从多到少，名称从短到长，命名空间与名称，最后按下标。
fn order(a: &Found, b: &Found) -> Ordering {
    a.rank
        .cmp(&b.rank)
        .then(b.candidate.count.cmp(&a.candidate.count))
        .then(
            a.candidate
                .tag
                .name
                .chars()
                .count()
                .cmp(&b.candidate.tag.name.chars().count()),
        )
        .then_with(|| by_display(&a.candidate.tag, &b.candidate.tag))
        .then(a.index.cmp(&b.index))
}

impl PartialEq for Found {
    fn eq(&self, other: &Self) -> bool {
        order(self, other) == Ordering::Equal
    }
}

impl Eq for Found {}

impl PartialOrd for Found {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl Ord for Found {
    fn cmp(&self, other: &Self) -> Ordering {
        order(self, other)
    }
}

/// 目前最好的至多 `limit` 个候选；堆顶是其中最差的一个。
pub(super) struct Top {
    limit: usize,
    heap: BinaryHeap<Found>,
}

impl Top {
    pub(super) fn new(limit: usize) -> Top {
        Top {
            limit,
            heap: BinaryHeap::new(),
        }
    }

    /// 已经凑满，且名次不低于 `rank`、张数不超过 `count` 的候选都排在最差的一个之后。
    fn beaten(&self, rank: u8, count: u32) -> bool {
        if self.heap.len() < self.limit {
            return false;
        }
        self.heap.peek().is_some_and(|worst| {
            worst.rank < rank || (worst.rank == rank && worst.candidate.count > count)
        })
    }

    /// 判定 `entries[i]`；每个标签只判定一次。
    fn offer(&mut self, seen: &mut Seen, entries: &[Entry], i: usize, needle: &str, lang: &str) {
        if !seen.first(i) {
            return;
        }
        self.consider(entries, i, needle, lang);
    }

    /// 判定 `entries[i]`，比得过就留下。
    pub(super) fn consider(&mut self, entries: &[Entry], i: usize, needle: &str, lang: &str) {
        let entry = &entries[i];
        if entry.count == 0 || self.limit == 0 {
            return;
        }
        // 不看显示名时名次的下界；比不过就不必算显示名。
        let Some(place) = entry.best_place(needle) else {
            return;
        };
        if self.beaten(place * 2, entry.count) {
            return;
        }
        let Some((rank, candidate)) = entry.candidate(needle, lang) else {
            return;
        };
        self.heap.push(Found {
            rank,
            candidate,
            index: i,
        });
        if self.heap.len() > self.limit {
            self.heap.pop();
        }
    }

    pub(super) fn into_candidates(self) -> Vec<Candidate> {
        self.heap
            .into_sorted_vec()
            .into_iter()
            .map(|found| found.candidate)
            .collect()
    }
}
