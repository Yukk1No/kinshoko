//! 查找（Search）：纯计算模块，不做 I/O（#42“模块与接口”，#54）。
//!
//! 输入是画师在搜索框里组织的条件（[`SearchInput`]）与词表快照（[`Vocabulary`]），
//! 输出是可见的条件树（[`ConditionTree`]），交给 [`crate::Library::browse`] 执行；
//! 打字时的候选下拉由 [`Search::candidates`] 给出。
//!
//! 语义：
//! - 各条件同时满足；一个条件里的各项是“任一”；条件可以“排除”。
//! - 直接输入的文字匹配名称或别名含这段文字的全部标签（不分命名空间），以及参考图自身的
//!   文字（原文件名等，由 Library 决定匹配哪些字段）。候选下拉按命名空间与别名列出候选，
//!   不选就都匹配。
//! - 内容分级（#161）不是标签，但在搜索框里用起来像标签：点选的分级项按有效分级匹配，直接
//!   输入的文字也匹配名称或其他叫法含它的分级（[`rating_candidates`]）。安全模式开启时，含成人
//!   内容的分级不出现在候选中，文字也不匹配它们。
//! - 外部对应不是叫法，不参与匹配（ADR-0003）；尚未翻译的标签按显示出来的外部名称匹配。
//! - 比较前统一做 NFKC 与小写（[`fold`]），全角半角、大小写不影响查找。
//!
//! - 近似查找（#56，ADR-0003）默认开启：标签项与文字项匹配到的标签，按个人近似对应表与
//!   内置近似对应表展开相近标签，作为可见的“任一”放进条件树（`similar`）。个人近似对应表
//!   优先：“相近”补上一对，“不相近”压过内置的同一对。相近关系不传递；没有可见的图的标签
//!   不展开。[`SearchInput::exact`] 改回精确查找；“只这次”不展开的标签记在各项的
//!   `dismissed` 里，只影响本次查找。
//!
//! 安全模式（#60）在 Library 执行条件树时过滤，Search 不参与。
//! 活动资料库的 Search 由 [`SearchCache`] 按（资料库，词表修订号，安全模式）缓存（#76）。

mod cache;
mod catalog;
pub(crate) mod fast_hash;
mod index;
mod ratings;
mod similar;
mod terms;
pub use terms::{
    Condition, ConditionInput, ConditionTree, SearchInput, SimilarTag, Term, TermInput,
};

pub use cache::SearchCache;
pub use catalog::CatalogSearch;
use index::{CandidateIndex, Top};
pub use ratings::{RatingCandidate, RatingLabel, rating_candidates};
use ratings::{matching_ratings, rating_label};

use std::cmp::Ordering;
use std::collections::HashMap;
use std::sync::OnceLock;

use jiff::{ToSpan as _, ZonedDateTime};
use serde::Serialize;
use ts_rs::TS;
use unicode_normalization::UnicodeNormalization;

use crate::approx::{ApproxSource, BuiltinApproxTable};
use crate::library::{SafeMode, TagLabel, Vocabulary, compose_names, display_label};

/// 查找时统一的比较形式：NFKC 后小写。Library 匹配参考图自身的文字时用同一个函数。
pub fn fold(text: &str) -> String {
    text.nfkc().flat_map(char::to_lowercase).collect()
}

/// 搜索框下拉中的一个候选标签。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Candidate {
    pub tag: TagLabel,
    /// 经由别名或其他语言的名称命中时，是那个叫法；按显示名命中时为空。
    pub via: Option<String>,
    /// 有这个标签的参考图张数。
    pub count: u32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub source_names: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    #[ts(as = "Option<Vec<String>>", optional)]
    pub library_names: Vec<String>,
}

/// 词表中一个标签可被查到的叫法。
struct Entry {
    id: String,
    namespace: crate::library::TagNamespace,
    names: Vec<crate::library::LocalizedName>,
    external: Vec<String>,
    count: u32,
    /// 各语言名称（尚未翻译时是显示出来的外部名称）与别名：（[`fold`] 后，原文）。
    words: Vec<(String, String)>,
}

impl Entry {
    fn label(&self, lang: &str) -> TagLabel {
        display_label(&self.id, self.namespace, &self.names, &self.external, lang)
    }

    fn contains(&self, needle: &str) -> bool {
        self.words.iter().any(|(w, _)| w.contains(needle))
    }

    /// 不看显示名时最好的命中位置：完全相同 0、开头相同 1、包含 2；都不含时为空。
    fn best_place(&self, needle: &str) -> Option<u8> {
        self.words
            .iter()
            .filter_map(|(folded, _)| place(folded, needle))
            .min()
    }

    /// 作为候选：没有图、没有叫法含 `needle` 时为空；否则是（名次，候选）。名次是命中位置 × 2，
    /// 经由别名或其他语言的名称命中时再加一；取名次最小的叫法里排在最前的一个。
    fn candidate(&self, needle: &str, lang: &str) -> Option<(u8, Candidate)> {
        if self.count == 0 {
            return None;
        }
        self.best_place(needle)?;
        let tag = self.label(lang);
        let (rank, via) = self
            .words
            .iter()
            .filter_map(|(folded, original)| {
                let place = place(folded, needle)?;
                let via = (*original != tag.name).then(|| original.clone());
                Some((place * 2 + u8::from(via.is_some()), via))
            })
            .min_by_key(|(rank, _)| *rank)?;
        Some((
            rank,
            Candidate {
                tag,
                via,
                count: self.count,
                source_names: Vec::new(),
                library_names: Vec::new(),
            },
        ))
    }
}

/// 折叠后的叫法 `folded` 与 `needle`：完全相同 0、开头相同 1、包含 2，不含时为空。
fn place(folded: &str, needle: &str) -> Option<u8> {
    if folded == needle {
        Some(0)
    } else if folded.starts_with(needle) {
        Some(1)
    } else if folded.contains(needle) {
        Some(2)
    } else {
        None
    }
}

/// 基于一份词表快照的查找。词表修订号不变时可以一直复用。
pub struct Search {
    /// 词表快照所用的视角：安全模式开启时范围内的分级查不到；“R18”按范围。
    safe: SafeMode,
    entries: Vec<Entry>,
    ids: OnceLock<HashMap<String, usize>>,
    marks: std::sync::Mutex<similar::Marks>,
    /// 每个标签的相近标签（`entries` 下标）及来源，已按个人近似对应表优先合并。
    neighbours: HashMap<String, Vec<(usize, ApproxSource)>>,
    /// 候选的前置索引：第一次查候选时建立，之后同一份 Search 的每次击键都复用；只给解析条件用的
    /// Search 不建。标签数超出 `u32` 时为空，逐个扫描。
    index: OnceLock<Option<CandidateIndex>>,
}

impl Search {
    /// 由词表快照（含个人近似对应表）与内置近似对应表建立。
    pub fn new(vocabulary: &Vocabulary, builtin: &BuiltinApproxTable) -> Search {
        let entries: Vec<Entry> = vocabulary
            .tags
            .iter()
            .map(|t| {
                let word = |w: &str| (fold(w), w.to_owned());
                // 本库的来源名称优先于默认名称显示，也都能查到（#217）。
                let names = compose_names(&t.names, &t.source_names, &[]);
                let mut words: Vec<_> = names.iter().map(|n| word(&n.name)).collect();
                if names.is_empty() {
                    let shown = display_label(&t.id, t.namespace, &names, &t.external, "");
                    words.push(word(&shown.name));
                }
                words.extend(t.source_names.iter().map(|n| word(&n.name)));
                words.extend(t.aliases.iter().map(|a| word(&a.name)));
                Entry {
                    id: t.id.clone(),
                    namespace: t.namespace,
                    names,
                    external: t.external.clone(),
                    count: t.count,
                    words,
                }
            })
            .collect();
        let neighbours = similar::neighbours(&entries, vocabulary, builtin);
        Search {
            safe: vocabulary.safe(),
            entries,
            ids: Default::default(),
            marks: Default::default(),
            neighbours,
            index: OnceLock::new(),
        }
    }

    fn position(&self, id: &str) -> Option<usize> {
        if self.entries.len() < 64 {
            return self.entries.iter().position(|e| e.id == id);
        }
        self.ids
            .get_or_init(|| {
                let mut first = HashMap::with_capacity(self.entries.len());
                for (i, e) in self.entries.iter().enumerate() {
                    first.entry(e.id.clone()).or_insert(i);
                }
                first
            })
            .get(id)
            .copied()
    }

    /// 打字时的候选：名称或别名含 `text` 的标签，最多 `limit` 个。同一个词命中多个命名空间
    /// 或别名时各列一个，不替画师选。排序：完全相同 < 开头相同 < 包含，界面语言的名称先于
    /// 别名与其他语言的名称，再按张数从多到少、名称从短到长。没有图的标签不列出。
    pub fn candidates(&self, text: &str, lang: &str, limit: usize) -> Vec<Candidate> {
        let needle = fold(text.trim());
        if needle.is_empty() || limit == 0 {
            return Vec::new();
        }
        if self.entries.len() < 64 {
            return self.scan(&needle, lang, limit);
        }
        match self
            .index
            .get_or_init(|| CandidateIndex::new(&self.entries))
        {
            Some(index) => index.candidates(&self.entries, &needle, lang, limit),
            None => self.scan(&needle, lang, limit),
        }
    }

    #[cfg(test)]
    /// 同 [`Self::candidates`]，但逐个比对、不建前置索引：给只查一次就丢掉的 Search 用。
    pub(crate) fn scan_candidates(&self, text: &str, lang: &str, limit: usize) -> Vec<Candidate> {
        let needle = fold(text.trim());
        if needle.is_empty() || limit == 0 {
            return Vec::new();
        }
        self.scan(&needle, lang, limit)
    }

    fn scan(&self, needle: &str, lang: &str, limit: usize) -> Vec<Candidate> {
        let mut top = Top::new(limit);
        for i in 0..self.entries.len() {
            top.consider(&self.entries, i, needle, lang);
        }
        top.into_candidates()
    }

    /// 把搜索框里的条件解析成可见的条件树，标签名按界面语言 `lang`。
    pub fn resolve(&self, input: &SearchInput, lang: &str) -> ConditionTree {
        self.resolve_with_groups(input, lang, |_| None, &HashMap::new(), None)
    }

    pub(crate) fn resolve_with_groups(
        &self,
        input: &SearchInput,
        lang: &str,
        tag_fallback: impl Fn(&str) -> Option<TagLabel>,
        groups: &HashMap<String, Vec<TagLabel>>,
        now: Option<&ZonedDateTime>,
    ) -> ConditionTree {
        let mut now = now.cloned();
        let conditions = input
            .conditions
            .iter()
            .filter_map(|c| self.condition(c, input.exact, lang, &tag_fallback, groups, &mut now))
            .collect();
        ConditionTree { conditions }
    }

    fn condition(
        &self,
        input: &ConditionInput,
        exact: bool,
        lang: &str,
        tag_fallback: &impl Fn(&str) -> Option<TagLabel>,
        groups: &HashMap<String, Vec<TagLabel>>,
        now: &mut Option<ZonedDateTime>,
    ) -> Option<Condition> {
        let mut any = Vec::new();
        // An explicitly empty group is false, and its exclusion is true.
        let mut expressed = input.any.is_empty();
        for term in &input.any {
            match term {
                TermInput::Text { text, dismissed } => {
                    let text = text.trim();
                    if text.is_empty() {
                        continue;
                    }
                    expressed = true;
                    let needle = fold(text);
                    let matched: Vec<usize> = (0..self.entries.len())
                        .filter(|&i| self.entries[i].contains(&needle))
                        .collect();
                    let mut tags: Vec<TagLabel> = matched
                        .iter()
                        .map(|&i| self.entries[i].label(lang))
                        .collect();
                    tags.sort_by(by_display);
                    any.push(Term::Text {
                        text: text.to_owned(),
                        tags,
                        similar: self.similar(&matched, dismissed, exact, lang),
                        ratings: matching_ratings(&needle, self.safe)
                            .into_iter()
                            .map(|(_, c)| c.rating)
                            .collect(),
                    });
                }
                TermInput::Rating { ratings } => {
                    expressed = true;
                    any.push(Term::Rating {
                        rating: rating_label(ratings, self.safe.scope),
                    });
                }
                TermInput::TaggingUnfinished => {
                    expressed = true;
                    any.push(Term::TaggingUnfinished);
                }
                TermInput::Group { id } => {
                    expressed = true;
                    if let Some(tags) = groups.get(id) {
                        any.push(Term::Group {
                            id: id.clone(),
                            tags: tags.clone(),
                        });
                    }
                }
                TermInput::Folder { id } => {
                    expressed = true;
                    any.push(Term::Folder {
                        id: id.clone(),
                        library_id: None,
                    });
                }
                TermInput::SourceLink { text } => {
                    expressed = true;
                    let text = text.trim();
                    if !text.is_empty() {
                        any.push(Term::SourceLink {
                            text: text.to_owned(),
                        });
                    }
                }
                TermInput::Collected {
                    after,
                    before,
                    within_days,
                } => {
                    expressed = true;
                    if *within_days == Some(0) {
                        continue;
                    }
                    let date_start = within_days.and_then(|days| {
                        collected_start(now.get_or_insert_with(ZonedDateTime::now), days)
                    });
                    any.push(Term::Collected {
                        after: (*after).max(date_start),
                        before: *before,
                    });
                }
                TermInput::Tag { id, dismissed } => {
                    expressed = true;
                    if let Some(i) = self.position(id) {
                        any.push(Term::Tag {
                            tag: self.entries[i].label(lang),
                            similar: self.similar(&[i], dismissed, exact, lang),
                        });
                    } else if let Some(tag) = tag_fallback(id) {
                        any.push(Term::Tag {
                            tag,
                            similar: Vec::new(),
                        });
                    }
                }
            }
        }
        expressed.then_some(Condition {
            any,
            negate: input.negate,
        })
    }
}

/// Include today among the N days and use the local calendar across offset changes.
fn collected_start(now: &ZonedDateTime, days: u32) -> Option<i64> {
    now.date()
        .checked_sub(i64::from(days - 1).days())
        .and_then(|date| date.to_zoned_datetime(now.time_zone().clone()))
        .ok()
        .map(|start| start.timestamp().as_millisecond())
}

fn by_display(a: &TagLabel, b: &TagLabel) -> Ordering {
    (a.namespace, &a.name, &a.id).cmp(&(b.namespace, &b.name, &b.id))
}

#[cfg(test)]
mod tests;
