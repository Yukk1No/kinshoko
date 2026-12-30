//! 按颜色找图（v1.3.1）：浏览、预告、分布与取色预览用的是同一批色卡、同一套评分，都先过位置与
//! 安全模式。只经 `WorkspaceSession` 的对外接口，用临时目录里的真 SQLite 与真文件。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    BrowseScope, ColorQuery, ColorTolerance, ContentRating, ImageEdit, SafeMode, SafeModeScope,
    SubscriptionPage, TagTranslations, extract_palette,
};
use kinshoko_core::search::{CatalogSearch, Condition, ConditionInput, RatingLabel, SearchInput};
use kinshoko_core::search::{Term, TermInput};
use kinshoko_core::session::{PaletteFillEnd, WorkspaceLensError};
use kinshoko_core::workspace::selection::{RangeEdit, SelectionMutation, SelectionSeed};
use kinshoko_core::workspace::{
    ColorFilter, PaletteCoverage, PendingPage, WorkspacePage, WorkspaceQuery, WorkspaceScope,
};
use kinshoko_core::{Library, WorkspaceSession};

#[path = "support/library.rs"]
mod support_library;
use support_library::{import_all, set_rating};

const RED: [u8; 3] = [214, 48, 49];
const BLUE: [u8; 3] = [40, 90, 200];
const GREEN: [u8; 3] = [50, 160, 80];
const YELLOW: [u8; 3] = [240, 200, 40];
const GREY: [u8; 3] = [128, 128, 128];
const TOLERANCES: [ColorTolerance; 3] = [
    ColorTolerance::Tight,
    ColorTolerance::Medium,
    ColorTolerance::Broad,
];

/// 几条横的色带，数字是每条的高度。
type Bands<'a> = &'a [([u8; 3], u32)];

fn paint(bands: Bands<'_>) -> Vec<u8> {
    let height = bands.iter().map(|(_, h)| h).sum();
    let picture = image::RgbImage::from_fn(60, height, |_, y| {
        let mut end = 0;
        let band = bands.iter().find(|(_, h)| {
            end += h;
            y < end
        });
        image::Rgb(band.unwrap().0)
    });
    let mut out = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn filter(all: &[[u8; 3]], any: &[[u8; 3]], tolerance: ColorTolerance) -> ColorFilter {
    ColorFilter {
        all: all.to_vec(),
        any: any.to_vec(),
        tolerance,
    }
}

fn one(color: [u8; 3]) -> ColorFilter {
    filter(&[color], &[], ColorTolerance::Medium)
}

fn at(scope: WorkspaceScope) -> WorkspaceQuery {
    WorkspaceQuery {
        scope,
        limit: 1000,
        ..Default::default()
    }
}

fn everywhere() -> WorkspaceQuery {
    at(WorkspaceScope::All)
}

fn within(library: &Library, scope: BrowseScope) -> WorkspaceQuery {
    at(WorkspaceScope::Library {
        library_id: library.info().id,
        scope,
    })
}

fn colored(query: &WorkspaceQuery, colors: ColorFilter) -> WorkspaceQuery {
    WorkspaceQuery {
        colors: Some(colors),
        ..query.clone()
    }
}

fn rated(rating: ContentRating) -> Condition {
    Condition {
        any: vec![Term::Rating {
            rating: RatingLabel {
                ratings: vec![rating],
                r18: false,
            },
        }],
        negate: false,
    }
}

struct Fixture {
    dir: tempfile::TempDir,
    session: Arc<WorkspaceSession>,
    pictures: std::cell::RefCell<HashMap<String, Vec<u8>>>,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let mode = SafeMode::new(true, SafeModeScope::Explicit);
        Self {
            dir,
            session: Arc::new(WorkspaceSession::new(app, mode, search)),
            pictures: Default::default(),
        }
    }

    fn library(&self, name: &str) -> Arc<Library> {
        let root = self.dir.path().join(name);
        let library = self
            .session
            .with_libraries(|device| device.create(&root, name))
            .unwrap();
        self.session.configure_library(&library);
        library
    }

    /// 按顺序导入，返回图片 id。后导入的在墙上排在前面。
    fn import(&self, library: &Library, pictures: &[Bands<'_>]) -> Vec<String> {
        let mut pictures_by_id = self.pictures.borrow_mut();
        let start = pictures_by_id.len();
        let paths: Vec<PathBuf> = pictures
            .iter()
            .enumerate()
            .map(|(i, bands)| {
                let path = self.dir.path().join(format!("{}.png", start + i));
                std::fs::write(&path, paint(bands)).unwrap();
                path
            })
            .collect();
        import_all(library, &paths)
            .items
            .iter()
            .zip(pictures)
            .map(|(item, bands)| {
                let id = item.outcome.image_id().unwrap().to_owned();
                pictures_by_id.insert(id.clone(), paint(bands));
                id
            })
            .collect()
    }

    fn collect(&self, library: &Library, work: &str, page: u32, bands: Bands<'_>) -> String {
        let meta = SubscriptionPage {
            source: "pixiv".into(),
            work_id: work.into(),
            page,
            original_name: format!("{work}_p{page}.png"),
            page_url: format!("https://www.pixiv.net/artworks/{work}"),
            author: None,
            tags: Vec::new(),
            explicit: false,
            collected_at: 1_700_000_000_000,
        };
        let id = library
            .import_from_subscription(meta, &paint(bands))
            .unwrap();
        self.pictures.borrow_mut().insert(id.clone(), paint(bands));
        id
    }

    fn commit(&self, on: bool) {
        self.session
            .visibility()
            .try_commit_safe_mode(|mode| mode.on = on, |_| Ok::<_, ()>(()))
            .unwrap();
    }

    fn safe(&self) -> bool {
        self.session.safe_mode().current().on
    }

    fn try_browse(&self, query: &WorkspaceQuery) -> Result<WorkspacePage, WorkspaceLensError> {
        self.session
            .browse(self.safe(), query, PendingPage::fill_placeholders)
    }

    fn browse(&self, query: &WorkspaceQuery) -> WorkspacePage {
        self.try_browse(query).unwrap()
    }

    fn found(&self, query: &WorkspaceQuery) -> Vec<String> {
        ids(&self.browse(query))
    }

    /// 从第一页翻到最后，每页 `limit` 格。
    fn walk(&self, query: &WorkspaceQuery, limit: u32) -> Vec<WorkspacePage> {
        let mut pages = vec![self.browse(&WorkspaceQuery {
            limit,
            ..query.clone()
        })];
        while let Some(cursor) = pages.last().unwrap().next_cursor.clone() {
            pages.push(self.browse(&WorkspaceQuery {
                limit,
                cursor: Some(cursor),
                ..query.clone()
            }));
        }
        pages
    }

    fn count(&self, query: &WorkspaceQuery, filters: &[ColorFilter]) -> Vec<u32> {
        self.session
            .count_colors(self.safe(), query, filters)
            .unwrap()
            .counts
    }

    fn coverage(&self, query: &WorkspaceQuery) -> (u32, u32) {
        let palettes = self
            .session
            .count_colors(self.safe(), query, &[])
            .unwrap()
            .palettes;
        (palettes.ready, palettes.pending)
    }

    /// 把这个位置还没有色卡的都补上，返回新写的张数。
    fn fill(&self, query: &WorkspaceQuery) -> usize {
        let sources = self.session.uncoloured_sources(self.safe(), query).unwrap();
        let report = self
            .session
            .fill_palettes(self.safe(), sources, &Arc::<AtomicBool>::default(), |_| {})
            .unwrap();
        assert_eq!(report.end, PaletteFillEnd::Completed);
        assert_eq!(report.failures, []);
        report.filled
    }

    /// 不经工作区另算一遍：`order` 里命中的图，按评分从高到低，同分保持原来的先后。
    fn expected(&self, order: &[String], filter: &ColorFilter) -> Vec<String> {
        let query = ColorQuery::grouped(&filter.all, &filter.any, filter.tolerance).unwrap();
        let pictures = self.pictures.borrow();
        let mut hits: Vec<_> = order
            .iter()
            .filter_map(|id| {
                let card = extract_palette(&pictures[id]).unwrap();
                Some((id.clone(), query.score(&card)?))
            })
            .collect();
        hits.sort_by(|a, b| b.1.total_cmp(&a.1));
        hits.into_iter().map(|(id, _)| id).collect()
    }
}

fn ids(page: &WorkspacePage) -> Vec<String> {
    page.cards.iter().map(|c| c.image_id.clone()).collect()
}

fn code(error: WorkspaceLensError) -> ErrorKind {
    error.into()
}

const MIXED: &[Bands<'static>] = &[
    &[(RED, 60), (BLUE, 40)],
    &[(RED, 20), (GREEN, 80)],
    &[(BLUE, 90), (YELLOW, 10)],
    &[(GREY, 100)],
    &[(RED, 95), (GREY, 5)],
    &[(BLUE, 30), (GREEN, 30), (YELLOW, 40)],
    &[(RED, 40), (YELLOW, 60)],
    &[(GREY, 50), (BLUE, 50)],
];

fn conditions() -> Vec<ColorFilter> {
    type Colors<'a> = &'a [[u8; 3]];
    let groups: [(Colors<'_>, Colors<'_>); 8] = [
        (&[RED], &[]),
        (&[], &[RED]),
        (&[RED, BLUE], &[]),
        (&[], &[RED, BLUE]),
        (&[BLUE], &[YELLOW, GREEN]),
        (&[GREY], &[]),
        (&[RED, BLUE, GREEN], &[]),
        (&[RED], &[BLUE, GREEN, YELLOW, GREY, RED]),
    ];
    TOLERANCES
        .into_iter()
        .flat_map(|t| groups.map(|(all, any)| filter(all, any, t)))
        .collect()
}

#[test]
fn colours_filter_the_wall_and_rank_it_by_score() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, MIXED);
    let place = everywhere();
    let order = f.found(&place);
    assert_eq!(f.fill(&place), MIXED.len());
    let mut hits = 0;
    for colors in conditions() {
        let page = f.browse(&colored(&place, colors.clone()));
        let expected = f.expected(&order, &colors);
        assert_eq!(ids(&page), expected, "{colors:?}");
        assert_eq!(page.total as usize, expected.len());
        let palettes = page.palettes.unwrap();
        assert_eq!((palettes.ready, palettes.pending), (8, 0));
        hits += expected.len();
    }
    assert!(hits > 40, "这些图几乎都没有命中，说明不了什么：{hits}");
    let red = f.found(&colored(&place, one(RED)));
    assert!(red.len() >= 3 && red.len() < order.len());
    assert_ne!(
        red,
        order
            .iter()
            .filter(|id| red.contains(id))
            .cloned()
            .collect::<Vec<_>>()
    );
}

#[test]
fn matching_happens_before_paging() {
    let f = Fixture::new();
    let library = f.library("a");
    // 命中的四张最早收进来，排在墙的最后。
    let reds: [Bands<'_>; 4] = [
        &[(RED, 30), (GREY, 70)],
        &[(RED, 90), (GREY, 10)],
        &[(RED, 50), (GREY, 50)],
        &[(RED, 70), (GREY, 30)],
    ];
    let red = f.import(&library, &reds);
    let greys: Vec<_> = (0..9_u8)
        .map(|i| [([100 + i, 100 + i, 100 + i], 100)])
        .collect();
    f.import(&library, &greys.iter().map(|g| &g[..]).collect::<Vec<_>>());
    let place = everywhere();
    f.fill(&place);
    let query = colored(&place, one(RED));

    let pages = f.walk(&query, 3);
    let sizes: Vec<_> = pages.iter().map(|p| p.cards.len()).collect();
    assert_eq!(sizes, [3, 1]);
    assert!(pages.iter().all(|p| p.total == 4));
    let walked: Vec<_> = pages.iter().flat_map(ids).collect();
    assert_eq!(
        walked,
        [&red[1], &red[3], &red[2], &red[0]].map(String::clone)
    );
    assert_eq!(walked, f.found(&query));
}

#[test]
fn without_colours_the_wall_is_exactly_what_it_was() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, MIXED);
    let place = WorkspaceQuery {
        limit: 3,
        ..everywhere()
    };
    let before = f.browse(&place);
    f.fill(&place);
    f.browse(&colored(&place, one(RED)));
    for cleared in [
        place.clone(),
        colored(&place, filter(&[], &[], ColorTolerance::Broad)),
    ] {
        let after = f.browse(&cleared);
        assert_eq!(after.cards, before.cards);
        assert_eq!(after.next_cursor, before.next_cursor);
        assert_eq!((after.total, after.images), (before.total, before.images));
        assert_eq!(after.palettes, None);
    }
}

#[test]
fn a_preview_counts_what_choosing_it_finds_in_every_place() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    let in_a = f.import(&a, MIXED);
    f.import(&b, &[MIXED[0], &[(RED, 100)], &[(BLUE, 100)]]);
    let outer = a.create_folder("外", None).unwrap();
    let inner = a.create_folder("里", Some(&outer)).unwrap();
    let put = |ids: &[String], folder: &str| {
        a.edit(
            ids,
            &[ImageEdit::AddToFolder {
                folder_id: folder.into(),
            }],
        )
        .unwrap()
    };
    put(&in_a[..3], &outer);
    put(&in_a[3..6], &inner);
    for id in &in_a[..5] {
        set_rating(&a, id, ContentRating::Sensitive);
    }
    a.edit(&in_a[7..], &[ImageEdit::Delete]).unwrap();
    f.fill(&everywhere());
    f.fill(&at(WorkspaceScope::Trash));

    let mut narrowed = everywhere();
    narrowed.conditions.conditions = vec![rated(ContentRating::Sensitive)];
    let mut both = within(&a, BrowseScope::FolderTree { id: outer.clone() });
    both.conditions = narrowed.conditions.clone();
    let places = [
        (everywhere(), 9),
        (within(&a, BrowseScope::All), 7),
        (within(&b, BrowseScope::All), 3),
        (within(&a, BrowseScope::Folder { id: outer.clone() }), 3),
        (within(&a, BrowseScope::FolderTree { id: outer }), 6),
        (within(&a, BrowseScope::Unassigned), 1),
        (narrowed, 5),
        (both, 5),
        (at(WorkspaceScope::Trash), 1),
        (within(&a, BrowseScope::Trash), 1),
    ];
    // 最后一条是去掉全部颜色：预告的就是这个位置的张数。
    let mut candidates = conditions();
    candidates.push(filter(&[], &[], ColorTolerance::Medium));
    for (place, size) in places {
        for stack_sets in [false, true] {
            let place = WorkspaceQuery {
                stack_sets,
                ..place.clone()
            };
            let counts = f.count(&place, &candidates);
            let found: Vec<_> = candidates
                .iter()
                .map(|c| {
                    let page = f.browse(&colored(&place, c.clone()));
                    page.images.unwrap_or(page.total)
                })
                .collect();
            assert_eq!(counts, found, "{place:?}");
            assert_eq!(*counts.last().unwrap(), size, "{place:?}");
            assert_eq!(f.coverage(&place), (size, 0), "{place:?}");
            // 墙上已经有颜色条件时，预告按候选条件整组替换，不和墙上的叠在一起。
            assert_eq!(f.count(&colored(&place, one(GREY)), &candidates), counts);
        }
    }
}

#[test]
fn a_saved_smart_folder_can_be_narrowed_by_colour_without_storing_it() {
    use kinshoko_core::library::{SmartFolderEdit, SmartFolderScope};
    let f = Fixture::new();
    let library = f.library("a");
    let images = f.import(&library, MIXED);
    for id in &images[..5] {
        set_rating(&library, id, ContentRating::Sensitive);
    }
    let input = SearchInput {
        conditions: vec![ConditionInput {
            any: vec![TermInput::Rating {
                ratings: vec![ContentRating::Sensitive],
            }],
            negate: false,
        }],
        exact: true,
    };
    let catalog = f.session.with_catalog(|catalog| catalog.inspect()).unwrap();
    let id = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "敏感".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input,
            },
            catalog,
        )
        .unwrap();
    let place = at(WorkspaceScope::SmartFolder {
        library_id: library.info().id,
        id,
    });
    f.fill(&place);
    let order = f.found(&place);
    assert_eq!(order.len(), 5);
    let saved = library.smart_folders().unwrap();
    for colors in conditions() {
        let found = f.found(&colored(&place, colors.clone()));
        assert_eq!(found, f.expected(&order, &colors));
        assert_eq!(f.count(&place, &[colors]), [found.len() as u32]);
    }
    assert_eq!(library.smart_folders().unwrap(), saved);
}

#[test]
fn five_colours_at_once_count_the_same_as_one_by_one() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, MIXED);
    f.fill(&everywhere());
    for tolerance in TOLERANCES {
        let main = [RED, BLUE, GREEN, YELLOW, GREY].map(|c| filter(&[c], &[], tolerance));
        let together = f.count(&everywhere(), &main);
        let apart: Vec<_> = main
            .iter()
            .map(|c| f.count(&everywhere(), std::slice::from_ref(c))[0])
            .collect();
        let found: Vec<_> = main
            .iter()
            .map(|c| f.browse(&colored(&everywhere(), c.clone())).total)
            .collect();
        assert_eq!(together, apart);
        assert_eq!(together, found);
        assert!(together.iter().all(|&n| n > 0), "{together:?}");
    }
}

#[test]
fn a_set_takes_the_place_of_its_best_hit_and_shows_only_hits() {
    let f = Fixture::new();
    let library = f.library("a");
    let single = f.import(&library, &[&[(RED, 60), (GREY, 40)]]).remove(0);
    // 两页命中，命中得最好的是后一页；中间一页没有红色。
    let p0 = f.collect(&library, "100", 0, &[(RED, 20), (BLUE, 80)]);
    f.collect(&library, "100", 1, &[(BLUE, 100)]);
    let p2 = f.collect(&library, "100", 2, &[(RED, 95), (BLUE, 5)]);
    // 只命中一页的图集照常是单张。
    let lone = f.collect(&library, "200", 0, &[(RED, 40), (BLUE, 60)]);
    f.collect(&library, "200", 1, &[(BLUE, 98), (GREY, 2)]);
    let place = WorkspaceQuery {
        stack_sets: true,
        ..everywhere()
    };
    f.fill(&place);

    let query = colored(&place, one(RED));
    let page = f.browse(&query);
    assert_eq!(ids(&page), [p0.clone(), single.clone(), lone.clone()]);
    assert_eq!((page.total, page.images), (3, Some(4)));
    let set = page.cards[0].set.as_ref().unwrap();
    let pages: Vec<_> = set.pages.iter().map(|p| p.image_id.clone()).collect();
    assert_eq!(pages, [p0.clone(), p2.clone()]);
    assert!(page.cards[1..].iter().all(|card| card.set.is_none()));
    // 预告与色卡进度都按张算。
    assert_eq!(f.count(&place, &[one(RED)]), [4]);
    assert_eq!(f.coverage(&place), (6, 0));
    // 一格一页地翻，每页都有东西，顺序不变。
    let pages = f.walk(&query, 1);
    assert!(pages.iter().all(|p| p.cards.len() == 1));
    let walked: Vec<_> = pages.iter().flat_map(ids).collect();
    assert_eq!(walked, ids(&page));
    // 取色预览给单张，不给一摞。
    let preview = f
        .session
        .color_preview(true, &place, RED, ColorTolerance::Medium, 5)
        .unwrap();
    let shown: Vec<_> = preview.cards.iter().map(|c| c.image_id.clone()).collect();
    assert_eq!((preview.count, shown), (4, vec![p2, single, lone, p0]));
    assert!(preview.cards.iter().all(|c| c.set.is_none()));
}

#[test]
fn sealed_images_leave_no_trace_in_any_count_or_preview() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    let open = f.import(&a, &[&[(RED, 50), (GREY, 50)], &[(BLUE, 100)]]);
    let sealed = f.import(
        &a,
        &[&[(RED, 100)], &[(GREEN, 100)], &[(RED, 90), (GREEN, 10)]],
    );
    // 另一个资料库里的同一份内容没有分级，同样要封住。
    f.import(&b, &[&[(RED, 100)]]);
    for id in &sealed {
        set_rating(&a, id, ContentRating::Explicit);
    }
    f.commit(false);
    f.fill(&everywhere());
    let all = f.session.color_spread(false, &everywhere()).unwrap();
    assert_eq!(f.count(&everywhere(), &[one(RED), one(GREEN)]), [3, 2]);

    f.commit(true);
    let filters = [
        one(RED),
        one(GREEN),
        filter(&[], &[], ColorTolerance::Tight),
    ];
    assert_eq!(f.count(&everywhere(), &filters), [1, 0, 2]);
    assert_eq!(f.count(&within(&b, BrowseScope::All), &filters), [0, 0, 0]);
    assert_eq!(f.coverage(&everywhere()), (2, 0));
    assert_eq!(
        f.found(&colored(&everywhere(), one(RED))),
        [open[0].clone()]
    );
    assert_eq!(f.browse(&colored(&everywhere(), one(GREEN))).total, 0);

    // 分布与资料库里从来没有这几张图时一样。
    let spread = f.session.color_spread(true, &everywhere()).unwrap();
    assert_ne!(spread.hues, all.hues);
    let clean = Fixture::new();
    clean.import(
        &clean.library("a"),
        &[&[(RED, 50), (GREY, 50)], &[(BLUE, 100)]],
    );
    clean.fill(&everywhere());
    let without = clean.session.color_spread(true, &everywhere()).unwrap();
    assert_eq!((spread.hues, spread.greys), (without.hues, without.greys));

    let preview = f
        .session
        .color_preview(true, &everywhere(), RED, ColorTolerance::Broad, 5)
        .unwrap();
    assert_eq!(preview.count, 1);
    assert_eq!(preview.cards.len(), 1);
    assert_eq!(preview.cards[0].image_id, open[0]);

    // 界面的开关与设置不一致时什么都不给。
    let session = &f.session;
    let stale = [
        session.count_colors(false, &everywhere(), &filters).err(),
        session.color_spread(false, &everywhere()).err(),
        session
            .color_preview(false, &everywhere(), RED, ColorTolerance::Broad, 5)
            .err(),
        session.uncoloured_sources(false, &everywhere()).err(),
        session
            .browse(false, &colored(&everywhere(), one(RED)), |_, _| {})
            .err(),
    ];
    for error in stale {
        assert_eq!(code(error.unwrap()), ErrorKind::LensChanged);
    }
}

#[test]
fn sealed_images_are_not_counted_as_pending_or_offered_for_filling() {
    let f = Fixture::new();
    let library = f.library("a");
    let images = f.import(&library, MIXED);
    for id in &images[..3] {
        set_rating(&library, id, ContentRating::Explicit);
    }
    assert_eq!(f.coverage(&everywhere()), (0, 5));
    let offered = f.session.uncoloured_sources(true, &everywhere()).unwrap();
    assert_eq!(offered.len(), 5);
    assert!(offered.iter().all(|s| !images[..3].contains(&s.image_id)));
    assert_eq!(f.fill(&everywhere()), 5);
    assert_eq!(f.coverage(&everywhere()), (5, 0));
    f.commit(false);
    assert_eq!(f.coverage(&everywhere()), (5, 3));
}

#[test]
fn unfinished_palettes_are_counted_and_take_effect_only_when_asked_again() {
    let f = Fixture::new();
    let library = f.library("a");
    let first = f.import(
        &library,
        &[&[(RED, 50), (GREY, 50)], &[(RED, 30), (BLUE, 70)]],
    );
    f.fill(&everywhere());
    let late = f.import(
        &library,
        &[&[(RED, 100)], &[(RED, 80), (BLUE, 20)], &[(GREEN, 100)]],
    );

    let query = WorkspaceQuery {
        limit: 1,
        ..colored(&everywhere(), one(RED))
    };
    let page = f.browse(&query);
    let palettes = page.palettes.unwrap();
    assert_eq!((palettes.ready, palettes.pending), (2, 3));
    assert_eq!((ids(&page), page.total), (vec![first[0].clone()], 2));
    // 界面带着这一批的编号，后台补色期间看到的一切都不变。
    let pinned = WorkspaceQuery {
        palette_version: Some(palettes.version),
        ..query.clone()
    };
    let spread = f.session.color_spread(true, &pinned).unwrap();
    assert_eq!(f.fill(&everywhere()), 3);

    let next = f.browse(&WorkspaceQuery {
        cursor: page.next_cursor.clone(),
        ..query.clone()
    });
    assert_eq!((ids(&next), next.total), (vec![first[1].clone()], 2));
    assert_eq!(next.next_cursor, None);
    let again = f.browse(&pinned);
    assert_eq!(again.cards, page.cards);
    assert_eq!((again.total, again.palettes), (2, page.palettes));
    let counts = f.session.count_colors(true, &pinned, &[one(RED)]).unwrap();
    assert_eq!((counts.counts, counts.palettes), (vec![2], palettes));
    assert_eq!(f.session.color_spread(true, &pinned).unwrap(), spread);

    // 不带编号重新查一次，新的色卡才参加。
    let fresh = f.browse(&WorkspaceQuery {
        limit: 10,
        ..query.clone()
    });
    let now = fresh.palettes.unwrap();
    assert_eq!((now.ready, now.pending), (5, 0));
    assert!(now.version > palettes.version);
    assert_eq!(
        ids(&fresh),
        [&late[0], &late[1], &first[0], &first[1]].map(String::clone)
    );
    assert_eq!(f.count(&everywhere(), &[one(RED)]), [4]);
}

#[test]
fn palettes_already_on_disk_are_used_by_a_new_session() {
    let mut f = Fixture::new();
    let library = f.library("a");
    f.import(&library, MIXED);
    f.fill(&everywhere());
    let query = colored(&everywhere(), one(RED));
    let before = f.found(&query);
    drop(library);
    let search = CatalogSearch::new(
        f.session.device_dir().to_path_buf(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    let mode = f.session.safe_mode().current();
    let dir = f.session.device_dir().to_path_buf();
    f.session = Arc::new(WorkspaceSession::new(dir, mode, search));
    assert_eq!(f.found(&query), before);
    assert_eq!(f.coverage(&everywhere()), (8, 0));
}

#[test]
fn the_spread_follows_hue_and_lightness_of_visible_images() {
    let f = Fixture::new();
    let library = f.library("a");
    let mut pictures = MIXED.to_vec();
    let shades: Vec<_> = [12, 60, 128, 190, 250_u8].map(|v| [([v; 3], 100)]).to_vec();
    pictures.extend(shades.iter().skip(3).map(|s| &s[..]));
    pictures.extend(shades.iter().take(2).map(|s| &s[..]));
    f.import(&library, &pictures);
    f.fill(&everywhere());
    let spread = f.session.color_spread(true, &everywhere()).unwrap();
    assert_eq!((spread.hues.len(), spread.greys.len()), (90, 10));
    assert_eq!(spread.palettes.ready, 12);
    // 红约 25 度、蓝约 262 度、绿约 150 度、黄约 93 度。各有几张图带着这种颜色，山就有多高。
    let near = |degrees: u32| spread.hues[(((degrees + 360 - 335) % 360) / 4) as usize];
    assert_eq!([near(25), near(262), near(150), near(93)], [4, 4, 2, 3]);
    assert_eq!(near(320), 0);
    // 黑白灰的每一级与点它（最窄一档）找到的张数相同。
    for (step, &count) in spread.greys.iter().enumerate() {
        // 这一级正中的灰。CIELAB 明度到 sRGB 灰值。
        let lightness = step as f64 * 10.0 + 5.0;
        let y = if lightness > 8.0 {
            ((lightness + 16.0) / 116.0).powi(3)
        } else {
            lightness / 903.3
        };
        let v = if y <= 0.0031308 {
            12.92 * y
        } else {
            1.055 * y.powf(1.0 / 2.4) - 0.055
        };
        let grey = [(v * 255.0).round() as u8; 3];
        let tight = filter(&[grey], &[], ColorTolerance::Tight);
        assert_eq!(f.count(&everywhere(), &[tight]), [count], "{step}");
    }
    assert_eq!(spread.greys.iter().sum::<u32>(), 6);
    // 位置收窄，分布跟着变。
    let empty = library.create_folder("空", None).unwrap();
    let none = f
        .session
        .color_spread(true, &within(&library, BrowseScope::Folder { id: empty }))
        .unwrap();
    assert_eq!((none.hues, none.greys), (vec![0; 90], vec![0; 10]));
}

#[test]
fn the_eyedropper_shows_the_closest_few_of_all_it_counts() {
    let f = Fixture::new();
    let library = f.library("a");
    let reds: Vec<_> = (1..=9_u32)
        .map(|i| [(RED, i * 10), (GREY, 100 - i * 10)])
        .collect();
    f.import(&library, &reds.iter().map(|r| &r[..]).collect::<Vec<_>>());
    f.fill(&everywhere());
    let whole = f.found(&colored(&everywhere(), one(RED)));
    let query = WorkspaceQuery {
        limit: 100,
        stack_sets: true,
        ..colored(&everywhere(), one(GREEN))
    };
    let preview = f
        .session
        .color_preview(true, &query, RED, ColorTolerance::Medium, 5)
        .unwrap();
    let shown: Vec<_> = preview.cards.iter().map(|c| c.image_id.clone()).collect();
    assert_eq!((preview.count, shown), (9, whole[..5].to_vec()));
    assert_eq!(preview.palettes.ready, 9);
}

#[test]
fn more_than_six_colours_are_refused_everywhere() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, &MIXED[..1]);
    let many = filter(&[RED; 4], &[BLUE; 3], ColorTolerance::Medium);
    let refused = ErrorKind::TooManyColors { limit: 6 };
    let browse = f.try_browse(&colored(&everywhere(), many.clone()));
    assert_eq!(code(browse.unwrap_err()), refused);
    let count = f
        .session
        .count_colors(true, &everywhere(), &[one(RED), many]);
    assert_eq!(code(count.unwrap_err()), refused);
}

#[test]
fn a_selection_on_a_coloured_wall_holds_that_wall() {
    let f = Fixture::new();
    let library = f.library("a");
    let images = f.import(&library, MIXED);
    f.fill(&everywhere());
    let query = colored(&everywhere(), one(RED));
    let wall = f.found(&query);
    assert!(wall.len() < images.len());
    let grant = f.session.grant();
    let summary = f
        .session
        .freeze_selection_from(grant, &query, SelectionSeed::All)
        .unwrap();
    assert_eq!(summary.count, wall.len());
    let first = f
        .session
        .mutate_selection(
            grant,
            summary.handle,
            SelectionMutation::Range {
                revision: summary.revision,
                anchor: 0,
                target: 1,
                edit: RangeEdit::Replace,
            },
        )
        .unwrap();
    let picked = f
        .session
        .resolve_for_action(grant, first.handle, None, 10, |chunk| {
            chunk
                .targets
                .into_iter()
                .map(|t| t.image_id)
                .collect::<Vec<_>>()
        })
        .unwrap();
    assert_eq!(picked, wall[..2]);

    // 切换安全模式后重新投影：还是这面带颜色的墙，没算过色卡的新图不打断它。
    set_rating(&library, &wall[0], ContentRating::Explicit);
    f.commit(false);
    f.import(&library, &[&[(RED, 77), (GREY, 23)]]);
    f.commit(true);
    let kept = f
        .session
        .mutate_selection(
            f.session.grant(),
            first.handle,
            SelectionMutation::Reproject,
        )
        .unwrap();
    assert_eq!(kept.count, 1);
}

#[test]
fn a_broken_palette_cache_is_an_error_not_an_empty_wall() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, &MIXED[..2]);
    let slots = ["palettes-v2.sqlite", "palettes-v2-spare.sqlite"]
        .map(|name| f.session.device_dir().join(name));
    for slot in &slots {
        std::fs::create_dir_all(slot).unwrap();
    }
    let error = f.try_browse(&colored(&everywhere(), one(RED))).unwrap_err();
    assert!(matches!(code(error), ErrorKind::PalettesUnavailable { .. }));
    // 不带颜色的墙不受影响。
    assert_eq!(f.browse(&everywhere()).total, 2);
    for slot in &slots {
        std::fs::remove_dir(slot).unwrap();
    }
    assert_eq!(f.coverage(&everywhere()), (0, 2));
}

#[test]
fn the_wire_form_stays_optional() {
    let query: WorkspaceQuery = serde_json::from_str(r#"{"limit":10}"#).unwrap();
    assert_eq!((&query.colors, query.palette_version), (&None, None));
    let wire = serde_json::to_value(&query).unwrap();
    assert!(wire.get("colors").is_none() && wire.get("paletteVersion").is_none());
    let query: WorkspaceQuery = serde_json::from_value(serde_json::json!({
        "limit": 10,
        "colors": { "all": [[1, 2, 3]], "any": [], "tolerance": "broad" },
        "paletteVersion": 4,
    }))
    .unwrap();
    let colors = filter(&[[1, 2, 3]], &[], ColorTolerance::Broad);
    assert_eq!(
        (query.colors, query.palette_version),
        (Some(colors), Some(4))
    );
    let coverage = PaletteCoverage {
        ready: 1,
        pending: 2,
        version: 3,
    };
    assert_eq!(
        serde_json::to_value(coverage).unwrap(),
        serde_json::json!({"ready": 1, "pending": 2, "version": 3})
    );
}

#[test]
fn colors_batch_preserves_order_groups_and_repeated_slots() {
    let f = Fixture::new();
    let library = f.library("a");
    f.import(&library, MIXED);
    let place = everywhere();
    f.fill(&place);
    let mut filters = conditions();
    filters.push(filter(&[RED, RED], &[], ColorTolerance::Medium));
    filters.extend(filters.clone().into_iter().rev().map(|mut q| {
        q.all.reverse();
        q.any.reverse();
        q
    }));
    filters.insert(1, ColorFilter::default());
    let expected: Vec<_> = filters
        .iter()
        .map(|q| f.browse(&colored(&place, q.clone())).total)
        .collect();
    assert_eq!(f.count(&place, &filters), expected);
}
