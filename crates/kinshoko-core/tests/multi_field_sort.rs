//! 多字段排序集成测试：覆盖单库与工作区的四字段升降序、确定性平局规则、游标失效、回收站、图集叠放与索引查询计划。

use image::{Rgba, RgbaImage};
use kinshoko_core::library::{
    BrowseQuery, BrowseScope, Error, ImageEdit, ImportSource, SortDirection, SortField, SortSpec,
    SubscriptionPage,
};
use kinshoko_core::tag_catalog::{CatalogError, TagCatalog};
use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};
use kinshoko_core::{DeviceLibraries, Library};
use rusqlite::Connection;

fn png_with_size(w: u32, h: u32, seed: u8) -> Vec<u8> {
    let mut img = RgbaImage::new(w, h);
    for (x, y, px) in img.enumerate_pixels_mut() {
        let v = ((x.wrapping_mul(31) ^ y.wrapping_mul(17) ^ u32::from(seed)) & 0xff) as u8;
        *px = Rgba([v, seed.wrapping_mul(7), v ^ seed, 255]);
    }
    let mut bytes = Vec::new();
    img.write_to(
        &mut std::io::Cursor::new(&mut bytes),
        image::ImageFormat::Png,
    )
    .unwrap();
    bytes
}

fn import_named(
    library: &Library,
    dir: &std::path::Path,
    name: &str,
    w: u32,
    h: u32,
    seed: u8,
) -> String {
    let path = dir.join(name);
    std::fs::write(&path, png_with_size(w, h, seed)).unwrap();
    library
        .import(ImportSource { paths: vec![path] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

fn set_imported_at(library: &Library, id: &str, imported_at: i64) {
    let conn = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    conn.execute(
        "UPDATE image SET imported_at = ?1 WHERE id = ?2",
        rusqlite::params![imported_at, id],
    )
    .unwrap();
}

fn set_size(library: &Library, id: &str, size: i64) {
    let conn = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    conn.execute(
        "UPDATE image SET size = ?1 WHERE id = ?2",
        rusqlite::params![size, id],
    )
    .unwrap();
}

fn set_deleted_at(library: &Library, id: &str, deleted_at: i64) {
    let conn = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    conn.execute(
        "UPDATE image SET deleted_at = ?1 WHERE id = ?2",
        rusqlite::params![deleted_at, id],
    )
    .unwrap();
}

fn browse_all_pages(
    library: &Library,
    scope: BrowseScope,
    sort: Option<SortSpec>,
    limit: u32,
) -> Vec<String> {
    let mut ids = Vec::new();
    let mut cursor = None;
    loop {
        let page = library
            .browse(&BrowseQuery {
                scope: scope.clone(),
                conditions: Default::default(),
                cursor,
                limit,
                thumbnail_px: 256,
                sort,
            })
            .unwrap();
        ids.extend(page.cards.into_iter().map(|c| c.id));
        match page.next_cursor {
            Some(next) => cursor = Some(next),
            None => break,
        }
    }
    ids
}

fn workspace_all_pages(
    ws: &mut Workspace,
    device: &DeviceLibraries,
    catalog: &mut TagCatalog,
    scope: WorkspaceScope,
    sort: Option<SortSpec>,
    stack_sets: bool,
    limit: u32,
) -> Vec<String> {
    let mut ids = Vec::new();
    let mut cursor = None;
    loop {
        let page = ws
            .browse(
                device,
                catalog,
                &WorkspaceQuery {
                    scope: scope.clone(),
                    conditions: Default::default(),
                    cursor,
                    limit,
                    known_placeholders: Vec::new(),
                    stack_sets,
                    sort,
                },
                false,
            )
            .unwrap();
        ids.extend(page.cards.into_iter().map(|c| c.image_id));
        match page.next_cursor {
            Some(next) => cursor = Some(next),
            None => break,
        }
    }
    ids
}

#[test]
fn library_browse_sorts_all_four_fields_both_directions_with_pagination_and_cursor_expiry() {
    let dir = tempfile::tempdir().unwrap();
    let files = dir.path().join("files");
    std::fs::create_dir(&files).unwrap();
    let lib = Library::create(&dir.path().join("lib"), "SortLib").unwrap();

    // 4 images with distinct imported_at, original_name, size, resolution
    let a = import_named(&lib, &files, "charlie.png", 10, 10, 1); // res=100
    let b = import_named(&lib, &files, "alpha.png", 30, 20, 2); // res=600
    let c = import_named(&lib, &files, "delta.png", 20, 20, 3); // res=400
    let d = import_named(&lib, &files, "bravo.png", 40, 30, 4); // res=1200

    set_imported_at(&lib, &a, 2000);
    set_imported_at(&lib, &b, 4000);
    set_imported_at(&lib, &c, 1000);
    set_imported_at(&lib, &d, 3000);

    set_size(&lib, &a, 300);
    set_size(&lib, &b, 100);
    set_size(&lib, &c, 400);
    set_size(&lib, &d, 200);

    // Default (None) -> imported_at DESC: b(4000), d(3000), a(2000), c(1000)
    assert_eq!(
        browse_all_pages(&lib, BrowseScope::All, None, 2),
        vec![b.clone(), d.clone(), a.clone(), c.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::ImportedAt,
                direction: SortDirection::Desc
            }),
            2,
        ),
        vec![b.clone(), d.clone(), a.clone(), c.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::ImportedAt,
                direction: SortDirection::Asc
            }),
            2,
        ),
        vec![c.clone(), a.clone(), d.clone(), b.clone()]
    );

    // Filename: alpha(b) < bravo(d) < charlie(a) < delta(c)
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Asc
            }),
            2,
        ),
        vec![b.clone(), d.clone(), a.clone(), c.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Desc
            }),
            2,
        ),
        vec![c.clone(), a.clone(), d.clone(), b.clone()]
    );

    // FileSize: 100(b) < 200(d) < 300(a) < 400(c)
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::FileSize,
                direction: SortDirection::Asc
            }),
            2,
        ),
        vec![b.clone(), d.clone(), a.clone(), c.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::FileSize,
                direction: SortDirection::Desc
            }),
            2,
        ),
        vec![c.clone(), a.clone(), d.clone(), b.clone()]
    );

    // Resolution: 100(a) < 400(c) < 600(b) < 1200(d)
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Asc
            }),
            2,
        ),
        vec![a.clone(), c.clone(), b.clone(), d.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Desc
            }),
            2,
        ),
        vec![d.clone(), b.clone(), c.clone(), a.clone()]
    );

    // Cursor expiration when sort changes
    let first_page = lib
        .browse(&BrowseQuery {
            scope: BrowseScope::All,
            conditions: Default::default(),
            cursor: None,
            limit: 2,
            thumbnail_px: 256,
            sort: Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Asc,
            }),
        })
        .unwrap();
    let cursor = first_page.next_cursor.expect("expected next cursor");
    let expired = lib.browse(&BrowseQuery {
        scope: BrowseScope::All,
        conditions: Default::default(),
        cursor: Some(cursor),
        limit: 2,
        thumbnail_px: 256,
        sort: Some(SortSpec {
            field: SortField::Filename,
            direction: SortDirection::Desc,
        }),
    });
    assert!(matches!(expired, Err(Error::CursorExpired)));
}

#[test]
fn library_browse_deterministic_tie_breaking_and_trash_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let files = dir.path().join("files");
    std::fs::create_dir(&files).unwrap();
    let lib = Library::create(&dir.path().join("lib"), "TieLib").unwrap();

    // Three images with identical imported_at, size, and resolution
    let first = import_named(&lib, &files, "same.png", 16, 16, 10);
    let second = import_named(&lib, &files, "same2.png", 16, 16, 20);
    let third = import_named(&lib, &files, "same3.png", 16, 16, 30);

    for id in [&first, &second, &third] {
        set_imported_at(&lib, id, 5000);
        set_size(&lib, id, 999);
    }

    // Tied resolution: Desc breaks ties by seq DESC (third, second, first), Asc by seq ASC (first, second, third)
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Desc
            }),
            1,
        ),
        vec![third.clone(), second.clone(), first.clone()]
    );
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Asc
            }),
            1,
        ),
        vec![first.clone(), second.clone(), third.clone()]
    );

    // Move all to Trash with distinct deleted_at
    lib.edit(
        &[first.clone(), second.clone(), third.clone()],
        &[ImageEdit::Delete],
    )
    .unwrap();
    set_deleted_at(&lib, &first, 300);
    set_deleted_at(&lib, &second, 100);
    set_deleted_at(&lib, &third, 200);

    // Omitted sort in Trash defaults to deleted_at DESC: first(300), third(200), second(100)
    assert_eq!(
        browse_all_pages(&lib, BrowseScope::Trash, None, 2),
        vec![first.clone(), third.clone(), second.clone()]
    );

    // Explicit sort in Trash overrides deleted_at order: Filename ASC -> same.png(first), same2.png(second), same3.png(third)
    assert_eq!(
        browse_all_pages(
            &lib,
            BrowseScope::Trash,
            Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Asc
            }),
            2,
        ),
        vec![first.clone(), second.clone(), third.clone()]
    );
}

#[test]
fn sqlite_explain_query_plan_uses_covering_sort_indexes_without_temp_btree() {
    let dir = tempfile::tempdir().unwrap();
    let files = dir.path().join("files");
    std::fs::create_dir(&files).unwrap();
    let lib = Library::create(&dir.path().join("lib"), "IndexLib").unwrap();
    let _ = import_named(&lib, &files, "a.png", 10, 10, 1);
    let _ = import_named(&lib, &files, "b.png", 20, 20, 2);

    let conn = Connection::open(lib.info().root.join("library.sqlite")).unwrap();

    let cases = [
        (
            "imported_at DESC, seq DESC",
            "image_browse_imported_at",
            "(imported_at, seq) < (?1, ?2)",
        ),
        (
            "imported_at ASC, seq ASC",
            "image_browse_imported_at",
            "(imported_at, seq) > (?1, ?2)",
        ),
        (
            "original_name DESC, seq DESC",
            "image_browse_original_name",
            "(original_name, seq) < (?1, ?2)",
        ),
        (
            "original_name ASC, seq ASC",
            "image_browse_original_name",
            "(original_name, seq) > (?1, ?2)",
        ),
        (
            "size DESC, seq DESC",
            "image_browse_size",
            "(size, seq) < (?1, ?2)",
        ),
        (
            "size ASC, seq ASC",
            "image_browse_size",
            "(size, seq) > (?1, ?2)",
        ),
        (
            "width * height DESC, seq DESC",
            "image_browse_resolution",
            "(width * height, seq) < (?1, ?2)",
        ),
        (
            "width * height ASC, seq ASC",
            "image_browse_resolution",
            "(width * height, seq) > (?1, ?2)",
        ),
    ];

    for (order, expected_index, seek) in cases {
        // Page 1 (no seek predicate)
        let sql_p1 = format!(
            "EXPLAIN QUERY PLAN SELECT seq, id, width, height, sha256 FROM image WHERE deleted_at IS NULL AND 1 AND 1 ORDER BY {order} LIMIT 10"
        );
        let plan_p1: Vec<String> = conn
            .prepare(&sql_p1)
            .unwrap()
            .query_map([], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let joined_p1 = plan_p1.join(" | ");
        assert!(
            joined_p1.contains(expected_index),
            "expected index {expected_index} in plan for ORDER BY {order}, got: {joined_p1}"
        );
        assert!(
            !joined_p1.contains("USE TEMP B-TREE FOR ORDER BY"),
            "unexpected temp B-tree sort for ORDER BY {order}: {joined_p1}"
        );

        // Page 2 (keyset seek predicate)
        let sql_p2 = format!(
            "EXPLAIN QUERY PLAN SELECT seq, id, width, height, sha256 FROM image WHERE deleted_at IS NULL AND 1 AND 1 AND {seek} ORDER BY {order} LIMIT 10"
        );
        let plan_p2: Vec<String> = conn
            .prepare(&sql_p2)
            .unwrap()
            .query_map(rusqlite::params![100_i64, 1_i64], |r| r.get::<_, String>(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let joined_p2 = plan_p2.join(" | ");
        assert!(
            joined_p2.contains(expected_index),
            "expected index {expected_index} in seek plan for ORDER BY {order}, got: {joined_p2}"
        );
        assert!(
            !joined_p2.contains("USE TEMP B-TREE FOR ORDER BY"),
            "unexpected temp B-tree sort in seek plan for ORDER BY {order}: {joined_p2}"
        );
    }
}

#[test]
fn workspace_browse_sorts_all_fields_caches_per_sort_and_expires_cursors() {
    let dir = tempfile::tempdir().unwrap();
    let files = dir.path().join("files");
    std::fs::create_dir(&files).unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut ws = Workspace::open(&app).unwrap();

    let lib_a = device.create(&dir.path().join("lib_a"), "LibA").unwrap();
    let lib_b = device.create(&dir.path().join("lib_b"), "LibB").unwrap();

    let id1 = import_named(&lib_a, &files, "charlie.png", 10, 10, 1); // res=100
    let id2 = import_named(&lib_a, &files, "alpha.png", 30, 20, 2); // res=600
    let id3 = import_named(&lib_b, &files, "delta.png", 20, 20, 3); // res=400
    let id4 = import_named(&lib_b, &files, "bravo.png", 40, 30, 4); // res=1200

    set_imported_at(&lib_a, &id1, 2000);
    set_imported_at(&lib_a, &id2, 4000);
    set_imported_at(&lib_b, &id3, 1000);
    set_imported_at(&lib_b, &id4, 3000);

    set_size(&lib_a, &id1, 300);
    set_size(&lib_a, &id2, 100);
    set_size(&lib_b, &id3, 400);
    set_size(&lib_b, &id4, 200);

    // ImportedAt Desc (WallOrder fast path) & Asc (WallOrder reverse fast path)
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            None,
            false,
            2
        ),
        vec![id2.clone(), id4.clone(), id1.clone(), id3.clone()]
    );
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::ImportedAt,
                direction: SortDirection::Asc
            }),
            false,
            2,
        ),
        vec![id3.clone(), id1.clone(), id4.clone(), id2.clone()]
    );

    // Filename Asc & Desc
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Asc
            }),
            false,
            2,
        ),
        vec![id2.clone(), id4.clone(), id1.clone(), id3.clone()]
    );
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::Filename,
                direction: SortDirection::Desc
            }),
            false,
            2,
        ),
        vec![id3.clone(), id1.clone(), id4.clone(), id2.clone()]
    );

    // FileSize Asc & Desc
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::FileSize,
                direction: SortDirection::Asc
            }),
            false,
            2,
        ),
        vec![id2.clone(), id4.clone(), id1.clone(), id3.clone()]
    );
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::FileSize,
                direction: SortDirection::Desc
            }),
            false,
            2,
        ),
        vec![id3.clone(), id1.clone(), id4.clone(), id2.clone()]
    );

    // Resolution Asc & Desc
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Asc
            }),
            false,
            2,
        ),
        vec![id1.clone(), id3.clone(), id2.clone(), id4.clone()]
    );
    assert_eq!(
        workspace_all_pages(
            &mut ws,
            &device,
            &mut catalog,
            WorkspaceScope::All,
            Some(SortSpec {
                field: SortField::Resolution,
                direction: SortDirection::Desc
            }),
            false,
            2,
        ),
        vec![id4.clone(), id2.clone(), id3.clone(), id1.clone()]
    );

    // Caching per sort key: repeating the same sort should not rebuild
    let builds_before = ws.browse_builds();
    let _ = workspace_all_pages(
        &mut ws,
        &device,
        &mut catalog,
        WorkspaceScope::All,
        Some(SortSpec {
            field: SortField::Resolution,
            direction: SortDirection::Desc,
        }),
        false,
        2,
    );
    assert_eq!(ws.browse_builds(), builds_before);

    // Cursor expiration when sort changes in Workspace::browse
    let page1 = ws
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                scope: WorkspaceScope::All,
                conditions: Default::default(),
                cursor: None,
                limit: 2,
                known_placeholders: Vec::new(),
                stack_sets: false,
                sort: Some(SortSpec {
                    field: SortField::FileSize,
                    direction: SortDirection::Desc,
                }),
            },
            false,
        )
        .unwrap();
    let cursor = page1.next_cursor.expect("expected workspace cursor");
    let expired = ws.browse(
        &device,
        &mut catalog,
        &WorkspaceQuery {
            scope: WorkspaceScope::All,
            conditions: Default::default(),
            cursor: Some(cursor),
            limit: 2,
            known_placeholders: Vec::new(),
            stack_sets: false,
            sort: Some(SortSpec {
                field: SortField::FileSize,
                direction: SortDirection::Asc,
            }),
        },
        false,
    );
    assert!(matches!(
        expired,
        Err(CatalogError::Library(Error::CursorExpired))
    ));
}

#[test]
fn workspace_stack_sets_keeps_page_order_at_leading_sorted_position() {
    let dir = tempfile::tempdir().unwrap();
    let files = dir.path().join("files");
    std::fs::create_dir(&files).unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut ws = Workspace::open(&app).unwrap();
    let lib = device
        .create(&dir.path().join("lib"), "StackSortLib")
        .unwrap();

    // Import a 2-page set: page 1 has small resolution (10x10=100), page 2 has large resolution (50x50=2500)
    // And a plain image in between (30x30=900).
    let p1 = lib
        .import_from_subscription(
            SubscriptionPage {
                source: "pixiv".into(),
                work_id: "777".into(),
                page: 1,
                original_name: "777_p1.png".into(),
                page_url: "https://www.pixiv.net/artworks/777".into(),
                author: None,
                tags: Vec::new(),
                explicit: false,
                collected_at: 1_700_000_000_000,
            },
            &png_with_size(10, 10, 11),
        )
        .unwrap();
    let mid = import_named(&lib, &files, "middle.png", 30, 30, 22);
    let p2 = lib
        .import_from_subscription(
            SubscriptionPage {
                source: "pixiv".into(),
                work_id: "777".into(),
                page: 2,
                original_name: "777_p2.png".into(),
                page_url: "https://www.pixiv.net/artworks/777".into(),
                author: None,
                tags: Vec::new(),
                explicit: false,
                collected_at: 1_700_000_000_000,
            },
            &png_with_size(50, 50, 33),
        )
        .unwrap();

    // Resolution DESC: p2(2500) leads, so stack comes BEFORE mid(900); cover is still p1, pages are [p1, p2]
    let desc = ws
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                scope: WorkspaceScope::All,
                conditions: Default::default(),
                cursor: None,
                limit: 10,
                known_placeholders: Vec::new(),
                stack_sets: true,
                sort: Some(SortSpec {
                    field: SortField::Resolution,
                    direction: SortDirection::Desc,
                }),
            },
            false,
        )
        .unwrap();
    assert_eq!(desc.cards.len(), 2);
    assert_eq!(desc.cards[0].image_id, p1);
    let set = desc.cards[0].set.as_ref().expect("expected stacked set");
    assert_eq!(
        set.pages
            .iter()
            .map(|c| c.image_id.as_str())
            .collect::<Vec<_>>(),
        vec![p1.as_str(), p2.as_str()]
    );
    assert_eq!(desc.cards[1].image_id, mid);

    // Resolution ASC: p1(100) leads, so stack ALSO comes before mid(900); cover is still p1, pages [p1, p2]
    // Now add a tiny plain image (5x5=25) so under Resolution ASC it comes BEFORE the stack.
    let tiny = import_named(&lib, &files, "tiny.png", 5, 5, 44);
    let asc = ws
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                scope: WorkspaceScope::All,
                conditions: Default::default(),
                cursor: None,
                limit: 10,
                known_placeholders: Vec::new(),
                stack_sets: true,
                sort: Some(SortSpec {
                    field: SortField::Resolution,
                    direction: SortDirection::Asc,
                }),
            },
            false,
        )
        .unwrap();
    assert_eq!(asc.cards.len(), 3);
    assert_eq!(asc.cards[0].image_id, tiny);
    assert_eq!(asc.cards[1].image_id, p1);
    let set = asc.cards[1].set.as_ref().expect("expected stacked set");
    assert_eq!(
        set.pages
            .iter()
            .map(|c| c.image_id.as_str())
            .collect::<Vec<_>>(),
        vec![p1.as_str(), p2.as_str()]
    );
    assert_eq!(asc.cards[2].image_id, mid);
}

#[test]
fn omitted_sort_deserializes_cleanly_on_both_queries() {
    let wq: WorkspaceQuery = serde_json::from_str(r#"{"limit":20}"#).unwrap();
    assert_eq!(wq.sort, None);
    let bq: BrowseQuery = serde_json::from_str(r#"{"limit":20,"thumbnailPx":256}"#).unwrap();
    assert_eq!(bq.sort, None);
}
