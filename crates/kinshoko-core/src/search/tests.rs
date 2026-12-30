use super::*;
use crate::approx::PersonalApprox;
use crate::library::{LocalizedName, SafeModeScope, TagAlias, TagNamespace, VocabularyTag};

#[test]
fn collected_days_start_at_local_midnight_across_daylight_saving() {
    let before_midnight: ZonedDateTime = "2026-03-08T23:59:59-04:00[America/New_York]"
        .parse()
        .unwrap();
    let after_midnight: ZonedDateTime = "2026-03-09T00:00:00-04:00[America/New_York]"
        .parse()
        .unwrap();
    let at = |utc: &str| Some(utc.parse::<jiff::Timestamp>().unwrap().as_millisecond());
    assert_eq!(
        collected_start(&before_midnight, 1),
        at("2026-03-08T05:00:00Z")
    );
    assert_eq!(
        collected_start(&after_midnight, 1),
        at("2026-03-09T04:00:00Z")
    );
    assert_eq!(
        collected_start(&after_midnight, 2),
        at("2026-03-08T05:00:00Z")
    );
}

/// 改写前的候选算法，逐字保留，作为对照。
fn reference(search: &Search, text: &str, lang: &str, limit: usize) -> Vec<Candidate> {
    let needle = fold(text.trim());
    if needle.is_empty() {
        return Vec::new();
    }
    let mut found: Vec<(u8, Candidate)> = search
        .entries
        .iter()
        .filter(|e| e.count > 0)
        .filter_map(|e| {
            let tag = e.label(lang);
            let (rank, via) = e
                .words
                .iter()
                .filter_map(|(folded, original)| {
                    let place = if *folded == needle {
                        0
                    } else if folded.starts_with(&needle) {
                        1
                    } else if folded.contains(&needle) {
                        2
                    } else {
                        return None;
                    };
                    let via = (*original != tag.name).then(|| original.clone());
                    Some((place * 2 + u8::from(via.is_some()), via))
                })
                .min_by_key(|(rank, _)| *rank)?;
            Some((
                rank,
                Candidate {
                    tag,
                    via,
                    count: e.count,
                    source_names: Vec::new(),
                    library_names: Vec::new(),
                },
            ))
        })
        .collect();
    found.sort_by(|(ra, a), (rb, b)| {
        ra.cmp(rb)
            .then(b.count.cmp(&a.count))
            .then(a.tag.name.chars().count().cmp(&b.tag.name.chars().count()))
            .then_with(|| by_display(&a.tag, &b.tag))
    });
    found.truncate(limit);
    found.into_iter().map(|(_, c)| c).collect()
}

fn name(lang: &str, text: &str) -> LocalizedName {
    LocalizedName {
        lang: lang.into(),
        name: text.into(),
    }
}

fn alias(text: &str) -> TagAlias {
    TagAlias {
        name: text.into(),
        lang: None,
    }
}

fn tag(id: &str, names: Vec<LocalizedName>, aliases: Vec<TagAlias>, count: u32) -> VocabularyTag {
    VocabularyTag {
        id: id.into(),
        namespace: TagNamespace::General,
        names,
        aliases,
        external: Vec::new(),
        count,
        source_names: Vec::new(),
    }
}

fn vocabulary(tags: Vec<VocabularyTag>) -> Vocabulary {
    Vocabulary {
        revision: 1,
        tags,
        personal_approx: Vec::new(),
        safe_mode: false,
        safe_mode_scope: SafeModeScope::default(),
    }
}

/// 有意造出大量并列：同名不同命名空间、同张数、全角半角、中日文、别名与显示名重合、没有图的标签。
fn fixture() -> Vocabulary {
    let mut tags = vec![
        tag(
            "blue-eyes",
            vec![
                name("zh-CN", "蓝眼睛"),
                name("en", "blue eyes"),
                name("ja", "青い目"),
            ],
            vec![alias("碧眼"), alias("ＢＬＵＥ")],
            40,
        ),
        tag(
            "blue-sky",
            vec![name("zh-CN", "蓝天"), name("en", "blue sky")],
            vec![alias("sky")],
            40,
        ),
        tag("blue", vec![name("en", "blue")], vec![alias("蓝")], 12),
        tag("blue-zero", vec![name("en", "blue")], Vec::new(), 0),
        tag(
            "sky-character",
            vec![name("en", "Sky")],
            vec![alias("blue sky")],
            12,
        ),
        tag("eye", vec![name("zh-CN", "眼")], vec![alias("eye")], 7),
        tag(
            "eyes",
            vec![name("zh-CN", "眼睛")],
            vec![alias("ｅｙｅｓ")],
            7,
        ),
        tag(
            "eyewear",
            vec![name("en", "eyewear")],
            vec![alias("眼镜")],
            3,
        ),
        tag("untranslated", Vec::new(), Vec::new(), 5),
        tag(
            "long-name",
            vec![
                name("en", "a very long blue name"),
                name("zh-CN", "长长的蓝色名字"),
            ],
            Vec::new(),
            3,
        ),
    ];
    tags[8].external = vec!["blue_hair".into()];
    let mut artist = tag("artist-blue", vec![name("en", "blue")], Vec::new(), 12);
    artist.namespace = TagNamespace::Artist;
    tags.push(artist);
    tags.push(VocabularyTag {
        source_names: vec![name("zh-CN", "来源蓝")],
        ..tag("sourced", vec![name("zh-CN", "默认蓝")], Vec::new(), 9)
    });
    // 一批张数与名称都相近的标签，让早停在并列上也要核对。
    for i in 0..60u32 {
        tags.push(tag(
            &format!("bulk-{i:02}"),
            vec![
                name("en", &format!("blue {}", i % 7)),
                name("zh-CN", &format!("蓝{}", i % 5)),
            ],
            vec![alias(&format!("b{}e", i % 3))],
            i % 4,
        ));
    }
    vocabulary(tags)
}

/// 全部折叠后叫法的每一段子串，加上原文、全角写法和对不上的词。
fn needles(search: &Search) -> Vec<String> {
    let mut out = std::collections::BTreeSet::new();
    for entry in &search.entries {
        for (folded, original) in &entry.words {
            out.insert(original.clone());
            let chars: Vec<char> = folded.chars().collect();
            for len in 1..=chars.len() {
                for window in chars.windows(len) {
                    out.insert(window.iter().collect());
                }
            }
        }
    }
    for extra in [
        "ＢＬＵＥ",
        "Blue",
        " blue ",
        "ｂ",
        "zzz",
        "蓝眼睛睛",
        "eyesx",
        "",
        "  ",
    ] {
        out.insert(extra.to_owned());
    }
    out.into_iter().collect()
}

const LANGS: [&str; 4] = ["zh-CN", "en", "ja", ""];
const LIMITS: [usize; 6] = [0, 1, 2, 3, 8, usize::MAX];

fn assert_same_as_reference(search: &Search, langs: &[&str], limits: &[usize]) {
    for needle in needles(search) {
        for &lang in langs {
            for &limit in limits {
                let expected = reference(search, &needle, lang, limit);
                assert_eq!(
                    search.candidates(&needle, lang, limit),
                    expected,
                    "indexed {needle:?} {lang} {limit}"
                );
                assert_eq!(
                    search.scan_candidates(&needle, lang, limit),
                    expected,
                    "scan {needle:?} {lang} {limit}"
                );
            }
        }
    }
}

#[test]
fn indexed_and_scanned_candidates_match_the_full_scan() {
    let search = Search::new(&fixture(), &BuiltinApproxTable::default());
    assert_same_as_reference(&search, &LANGS, &LIMITS);
}

#[test]
fn candidates_keep_rank_via_and_count() {
    let search = Search::new(&fixture(), &BuiltinApproxTable::default());
    let found = search.candidates("blue", "zh-CN", 4);
    assert_eq!(found, reference(&search, "blue", "zh-CN", 4));
    // 显示名就是 blue 的标签排在经由别名命中的前面；没有图的不列出。
    assert_eq!(found[0].tag.name, "blue");
    assert_eq!(found[0].via, None);
    assert_eq!(found[0].count, 12);
    assert!(found.iter().all(|c| c.tag.id != "blue-zero"));
    let via_alias = search.candidates("blue", "zh-CN", usize::MAX);
    let eyes = via_alias.iter().find(|c| c.tag.id == "blue-eyes").unwrap();
    assert_eq!(eyes.via.as_deref(), Some("ＢＬＵＥ"));
    assert_eq!(eyes.count, 40);
    // 全角与大小写不影响查找。
    assert_eq!(
        search.candidates("ＢＬＵＥ", "zh-CN", 4),
        search.candidates("blue", "zh-CN", 4)
    );
    // 经由别名命中时带上那个叫法。
    let eye = search.candidates("eye", "zh-CN", 1);
    assert_eq!(eye[0].tag.id, "eye");
    assert_eq!(eye[0].via.as_deref(), Some("eye"));
}

#[test]
fn candidates_match_after_a_safe_mode_or_personal_approx_change() {
    let base = fixture();
    let mut safe = base.clone();
    safe.safe_mode = true;
    safe.safe_mode_scope = SafeModeScope::Explicit;
    // 安全模式下的词表：部分标签张数变少或为零。
    for (i, tag) in safe.tags.iter_mut().enumerate() {
        if i % 3 == 0 {
            tag.count /= 2;
        }
    }
    let mut approx = base.clone();
    approx.personal_approx = vec![PersonalApprox {
        a: "blue-eyes".into(),
        b: "blue-sky".into(),
        relation: crate::approx::ApproxRelation::Similar,
    }];
    for vocabulary in [base, safe, approx] {
        let search = Search::new(&vocabulary, &BuiltinApproxTable::default());
        assert_same_as_reference(&search, &LANGS, &LIMITS);
    }
}

/// 线性同余的伪随机数，测试可重现。
struct Lcg(u64);

impl Lcg {
    fn below(&mut self, bound: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % bound
    }

    /// 从一小组中日英字母（含全角）里拼一个短词，好让叫法彼此大量重叠。
    fn word(&mut self) -> String {
        const ALPHABET: [&str; 12] = [
            "a", "b", "e", "ｅ", "蓝", "眼", "青", "い", "-", " ", "A", "目",
        ];
        let len = 1 + self.below(5);
        (0..len)
            .map(|_| ALPHABET[self.below(ALPHABET.len() as u64) as usize])
            .collect()
    }
}

/// 伪随机的词表：张数分布很不均匀，并列很多。
fn generated(size: u32, seed: u64) -> Vocabulary {
    let mut random = Lcg(seed);
    let tags = (0..size)
        .map(|i| {
            let names = (0..random.below(3))
                .map(|k| name(["en", "zh-CN", "ja"][k as usize], &random.word()))
                .collect::<Vec<_>>();
            let aliases = (0..random.below(3))
                .map(|_| alias(&random.word()))
                .collect::<Vec<_>>();
            let count = match random.below(4) {
                0 => 0,
                1 => random.below(3) as u32,
                _ => random.below(50) as u32,
            };
            tag(&format!("t{i:04}"), names, aliases, count)
        })
        .collect();
    vocabulary(tags)
}

#[test]
fn generated_vocabularies_match_the_full_scan() {
    for seed in 1..=3u64 {
        let search = Search::new(&generated(80, seed), &BuiltinApproxTable::default());
        assert_same_as_reference(&search, &["zh-CN", "en"], &[1, 3, usize::MAX]);
    }
}

#[test]
fn large_ids_keep_first_occurrence_and_wide_groups_do_not_leak_marks() {
    let mut v = vocabulary(
        (0..25859)
            .map(|i| tag(&i.to_string(), vec![], vec![], 1))
            .collect(),
    );
    v.tags[1].id = "0".into();
    for (a, b) in [(2, 101), (2, 102), (101, 103), (2, 3)] {
        v.personal_approx.push(PersonalApprox {
            a: a.to_string(),
            b: b.to_string(),
            relation: crate::approx::ApproxRelation::Similar,
        });
    }
    let s = Search::new(&v, &BuiltinApproxTable::default());
    assert_eq!(s.position("0"), Some(0));
    let mut comparisons = 0;
    for i in 25759..25859 {
        let id = i.to_string();
        let linear = s.entries.iter().position(|e| {
            comparisons += 1;
            e.id == id
        });
        assert_eq!(s.position(&id), linear);
    }
    assert_eq!(comparisons, 2_580_950);
    assert_eq!(s.position("missing"), None);
    let dismissed: Vec<_> = (102..202).map(|i| i.to_string()).collect();
    for start in [2, 3, 2] {
        let near = s.similar(&(start..101).collect::<Vec<_>>(), &dismissed, false, "en");
        assert_eq!(near.len(), 1);
        assert_eq!(near[0].tag.id, if start == 2 { "101" } else { "2" });
    }
}

#[test]
fn wide_search_checks_only_direct_edges_and_preserves_primary_order() {
    let mut v = vocabulary(
        (0..300)
            .map(|i| tag(&i.to_string(), vec![], vec![], 1))
            .collect(),
    );
    for p in 0..100 {
        for n in 200..300 {
            v.personal_approx.push(PersonalApprox {
                a: p.to_string(),
                b: n.to_string(),
                relation: crate::approx::ApproxRelation::Similar,
            });
        }
    }
    let s = Search::new(&v, &BuiltinApproxTable::default());
    let primary = (0..100).rev().collect::<Vec<_>>();
    let ignored = (100..200).map(|i| i.to_string()).collect::<Vec<_>>();
    let hits = s.similar(&primary, &ignored, false, "en");
    let of = primary.iter().map(usize::to_string).collect::<Vec<_>>();
    assert_eq!(hits.len(), 100);
    assert!(hits.iter().all(|hit| hit.of == of));
}
