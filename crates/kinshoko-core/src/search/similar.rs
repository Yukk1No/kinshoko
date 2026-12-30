//! 近似查找的标签展开与个人近似对应表合并。

use super::{Entry, Search, SimilarTag, by_display};
use crate::approx::{ApproxRelation, ApproxSource, BuiltinApproxTable, ordered};
use crate::library::Vocabulary;
use std::collections::{BTreeMap, HashMap};

#[derive(Default)]
pub(super) struct Marks {
    generation: u32,
    seen: Vec<u32>,
}

impl Search {
    /// `primary`（`entries` 下标）各自的相近标签，去掉 `primary` 本身、“只这次”不展开的与
    /// 没有可见的图的；按张数从多到少、再按命名空间与名称排序。
    pub(super) fn similar(
        &self,
        primary: &[usize],
        dismissed: &[String],
        exact: bool,
        lang: &str,
    ) -> Vec<SimilarTag> {
        if exact || primary.is_empty() || self.neighbours.is_empty() {
            return Vec::new();
        }
        let marks = (primary.len() > 16).then(|| {
            let mut marks = self.marks.lock().unwrap_or_else(|e| e.into_inner());
            marks.seen.resize(self.entries.len(), 0);
            marks.generation = marks.generation.wrapping_add(1);
            if marks.generation == 0 {
                marks.seen.fill(0);
                marks.generation = 1;
            }
            for &i in primary {
                marks.seen[i] = marks.generation;
            }
            marks
        });
        let ignored = (dismissed.len() > 16)
            .then(|| dismissed.iter().collect::<std::collections::HashSet<_>>());
        let mut found: BTreeMap<usize, (ApproxSource, Vec<String>)> = BTreeMap::new();
        for &p in primary {
            let Some(near) = self.neighbours.get(&self.entries[p].id) else {
                continue;
            };
            for &(n, source) in near {
                let entry = &self.entries[n];
                if entry.count == 0
                    || marks
                        .as_ref()
                        .map_or_else(|| primary.contains(&n), |m| m.seen[n] == m.generation)
                    || ignored.as_ref().map_or_else(
                        || dismissed.contains(&entry.id),
                        |ids| ids.contains(&entry.id),
                    )
                {
                    continue;
                }
                let slot = found.entry(n).or_insert((source, Vec::new()));
                if source == ApproxSource::Personal {
                    slot.0 = source;
                }
                slot.1.push(self.entries[p].id.clone());
            }
        }
        drop(marks);
        let mut similar: Vec<(u32, SimilarTag)> = found
            .into_iter()
            .map(|(n, (source, of))| {
                (
                    self.entries[n].count,
                    SimilarTag {
                        tag: self.entries[n].label(lang),
                        source,
                        of,
                    },
                )
            })
            .collect();
        similar.sort_by(|(ca, a), (cb, b)| cb.cmp(ca).then_with(|| by_display(&a.tag, &b.tag)));
        similar.into_iter().map(|(_, s)| s).collect()
    }
}

/// 合并两份近似对应表：内置表经外部对应落到库内标签，个人表按标签身份覆盖同一对。
pub(super) fn neighbours(
    entries: &[Entry],
    vocabulary: &Vocabulary,
    builtin: &BuiltinApproxTable,
) -> HashMap<String, Vec<(usize, ApproxSource)>> {
    let index: HashMap<&str, usize> = entries
        .iter()
        .enumerate()
        .map(|(i, e)| (e.id.as_str(), i))
        .collect();
    let by_external: HashMap<&str, usize> = entries
        .iter()
        .enumerate()
        .flat_map(|(i, e)| e.external.iter().map(move |x| (x.as_str(), i)))
        .collect();
    let mut pairs: BTreeMap<(String, String), ApproxSource> = BTreeMap::new();
    for (a, b) in builtin.pairs() {
        if let (Some(&ia), Some(&ib)) = (by_external.get(a), by_external.get(b))
            && ia != ib
        {
            let key = ordered(entries[ia].id.clone(), entries[ib].id.clone());
            pairs.insert(key, ApproxSource::Builtin);
        }
    }
    for entry in &vocabulary.personal_approx {
        if entry.a == entry.b {
            continue;
        }
        let key = ordered(entry.a.clone(), entry.b.clone());
        match entry.relation {
            ApproxRelation::Similar => {
                pairs.insert(key, ApproxSource::Personal);
            }
            ApproxRelation::NotSimilar => {
                pairs.remove(&key);
            }
        }
    }
    let mut neighbours: HashMap<String, Vec<(usize, ApproxSource)>> = HashMap::new();
    for ((a, b), source) in pairs {
        let (Some(&ia), Some(&ib)) = (index.get(a.as_str()), index.get(b.as_str())) else {
            continue;
        };
        neighbours.entry(a).or_default().push((ib, source));
        neighbours.entry(b).or_default().push((ia, source));
    }
    neighbours
}
