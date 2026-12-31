use std::collections::BTreeSet;
use std::io::Cursor;

use kinshoko_core::library::{
    BrowseScope, ColorQuery, ColorTolerance, CompactPaletteRow, ImagePalette, Library,
    extract_palette,
};
use kinshoko_core::search::{Condition, ConditionTree, Term};
use serde_json::json;

fn samples() -> impl Iterator<Item = u32> {
    let mut state = 0x17ab_cdef_u32;
    std::iter::repeat_with(move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state
    })
}

#[test]
fn orientation_and_compound_sql_match_independent_membership() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "A").unwrap();
    let mut db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    let mut sizes = Vec::new();
    for long in [0, 1, 49, 50, 51, 99, 100, 101, i32::MAX as u32, u32::MAX]
        .into_iter()
        .chain(samples().take(128))
    {
        // Integer pixel slack avoids both multiplication and floating-point rounding.
        let edge = long - long / 50;
        for short in [
            0,
            1,
            edge.saturating_sub(1),
            edge,
            edge.saturating_add(1),
            long,
        ] {
            sizes.extend([(long, short), (short, long)]);
        }
    }
    let tx = db.transaction().unwrap();
    for (i, &(w, h)) in sizes.iter().enumerate() {
        tx.execute(
            "INSERT INTO image(id,sha256,size,format,rel_path,width,height,orientation,original_name,imported_at)
             VALUES (?1,?1,1,'png',?1,?2,?3,1,?1,?4)",
            rusqlite::params![i.to_string(), w, h, (i % 11 + 1) as i64],
        )
        .unwrap();
    }
    tx.commit().unwrap();

    let span = |a, b| Term::Collected {
        after: Some(a),
        before: Some(b),
    };
    let compound = ConditionTree {
        conditions: vec![
            Condition {
                any: vec![span(2, 6), span(8, 11)],
                negate: false,
            },
            Condition {
                any: vec![span(4, 9)],
                negate: true,
            },
        ],
    };
    for name in [None, Some("square"), Some("portrait"), Some("landscape")] {
        let value = json!({"conditions":[], "orientation":name});
        let shape = Library::decode_filter_input(&value.to_string())
            .unwrap()
            .orientation;
        for tree in [&ConditionTree::default(), &compound] {
            let mut expected = BTreeSet::new();
            for (i, &(w, h)) in sizes.iter().enumerate() {
                let class = if w.min(h) == 0 {
                    None
                } else if w.abs_diff(h) <= w.max(h) / 50 {
                    Some("square")
                } else if w > h {
                    Some("landscape")
                } else {
                    Some("portrait")
                };
                if let Some(s) = shape {
                    assert_eq!(s.matches(w, h), class == name, "{w}x{h} {name:?}");
                }
                if (name.is_none() || name == class)
                    && (tree.conditions.is_empty() || matches!(i % 11 + 1, 2 | 3 | 9 | 10))
                {
                    expected.insert(i.to_string());
                }
            }
            let ids = lib
                .filter_image_ids(&BrowseScope::All, tree, shape)
                .unwrap();
            assert_eq!(
                ids.symmetric_difference(&expected).next(),
                None,
                "{name:?} {tree:?}"
            );
        }
    }
}

#[test]
fn legacy_filters_preserve_search_semantics() {
    for exact in [false, true] {
        for negate in [false, true] {
            let mut old = json!({"conditions":[{"any":[{"kind":"collected","withinDays":7}]}]});
            if exact {
                old["exact"] = json!(true);
            }
            if negate {
                old["conditions"][0]["negate"] = json!(true);
            }
            let legacy = Library::decode_filter_input(&old.to_string()).unwrap();
            assert!(legacy.orientation.is_none());
            let canonical = serde_json::to_value(&legacy).unwrap();
            assert!(canonical.get("orientation").is_none());
            assert_eq!(canonical["exact"], exact);
            assert_eq!(canonical["conditions"][0]["negate"], negate);
            for name in ["portrait", "landscape", "square"] {
                old["orientation"] = json!(name);
                let input = Library::decode_filter_input(&old.to_string()).unwrap();
                assert_eq!(input.search, legacy.search);
                assert_eq!(serde_json::to_value(input).unwrap()["orientation"], name);
            }
        }
    }
}

#[test]
fn drafts_preserve_conflicts_longest_phrases_and_unknown_tokens() {
    let phrases = [
        ("横图比例", "landscape"),
        ("WallPaper\tRatio", "landscape"),
        ("縦長", "portrait"),
        ("竖图", "portrait"),
        ("SQUARE", "square"),
        ("正方形", "square"),
    ];
    for (a, first) in phrases {
        for (b, last) in phrases {
            for sep in ["，", "、", ";", "\n\u{3000}"] {
                let text = format!("Sky_1{sep}{a}{sep}4 stars and up{sep}{b}{sep}🌊portrait2");
                let draft = Library::parse_filter_draft(&text);
                assert_eq!(draft.keywords, ["Sky_1", "🌊portrait2"], "{text}");
                assert_eq!(
                    serde_json::to_value(draft.conditions).unwrap(),
                    json!([{"orientation":first},{"minStars":4},{"orientation":last}]),
                    "{text}"
                );
            }
        }
    }
}

fn palette(colors: &[[u8; 3]], alpha: u8) -> ImagePalette {
    let image = image::RgbaImage::from_fn(48, 16, |x, _| {
        let [r, g, b] = colors[x as usize * colors.len() / 48];
        image::Rgba([r, g, b, alpha])
    });
    let mut png = Cursor::new(Vec::new());
    image.write_to(&mut png, image::ImageFormat::Png).unwrap();
    extract_palette(png.get_ref()).unwrap()
}

fn colors() -> Vec<[u8; 3]> {
    let mut colors = vec![[0; 3], [255; 3], [128; 3], [255, 0, 0], [0, 0, 255]];
    colors.extend(samples().take(32).map(|n| {
        let [r, g, b, _] = n.to_le_bytes();
        [r, g, b]
    }));
    colors
}

#[test]
fn canonical_palette_rejects_truncation_and_every_single_bit_flip() {
    let transparent = palette(&[[0; 3]], 0).encode();
    for rgb in colors() {
        for alpha in [0, 255] {
            let p = palette(&[rgb], alpha);
            assert_eq!(p.is_colourless(), alpha == 0);
            let bytes = p.encode();
            if alpha == 0 {
                assert_eq!(bytes, transparent);
            } else {
                assert_eq!(p.slots().next().unwrap().rgb(), rgb);
            }
            assert_eq!(ImagePalette::decode(&bytes).unwrap().encode(), bytes);
            for i in 0..bytes.len() {
                assert!(ImagePalette::decode(&bytes[..i]).is_err());
                for bit in 0..8 {
                    let mut corrupt = bytes;
                    corrupt[i] ^= 1 << bit;
                    assert!(ImagePalette::decode(&corrupt).is_err(), "{i}:{bit}");
                }
            }
        }
    }
}

#[test]
fn compact_scan_preserves_score_bits_and_input_order_including_ties() {
    let colors = colors();
    let mut palettes = vec![palette(&colors, 0)];
    for &rgb in &colors {
        palettes.push(palette(&[rgb], 255));
        palettes.push(palette(&[rgb, colors[3], colors[4]], 255));
        palettes.push(palette(&[rgb], 255));
    }
    let rows: Vec<_> = palettes.iter().map(CompactPaletteRow::from).collect();
    use ColorTolerance::{Broad, Medium, Tight};
    for tolerance in [Tight, Medium, Broad] {
        assert!(ColorQuery::new(&[], tolerance).is_err());
        assert!(ColorQuery::grouped(&colors[..6], &colors[..1], tolerance).is_err());
        for (i, &rgb) in colors.iter().enumerate() {
            let single = ColorQuery::new(&[rgb], tolerance).unwrap();
            assert!(single.score(&palettes[1 + 3 * i]).is_some(), "{rgb:?}");
            for query in [
                single,
                ColorQuery::new(&[rgb, colors[3]], tolerance).unwrap(),
                ColorQuery::grouped(&[rgb], &colors[3..5], tolerance).unwrap(),
                ColorQuery::grouped(&[], &[colors[4], colors[3]], tolerance).unwrap(),
            ] {
                assert!(query.score(&palettes[0]).is_none());
                let expected: Vec<_> = palettes
                    .iter()
                    .enumerate()
                    .filter_map(|(j, p)| Some((j, query.score(p)?.to_bits())))
                    .collect();
                let actual: Vec<_> = query
                    .scan(&rows)
                    .map(|(j, score)| {
                        assert!(score.is_finite());
                        (j, score.to_bits())
                    })
                    .collect();
                assert_eq!(actual, expected, "{rgb:?} {tolerance:?}");
            }
        }
    }
}

#[path = "support/library.rs"]
mod support_library;

#[test]
fn workspace_preserves_wall_order_for_equal_scores_across_pages() {
    use kinshoko_core::WorkspaceSession;
    use kinshoko_core::approx::BuiltinApproxTable;
    use kinshoko_core::library::{SafeMode, SafeModeScope, TagTranslations};
    use kinshoko_core::search::CatalogSearch;
    use kinshoko_core::workspace::{ColorFilter, PendingPage, WorkspaceQuery, WorkspaceScope};

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    let session = WorkspaceSession::new(app, SafeMode::new(true, SafeModeScope::Explicit), search);
    let lib = session
        .with_libraries(|device| device.create(&dir.path().join("lib"), "A"))
        .unwrap();
    session.configure_library(&lib);
    let red = [214, 48, 49];
    // Different PNG dimensions prevent deduplication while preserving identical scores.
    for width in 12..25 {
        let path = dir.path().join(format!("{width}.png"));
        image::RgbImage::from_pixel(width, 16, image::Rgb(red))
            .save(&path)
            .unwrap();
        support_library::import_one(&lib, &path);
    }
    let mut query = WorkspaceQuery {
        scope: WorkspaceScope::All,
        limit: 20,
        ..Default::default()
    };
    let sources = session.uncoloured_sources(true, &query).unwrap();
    session
        .fill_palettes(true, sources, &Default::default(), |_| {})
        .unwrap();
    let browse = |q: &WorkspaceQuery| {
        session
            .browse(true, q, PendingPage::fill_placeholders)
            .unwrap()
    };
    let order: Vec<_> = browse(&query)
        .cards
        .into_iter()
        .map(|c| c.image_id)
        .collect();
    assert_eq!(order.len(), 13);
    query.colors = Some(ColorFilter {
        all: vec![red],
        any: vec![],
        tolerance: ColorTolerance::Medium,
    });
    for limit in [1, 3, 7, 13] {
        query.limit = limit;
        let mut hits = Vec::new();
        loop {
            let page = browse(&query);
            assert!(!page.cards.is_empty());
            hits.extend(page.cards.into_iter().map(|c| c.image_id));
            assert!(hits.len() <= order.len());
            query.cursor = page.next_cursor;
            if query.cursor.is_none() {
                break;
            }
        }
        assert_eq!(hits, order, "limit={limit}");
    }
}
