//! Offline suggestions only. No clock, catalog lookup, or implicit query execution.
use super::{Library, orientation::Orientation};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DraftCondition {
    Orientation(Orientation),
    // Artist ratings are distinct from content safety grades.
    Stars(u8),
    MinStars(u8),
    Unassigned,
    LastSevenDays,
    ThisMonth,
}

#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct FilterDraft {
    pub conditions: Vec<DraftCondition>,
    pub keywords: Vec<String>,
}

// 不上界面：本地识别的输入短语
const PHRASES: &[(DraftCondition, &[&str])] = &[
    (
        DraftCondition::Orientation(Orientation::Landscape),
        &[
            "横图",
            "横图比例",
            "横長",
            "壁纸比例",
            "壁紙比率",
            "landscape",
            "wallpaper ratio",
        ],
    ),
    (
        DraftCondition::Orientation(Orientation::Portrait),
        &["竖图", "縦長", "portrait"],
    ),
    (
        DraftCondition::Orientation(Orientation::Square),
        &["方图", "正方形", "square"],
    ),
    (
        DraftCondition::MinStars(4),
        &[
            "四星以上",
            "4星以上",
            "星4以上",
            "★4以上",
            "4 stars or more",
            "4 stars and up",
            "at least 4 stars",
            "four stars or more",
            "4+ stars",
        ],
    ),
    (
        DraftCondition::Stars(5),
        &[
            "五星",
            "5星",
            "星5",
            "★5",
            "five stars",
            "5 stars",
            "5-star",
        ],
    ),
    (
        DraftCondition::Unassigned,
        &["未归类", "未分類", "unassigned", "uncategorized"],
    ),
    (
        DraftCondition::LastSevenDays,
        &[
            "最近七天",
            "最近7天",
            "過去7日間",
            "直近7日間",
            "last 7 days",
            "last seven days",
        ],
    ),
    (DraftCondition::ThisMonth, &["本月", "今月", "this month"]),
];

fn word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn recognize(input: &str, start: usize) -> Option<(DraftCondition, usize)> {
    let bytes = input.as_bytes();
    PHRASES
        .iter()
        .flat_map(|(condition, phrases)| phrases.iter().map(move |s| (*condition, *s)))
        .filter(|(_, phrase)| {
            let end = start + phrase.len();
            input
                .get(start..end)
                .is_some_and(|s| s.eq_ignore_ascii_case(phrase))
                && !(start > 0 && word(bytes[start]) && word(bytes[start - 1]))
                && !(end < bytes.len() && word(bytes[end - 1]) && word(bytes[end]))
        })
        .map(|(condition, phrase)| (condition, phrase.len()))
        .max_by_key(|&(_, len)| len)
}

impl Library {
    /// Keep conflicting suggestions in input order for the editor. Unknown
    /// spans retain spelling and case, including text adjacent to CJK phrases.
    pub fn parse_filter_draft(input: &str) -> FilterDraft {
        let mut draft = FilterDraft::default();
        let normalized = input.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut start = 0;
        let mut pos = 0;
        while pos < normalized.len() {
            let ch = normalized[pos..].chars().next().unwrap();
            let consumed = if matches!(ch, ' ' | ',' | '，' | '、' | ';' | '；') {
                ch.len_utf8()
            } else if let Some((condition, len)) = recognize(&normalized, pos) {
                draft.conditions.push(condition);
                len
            } else {
                pos += ch.len_utf8();
                continue;
            };
            if start < pos {
                draft.keywords.push(normalized[start..pos].to_owned());
            }
            pos += consumed;
            start = pos;
        }
        if start < pos {
            draft.keywords.push(normalized[start..].to_owned());
        }
        draft
    }
}

impl DraftCondition {
    /// Apply an individually accepted suggestion without decoding it again.
    pub fn orientation(self) -> Option<Orientation> {
        match self {
            Self::Orientation(shape) => Some(shape),
            _ => None,
        }
    }
}
