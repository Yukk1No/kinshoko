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
            "\u{6a2a}\u{56fe}",
            "\u{6a2a}\u{56fe}\u{6bd4}\u{4f8b}",
            "\u{6a2a}\u{9577}",
            "\u{58c1}\u{7eb8}\u{6bd4}\u{4f8b}",
            "\u{58c1}\u{7d19}\u{6bd4}\u{7387}",
            "landscape",
            "wallpaper ratio",
        ],
    ),
    (
        DraftCondition::Orientation(Orientation::Portrait),
        &["\u{7ad6}\u{56fe}", "\u{7e26}\u{9577}", "portrait"],
    ),
    (
        DraftCondition::Orientation(Orientation::Square),
        &["\u{65b9}\u{56fe}", "\u{6b63}\u{65b9}\u{5f62}", "square"],
    ),
    (
        DraftCondition::MinStars(4),
        &[
            "\u{56db}\u{661f}\u{4ee5}\u{4e0a}",
            "4\u{661f}\u{4ee5}\u{4e0a}",
            "\u{661f}4\u{4ee5}\u{4e0a}",
            "\u{2605}4\u{4ee5}\u{4e0a}",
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
            "\u{4e94}\u{661f}",
            "5\u{661f}",
            "\u{661f}5",
            "\u{2605}5",
            "five stars",
            "5 stars",
            "5-star",
        ],
    ),
    (
        DraftCondition::Unassigned,
        &[
            "\u{672a}\u{5f52}\u{7c7b}",
            "\u{672a}\u{5206}\u{985e}",
            "unassigned",
            "uncategorized",
        ],
    ),
    (
        DraftCondition::LastSevenDays,
        &[
            "\u{6700}\u{8fd1}\u{4e03}\u{5929}",
            "\u{6700}\u{8fd1}7\u{5929}",
            "\u{904e}\u{53bb}7\u{65e5}\u{9593}",
            "\u{76f4}\u{8fd1}7\u{65e5}\u{9593}",
            "last 7 days",
            "last seven days",
        ],
    ),
    (
        DraftCondition::ThisMonth,
        &["\u{672c}\u{6708}", "\u{4eca}\u{6708}", "this month"],
    ),
];

fn word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn recognize(input: &str, start: usize) -> Option<(DraftCondition, usize)> {
    let bytes = input.as_bytes();
    // Do not read the fractional part of a decimal as a standalone rating.
    if bytes[start].is_ascii_digit()
        && start >= 2
        && bytes[start - 1] == b'.'
        && bytes[start - 2].is_ascii_digit()
    {
        return None;
    }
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
            let consumed = if matches!(ch, ' ' | ',' | '\u{ff0c}' | '\u{3001}' | ';' | '\u{ff1b}') {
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

#[test]
fn decimal_ratings_do_not_turn_into_whole_star_suggestions() {
    let draft = Library::parse_filter_draft("4.5 stars 3.4+ stars 4.5\u{661f} 5 stars.");
    assert_eq!(draft.conditions, [DraftCondition::Stars(5)]);
    assert_eq!(
        draft.keywords,
        ["4.5", "stars", "3.4+", "stars", "4.5\u{661f}", "."]
    );
}
