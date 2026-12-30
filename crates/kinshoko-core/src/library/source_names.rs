//! 来源名称（#217，ADR-0012）。
//!
//! - 导入来源为本库标签带来的叫法，例如 Eagle 原有标签“蓝眼睛”。属于本库的来源层：重新迁入时
//!   跟随来源，从不回写来源；单库内优先于默认名称显示，名称偏好又优先于它。
//! - 来源本身不注明语言，按文字判断（[`detect_lang`]）；判断不了的为未注明语言（[`UND`]），
//!   显示时排在其他语言之后。画师可以改某个来源名称的语言。
//! - 原文与外部名称写法相同时（如 `blue eyes` 对 `blue_eyes`）它只是不分语言的标签别名，
//!   不作为来源名称保存。

use std::collections::HashSet;
use std::sync::OnceLock;

use rusqlite::{Connection, Transaction, params};

use super::Error;
use super::tags::LocalizedName;

/// 未注明语言（BCP 47 的 `und`）。
pub const UND: &str = "und";

/// Eagle 迁入带来的来源名称。
pub(super) const EAGLE: &str = "eagle";

fn is_kana(c: char) -> bool {
    // 片假名中点“・”也出现在中文人名里，不当作假名。
    matches!(c, '\u{3040}'..='\u{309F}' | '\u{30A0}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}' | '\u{FF66}'..='\u{FF9F}')
        && c != '\u{30FB}'
}

fn is_hangul(c: char) -> bool {
    matches!(c, '\u{AC00}'..='\u{D7AF}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' | '\u{A960}'..='\u{A97F}' | '\u{D7B0}'..='\u{D7FF}')
}

fn is_han(c: char) -> bool {
    matches!(c, '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}' | '\u{20000}'..='\u{3134F}' | '\u{3005}' | '\u{3007}')
}

fn is_latin(c: char) -> bool {
    c.is_ascii_alphabetic()
        || matches!(c, '\u{00C0}'..='\u{024F}' | '\u{1E00}'..='\u{1EFF}' | '\u{FF21}'..='\u{FF3A}' | '\u{FF41}'..='\u{FF5A}')
}

/// 简体中文不用的汉字字形（`data/han-forms.txt`，由 `tools/han-forms` 从 OpenCC 生成）。
struct HanForms {
    /// 繁体字形，日文也可能这样写，例如“鳴”“貧”“髮”。
    traditional: HashSet<char>,
    /// 日文新字体，例如“髪”“絵”“氷”。
    japanese: HashSet<char>,
}

fn han_forms() -> &'static HanForms {
    static FORMS: OnceLock<HanForms> = OnceLock::new();
    FORMS.get_or_init(|| {
        let mut lines = include_str!("../../data/han-forms.txt").lines();
        assert_eq!(lines.next(), Some("# kinshoko.han-forms 1"));
        let mut forms = HanForms {
            traditional: HashSet::new(),
            japanese: HashSet::new(),
        };
        let mut section = None;
        for line in lines.filter(|l| !l.starts_with('#')) {
            match line {
                "[traditional]" => section = Some(&mut forms.traditional),
                "[japanese]" => section = Some(&mut forms.japanese),
                chars => section
                    .as_deref_mut()
                    .expect("han-forms.txt starts with a section")
                    .extend(chars.chars()),
            }
        }
        forms
    })
}

/// 只有汉字的原文里看得出的字形。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HanScript {
    /// 有日文新字体（或叠字符“々”）：日文。
    Japanese,
    /// 有繁体字形：日文或繁体中文，分不出。
    Traditional,
    /// 都是简体中文也用的字形。
    Common,
}

fn han_script(letters: &[char]) -> HanScript {
    let forms = han_forms();
    if letters
        .iter()
        .any(|c| *c == '\u{3005}' || forms.japanese.contains(c))
    {
        HanScript::Japanese
    } else if letters.iter().any(|c| forms.traditional.contains(c)) {
        HanScript::Traditional
    } else {
        HanScript::Common
    }
}

/// 按文字判断来源名称的语言：含假名为 `ja`；含谚文为 `ko`；只有汉字时看字形：有日文新字体
/// （如“髪”“絵”）为 `ja`，有繁体字形（如“鳴”“髮”）时界面语言是日文或繁体中文就取界面语言，
/// 否则为 [`UND`]（日文和繁体中文分不出），都是简体中文也用的字形时界面语言是中文或日文就取
/// 界面语言，否则为 `zh-CN`；只有拉丁字母、数字与符号为 `en`；混排或其他为 [`UND`]。
/// 数字、空白与标点不影响判断。
pub fn detect_lang(text: &str, ui_lang: &str) -> String {
    if text.chars().any(is_kana) {
        return "ja".into();
    }
    if text.chars().any(is_hangul) {
        return "ko".into();
    }
    let letters: Vec<char> = text.chars().filter(|c| c.is_alphabetic()).collect();
    if !letters.is_empty() && letters.iter().all(|&c| is_han(c)) {
        let mut parts = ui_lang.split(['-', '_']);
        let primary = parts.next().unwrap_or(ui_lang);
        let ja_ui = primary.eq_ignore_ascii_case("ja");
        let zh_ui = primary.eq_ignore_ascii_case("zh");
        let traditional_ui = zh_ui
            && parts.any(|p| {
                ["TW", "HK", "MO", "Hant"]
                    .iter()
                    .any(|t| p.eq_ignore_ascii_case(t))
            });
        return match han_script(&letters) {
            HanScript::Japanese => "ja".into(),
            HanScript::Traditional if ja_ui || traditional_ui => ui_lang.to_owned(),
            HanScript::Traditional => UND.into(),
            HanScript::Common if ja_ui || zh_ui => ui_lang.to_owned(),
            HanScript::Common => "zh-CN".into(),
        };
    }
    if letters.iter().all(|&c| is_latin(c)) && !text.trim().is_empty() {
        return "en".into();
    }
    UND.into()
}

/// 是简体中文：有汉字，没有假名、谚文，汉字里没有繁体字形或日文新字体。可以夹拉丁字母、数字与符号
/// （如“虚拟YouTuber”）。
pub(in crate::library) fn is_simplified_chinese(text: &str) -> bool {
    if text.chars().any(|c| is_kana(c) || is_hangul(c)) {
        return false;
    }
    let han: Vec<char> = text.chars().filter(|&c| is_han(c)).collect();
    !han.is_empty() && han_script(&han) == HanScript::Common
}

/// 记下一个来源名称；已有同一叫法时不动（保留画师改过的语言）。
pub(super) fn insert(
    tx: &Transaction,
    tag_id: &str,
    name: &str,
    lang: &str,
    source: &str,
) -> Result<(), Error> {
    tx.prepare_cached(
        "INSERT OR IGNORE INTO tag_source_name (tag_id, name, lang, source) VALUES (?1, ?2, ?3, ?4)",
    )?
    .execute(params![tag_id, name, lang, source])?;
    Ok(())
}

/// 一个标签的来源名称，按记下的先后。
pub(super) fn load(conn: &Connection, tag_id: &str) -> Result<Vec<LocalizedName>, Error> {
    let mut stmt = conn.prepare_cached(
        "SELECT lang, name FROM tag_source_name WHERE tag_id = ?1 ORDER BY rowid",
    )?;
    let rows = stmt.query_map([tag_id], |r| {
        Ok(LocalizedName {
            lang: r.get(0)?,
            name: r.get(1)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// 单库内显示用的各语言名称：名称偏好 > 来源名称 > 默认名称。每种语言只留一个，
/// 同一语言有多个来源名称时取先记下的；未注明语言的来源名称排在最后。
pub fn compose(
    defaults: &[LocalizedName],
    sources: &[LocalizedName],
    preferences: &[LocalizedName],
) -> Vec<LocalizedName> {
    let mut names: Vec<LocalizedName> = defaults.to_vec();
    let mut overlaid = std::collections::HashSet::new();
    for source in sources.iter().filter(|s| s.lang != UND) {
        if overlaid.insert(source.lang.clone()) {
            names.retain(|n| n.lang != source.lang);
            names.push(source.clone());
        }
    }
    for preference in preferences {
        names.retain(|n| n.lang != preference.lang);
        names.push(preference.clone());
    }
    names.sort_by(|a, b| a.lang.cmp(&b.lang));
    names.retain(|n| n.lang != UND);
    names.extend(sources.iter().filter(|s| s.lang == UND).take(1).cloned());
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_are_judged_by_script() {
        assert_eq!(detect_lang("初音ミク", "zh-CN"), "ja");
        assert_eq!(detect_lang("파란 눈", "zh-CN"), "ko");
        assert_eq!(detect_lang("蓝眼睛", "zh-CN"), "zh-CN");
        assert_eq!(detect_lang("制服", "ja"), "ja");
        assert_eq!(detect_lang("制服", "zh-TW"), "zh-TW");
        assert_eq!(detect_lang("制服", "en"), "zh-CN");
        assert_eq!(detect_lang("cyberpunk", "zh-CN"), "en");
        assert_eq!(detect_lang("Pokémon 2", "zh-CN"), "en");
        assert_eq!(detect_lang("1girl", "zh-CN"), "en");
        assert_eq!(detect_lang("初音・未来", "zh-CN"), "zh-CN");
        assert_eq!(detect_lang("年賀状2026", "zh-CN"), UND);
        assert_eq!(detect_lang("時々2026", "zh-CN"), "ja");
        assert_eq!(detect_lang("蓝发 girl", "zh-CN"), UND);
        assert_eq!(detect_lang("кошка", "zh-CN"), UND);
    }

    #[test]
    fn japanese_forms_are_japanese_whatever_the_interface() {
        for text in [
            "笑顔",
            "金髪",
            "氷菓",
            "仕事絵",
            "白髪",
            "黒水着",
            "転生紀元",
            "時々",
        ] {
            for ui in ["zh-CN", "zh-TW", "en", "ja"] {
                assert_eq!(detect_lang(text, ui), "ja", "{text} {ui}");
            }
        }
    }

    #[test]
    fn traditional_forms_are_not_simplified_chinese() {
        for text in ["鳴潮", "黑髮", "貧乳", "愛彌斯", "達妮婭", "雙馬尾"] {
            assert_eq!(detect_lang(text, "zh-CN"), UND, "{text}");
            assert_eq!(detect_lang(text, "en"), UND, "{text}");
            assert_eq!(detect_lang(text, "ja"), "ja", "{text}");
            assert_eq!(detect_lang(text, "zh-TW"), "zh-TW", "{text}");
            assert_eq!(detect_lang(text, "zh-Hant-HK"), "zh-Hant-HK", "{text}");
        }
    }

    #[test]
    fn simplified_chinese_keeps_its_judgement() {
        // 不在 GB 2312 里、但没有繁简之分的字（人名常用）不算繁体。
        for text in [
            "鸣潮",
            "原神",
            "双马尾",
            "崩坏星穹铁道",
            "乾坤",
            "王喆",
            "李堃",
            "爱弥斯",
        ] {
            assert_eq!(detect_lang(text, "zh-CN"), "zh-CN", "{text}");
            assert_eq!(detect_lang(text, "en"), "zh-CN", "{text}");
        }
    }

    #[test]
    fn simplified_chinese_text_is_recognized() {
        for text in [
            "伊原木吉美",
            "原创",
            "虚拟YouTuber",
            "Fate/GO 10000收藏",
            "乾坤",
        ] {
            assert!(is_simplified_chinese(text), "{text}");
        }
        for text in [
            "鳴潮",
            "金髪",
            "オリジナル",
            "파란 눈",
            "original",
            "",
            "123",
        ] {
            assert!(!is_simplified_chinese(text), "{text}");
        }
    }

    fn n(lang: &str, name: &str) -> LocalizedName {
        LocalizedName {
            lang: lang.into(),
            name: name.into(),
        }
    }

    #[test]
    fn preference_beats_source_name_which_beats_default() {
        let names = compose(
            &[n("zh-CN", "蓝瞳"), n("en", "Blue eyes")],
            &[n("zh-CN", "蓝眼睛"), n("zh-CN", "蓝色眼睛"), n(UND, "x")],
            &[n("en", "Blue")],
        );
        assert_eq!(names, [n("en", "Blue"), n("zh-CN", "蓝眼睛"), n(UND, "x")]);
    }
}
