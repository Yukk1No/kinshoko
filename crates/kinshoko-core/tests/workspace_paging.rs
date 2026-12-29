//! 工作区浏览的结果复用与大图库翻页耗时（#288）。
#[path = "workspace_paging/text.rs"]
mod text;
use image::{Rgba, RgbaImage};
use kinshoko_core::DeviceLibraries;
use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::library::{
    BrowseScope, ContentRating, FactSource, ImageEdit, ImportSource, Library, RatingFact,
    TaggingOutcome,
};
use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};

fn query() -> WorkspaceQuery {
    WorkspaceQuery {
        scope: WorkspaceScope::All,
        conditions: Default::default(),
        cursor: None,
        limit: 1,
        known_placeholders: Vec::new(),
        stack_sets: false,
        ..Default::default()
    }
}

#[path = "workspace_paging/durable.rs"]
mod durable;

/// 同一份字节导入到每个资料库，返回各自的图片 id。
fn files(dir: &std::path::Path, libraries: &[&Library], red: u8) -> Vec<String> {
    let path = dir.join(format!("{red}.png"));
    RgbaImage::from_pixel(4, 3, Rgba([red, 34, 56, 255]))
        .save(&path)
        .unwrap();
    libraries
        .iter()
        .map(|library| {
            library
                .import(ImportSource {
                    paths: vec![path.clone()],
                })
                .wait()
                .items[0]
                .outcome
                .image_id()
                .unwrap()
                .to_owned()
        })
        .collect()
}

#[test]
fn select_all_uses_the_browse_scope_and_is_not_limited_to_the_page() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Library")
        .unwrap();
    let inside = [11, 22].map(|red| files(dir.path(), &[&library], red).remove(0));
    files(dir.path(), &[&library], 33);
    let folder_id = library.create_folder("Folder", None).unwrap();
    let child_id = library.create_folder("Child", Some(&folder_id)).unwrap();
    library
        .edit(
            &inside[..1],
            &[ImageEdit::AddToFolder {
                folder_id: folder_id.clone(),
            }],
        )
        .unwrap();
    library
        .edit(
            &inside[1..],
            &[ImageEdit::AddToFolder {
                folder_id: child_id,
            }],
        )
        .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut query = WorkspaceQuery {
        scope: WorkspaceScope::Library {
            library_id: library.info().id.clone(),
            scope: BrowseScope::FolderTree { id: folder_id },
        },
        ..query()
    };
    let first = workspace
        .browse(&device, &mut catalog, &query, true)
        .unwrap();
    assert_eq!(first.cards.len(), 1);
    query.cursor = Some(first.next_cursor.unwrap());
    let selected = workspace
        .select_all(&device, &mut catalog, &query, true)
        .unwrap();
    assert_eq!(selected.len(), 2);
    assert_eq!(selected[0].id, first.cards[0].id);
    assert!(
        inside
            .iter()
            .all(|id| selected.iter().any(|card| &card.image_id == id))
    );
    assert!(selected.iter().all(|card| card.placeholder.is_none()));
    let chunk = workspace
        .selection_chunk(&device, &mut catalog, &query, true, None)
        .unwrap();
    assert_eq!(chunk.1, selected[..1]);
    let tail = workspace
        .selection_chunk(&device, &mut catalog, &query, true, chunk.0)
        .unwrap();
    assert_eq!(tail.1, selected[1..]);
    assert_eq!(tail.0, None);
    let requested = [selected[1].id.clone(), "absent".to_owned()].into();
    assert_eq!(
        workspace
            .selection_cards(&device, &mut catalog, &query, true, Some(&requested))
            .unwrap(),
        selected[1..]
    );

    query.scope = WorkspaceScope::All;
    assert!(
        workspace
            .select_all(&device, &mut catalog, &query, true)
            .is_err()
    );
}

#[test]
fn browse_can_read_a_page_while_file_import_waits_to_publish() {
    use kinshoko_core::PublicationGate;
    use kinshoko_core::library::LibraryEvent;
    use std::sync::mpsc::RecvTimeoutError;
    use std::time::Duration;

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Library")
        .unwrap();
    files(dir.path(), &[&library], 11);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let page = |workspace: &mut Workspace, catalog: &mut TagCatalog| {
        workspace.browse(&device, catalog, &query(), true).unwrap()
    };

    let path = dir.path().join("next.png");
    RgbaImage::from_pixel(4, 3, Rgba([22, 34, 56, 255]))
        .save(&path)
        .unwrap();
    let gate = PublicationGate::default();
    library.use_package_publication_gate(gate.clone());
    let events = library.events();
    let browse_guard = gate.lock();
    let task = library.import(ImportSource { paths: vec![path] });
    assert!(matches!(
        events.recv_timeout(Duration::from_secs(5)).unwrap(),
        LibraryEvent::TaskProgress { progress, .. } if progress.done == 0 && progress.total == 1
    ));
    // Reaching the final progress event would mean the import published inside the read window.
    assert!(
        matches!(
            events.recv_timeout(Duration::from_secs(1)),
            Err(RecvTimeoutError::Timeout)
        ),
        "file import published while the browse held the publication gate"
    );
    let during = page(&mut workspace, &mut catalog);
    assert_eq!((during.total, during.cards.len()), (1, 1));

    drop(browse_guard);
    assert!(task.wait().items[0].outcome.image_id().is_some());
    let after = page(&mut workspace, &mut catalog);
    assert_eq!((after.total, after.cards.len()), (2, 1));
    println!(
        "First-page totals: {} while import waits, {} after commit",
        during.total, after.total
    );
}

#[test]
fn newest_import_leads_all_images_even_from_a_less_used_library() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let a_ids = [11, 22, 33].map(|red| files(dir.path(), &[&a], red).remove(0));
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = |query| workspace.browse(&device, &mut catalog, &query, false);
    let old_cursor = browse(query()).unwrap().next_cursor.unwrap();

    std::thread::sleep(std::time::Duration::from_millis(20));
    let newest = files(dir.path(), &[&b], 44).remove(0);
    let label = |id: &str| match a_ids.iter().position(|a_id| a_id == id) {
        Some(0) => "A/11.png",
        Some(1) => "A/22.png",
        Some(2) => "A/33.png",
        _ if id == newest => "B/44.png (newest import)",
        _ => panic!("unexpected image {id}"),
    };
    for library in [&a, &b] {
        let scoped = browse(WorkspaceQuery {
            scope: WorkspaceScope::Library {
                library_id: library.info().id.clone(),
                scope: BrowseScope::All,
            },
            limit: 4,
            ..query()
        })
        .unwrap();
        let order: Vec<_> = scoped
            .cards
            .iter()
            .map(|card| label(&card.image_id))
            .collect();
        println!("Library {}: {}", library.info().name, order.join(", "));
        if library.info().id == a.info().id {
            assert_eq!(order, ["A/33.png", "A/22.png", "A/11.png"]);
        } else {
            assert_eq!(order, ["B/44.png (newest import)"]);
        }
    }

    let mut order = Vec::new();
    let mut cursor = None;
    loop {
        let page = browse(WorkspaceQuery { cursor, ..query() }).unwrap();
        assert_eq!(page.total, 4);
        assert_eq!(page.cards.len(), 1);
        order.push(label(&page.cards[0].image_id));
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
    }
    println!("All Images (one card per page): {}", order.join(", "));
    assert_eq!(
        order,
        [
            "B/44.png (newest import)",
            "A/33.png",
            "A/22.png",
            "A/11.png"
        ]
    );
    let expired = browse(WorkspaceQuery {
        cursor: Some(old_cursor),
        ..query()
    })
    .err()
    .unwrap();
    assert!(matches!(
        expired,
        kinshoko_core::tag_catalog::CatalogError::Library(
            kinshoko_core::library::Error::CursorExpired
        )
    ));
}

/// 大图库打开与翻页的分段耗时（#288）：两个资料库各 1000 张，按瀑布流的节奏每页 500 张，
/// 冷启动取第一页、接着翻到底、再从头重读。耗时，手动以 release 运行：
/// `cargo test --release --test integration workspace_paging::large_library -- --ignored --nocapture`。
#[test]
#[ignore]
fn large_library_paging_timings() {
    const PER_LIBRARY: usize = 1000;
    const PAGE: u32 = 500;
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let libraries = ["a", "b"].map(|name| device.create(&dir.path().join(name), name).unwrap());
    for (n, library) in libraries.iter().enumerate() {
        let paths = (0..PER_LIBRARY)
            .map(|i| {
                let i = n * PER_LIBRARY + i;
                let path = dir.path().join("in").join(format!("ref_{i}.png"));
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                RgbaImage::from_fn(2, 2, |x, y| {
                    Rgba([(i % 256) as u8, (i / 256) as u8, x as u8, y as u8])
                })
                .save(&path)
                .unwrap();
                path
            })
            .collect();
        library.import(ImportSource { paths }).wait();
    }
    let ms = |started: std::time::Instant| started.elapsed().as_secs_f64() * 1e3;
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let page = |workspace: &mut Workspace, catalog: &mut TagCatalog, cursor| {
        workspace
            .browse(
                &device,
                catalog,
                &WorkspaceQuery {
                    cursor,
                    limit: PAGE,
                    ..query()
                },
                true,
            )
            .unwrap()
    };
    let started = std::time::Instant::now();
    workspace.status(&device, &mut catalog, true).unwrap();
    let cold_status = ms(started);
    let mut timings = Vec::new();
    for _ in 0..2 {
        let mut cursor = None;
        loop {
            let started = std::time::Instant::now();
            let next = page(&mut workspace, &mut catalog, cursor);
            timings.push(ms(started));
            assert_eq!(next.total as usize, 2 * PER_LIBRARY);
            cursor = next.next_cursor;
            if cursor.is_none() {
                break;
            }
        }
    }
    let started = std::time::Instant::now();
    workspace.status(&device, &mut catalog, true).unwrap();
    let warm_status = ms(started);
    let pages = PER_LIBRARY * 2 / PAGE as usize;
    let fmt = |t: &[f64]| {
        t.iter()
            .map(|t| format!("{t:.1}"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    println!(
        "#288 2x{PER_LIBRARY} images, {PAGE}/page: cold status={cold_status:.1}ms first pass=[{}]ms reload=[{}]ms warm status={warm_status:.1}ms",
        fmt(&timings[..pages]),
        fmt(&timings[pages..])
    );
}
/// 同一组结果（修订号、范围、条件都没变）翻页和从头重读只切片，不再查询、分组、排序（#288）；
/// 资料库一变、安全模式一换就重算。缩略图尺寸不属于结果，换尺寸照样切片，地址按新尺寸给出。
#[test]
fn pages_and_reloads_of_one_result_reuse_it_until_a_revision_changes() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    files(dir.path(), &[&a, &b], 11);
    files(dir.path(), &[&a], 22);
    let id = files(dir.path(), &[&b], 33).remove(0);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = |workspace: &mut Workspace, cursor, safe| {
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery { cursor, ..query() },
                safe,
            )
            .unwrap()
    };
    let first = browse(&mut workspace, None, true);
    let second = browse(&mut workspace, first.next_cursor.clone(), true);
    let again = browse(&mut workspace, None, true);
    assert_eq!(workspace.browse_builds(), 1);
    assert_eq!(again.cards, first.cards);
    assert_ne!(second.cards[0].id, first.cards[0].id);

    // 安全模式换一下是另一组结果；换回来时原来那组还留着。
    browse(&mut workspace, None, false);
    assert_eq!(workspace.browse_builds(), 2);
    browse(&mut workspace, None, true);
    assert_eq!(workspace.browse_builds(), 2);

    b.edit(&[id], &[ImageEdit::Delete]).unwrap();
    let after = browse(&mut workspace, None, true);
    assert_eq!(workspace.browse_builds(), 3);
    assert_eq!(after.total, 2);
}

/// 来源分级在安全模式范围同一侧改动（一般 → 敏感）不推进资料库的修订号（自动打标逐张写分级，
/// 推进就会让翻页游标频繁失效）。按分级查找的游标须另行识别匹配项变化。
#[test]
fn rating_conditions_see_a_source_rating_change_that_stays_on_one_side_of_safe_mode() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let id = files(dir.path(), &[&a], 44).remove(0);
    let rate = |rating| {
        a.replace_source_rating(
            &FactSource::model("test"),
            &id,
            Some(RatingFact {
                rating,
                score: Some(0.9),
            }),
        )
        .unwrap()
    };
    rate(ContentRating::General);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let sensitive = workspace
        .resolve(
            &device,
            &mut catalog,
            &SearchInput {
                conditions: vec![ConditionInput {
                    any: vec![TermInput::Rating {
                        ratings: vec![ContentRating::Sensitive],
                    }],
                    negate: false,
                }],
                exact: true,
            },
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    let mut total = |workspace: &mut Workspace| {
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    conditions: sensitive.clone(),
                    ..query()
                },
                true,
            )
            .unwrap()
            .total
    };
    assert_eq!(total(&mut workspace), 0);
    rate(ContentRating::Sensitive);
    assert_eq!(total(&mut workspace), 1);
}

/// 打标失败的记录变了（记下、单张重试）不推进修订号：特殊条件须识别这些变化（#475）。
#[test]
fn unfinished_tagging_conditions_see_failures_recorded_and_retried() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let id = files(dir.path(), &[&a], 45).remove(0);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let unfinished = workspace
        .resolve(
            &device,
            &mut catalog,
            &SearchInput {
                conditions: vec![ConditionInput {
                    any: vec![TermInput::TaggingUnfinished],
                    negate: false,
                }],
                exact: true,
            },
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    let mut total = |workspace: &mut Workspace| {
        workspace
            .browse(
                &device,
                &mut catalog,
                &WorkspaceQuery {
                    conditions: unfinished.clone(),
                    ..query()
                },
                true,
            )
            .unwrap()
            .total
    };
    assert_eq!(total(&mut workspace), 0);
    a.finish_tagging(
        &FactSource::model("test"),
        &id,
        TaggingOutcome::BadImage("unreadable".into()),
    )
    .unwrap();
    assert_eq!(total(&mut workspace), 1);
    a.edit(std::slice::from_ref(&id), &[ImageEdit::RetryTagging])
        .unwrap();
    assert_eq!(total(&mut workspace), 0);
}

#[test]
fn unfinished_pages_reuse_rows_and_expire_during_placeholder_io() {
    use kinshoko_core::search::{Condition, ConditionTree, Term};
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let lib = device.create(&dir.path().join("lib"), "Library").unwrap();
    let id = files(dir.path(), &[&lib], 33).remove(0);
    files(dir.path(), &[&lib], 44);
    let mut workspace = Workspace::open(&app).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut query = WorkspaceQuery {
        conditions: ConditionTree {
            conditions: vec![Condition {
                any: vec![Term::TaggingUnfinished],
                negate: true,
            }],
        },
        ..query()
    };
    let first = workspace
        .browse(&device, &mut catalog, &query, true)
        .unwrap();
    query.cursor = Some(first.next_cursor.unwrap());
    let pending = workspace
        .browse_rows(&device, &mut catalog, &query, true)
        .unwrap();
    assert_eq!(workspace.browse_builds(), 1);
    lib.finish_tagging(
        &FactSource::model("test"),
        &id,
        TaggingOutcome::BadImage("test".into()),
    )
    .unwrap();
    let expired = workspace
        .confirm(&device, &mut catalog, pending)
        .unwrap_err();
    let stale = workspace
        .browse(&device, &mut catalog, &query, true)
        .unwrap_err();
    for error in [expired, stale] {
        assert!(matches!(
            error,
            kinshoko_core::tag_catalog::CatalogError::Library(
                kinshoko_core::library::Error::CursorExpired
            )
        ));
    }
}
