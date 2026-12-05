use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;

use super::*;
use crate::Library;
use crate::approx::BuiltinApproxTable;
use crate::library::{
    ContentRating, ImageEdit, SafeMode, SafeModeScope, SubscriptionPage, TagTranslations,
};
use crate::search::CatalogSearch;
use crate::subscription::store::{FILE, MovedPage, MovedWork, Outcome, WorkKey, migrations};

const SOURCE: SourceId = SourceId::Pixiv;

fn key<'a>(library_id: &'a str, work_id: &'a str) -> WorkKey<'a> {
    WorkKey {
        library_id,
        source: SOURCE,
        work_id,
    }
}

fn pages(id: &str, page_count: u32) -> WorkPages {
    WorkPages {
        work_id: id.into(),
        page_count,
    }
}

#[test]
fn real_v4_migration_retains_ambiguous_receipts_and_the_v5_index_survives_reopen() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut old = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
        migrations().to_version(&mut old, 4).unwrap();
        old.execute(
            "INSERT INTO received_page VALUES ('away', 'pixiv', '9', 0, 'old-p1', 11)",
            [],
        )
        .unwrap();
    }
    let store = Store::open(dir.path()).unwrap();
    let view = store.collected(SOURCE, &[pages("9", 2)], &[]).unwrap();
    assert_eq!(view[0].coverage, Coverage::Unverified);
    assert_eq!(
        view[0].libraries,
        [ReceiptLibrary {
            library_id: "away".into(),
            name: None,
            pages: vec![]
        }]
    );
    let json = serde_json::to_value(&view).unwrap().to_string();
    assert!(!json.contains("old-p1"));
    assert!(!json.contains("imageId"));

    store
        .record_page(&key("away", "9"), 0, "new-p0", 12)
        .unwrap();
    assert_eq!(
        store.collected(SOURCE, &[pages("9", 2)], &[]).unwrap()[0].coverage,
        Coverage::Unverified
    );
    drop(store);
    let store = Store::open(dir.path()).unwrap();
    let conn = store.conn();
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        8
    );
    let archived: String = conn
        .query_row("SELECT image_id FROM superseded_received_page", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(archived, "old-p1");
    let mut plan = conn
        .prepare(
            "EXPLAIN QUERY PLAN SELECT library_id,page,source_page_verified FROM received_page
         WHERE source=?1 AND work_id IN (SELECT value FROM json_each(?2))",
        )
        .unwrap();
    let lines: Vec<_> = plan
        .query_map(params!["pixiv", r#"["9"]"#], |row| row.get::<_, String>(3))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(lines.iter().any(
        |line| line.contains("SEARCH received_page") && line.contains("received_page_by_work")
    ));
}

#[test]
fn receipt_read_indexes_survive_opening_an_old_store() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut old = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
        migrations().to_version(&mut old, 7).unwrap();
    }
    let store = Store::open(dir.path()).unwrap();
    let conn = store.conn();
    for index in [
        "received_work_preview_by_subscription",
        "received_work_unread",
    ] {
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?1",
                [index],
                |row| row.get(0),
            )
            .unwrap();
        assert!(sql.contains("WHERE"), "{index} should be partial: {sql}");
    }

    let plan = |sql: &str| {
        let mut statement = conn.prepare(sql).unwrap();
        statement
            .query_map([], |row| row.get::<_, String>(3))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    };
    let per_subscription = plan(
        "EXPLAIN QUERY PLAN SELECT library_id, source, work_id, explicit
         FROM received_work
         WHERE subscription_id = 's' AND outcome = 'collected' AND subscription_id != ''
         ORDER BY received_at DESC, work_id DESC, library_id, source",
    );
    assert!(
        per_subscription
            .iter()
            .any(|line| line.contains("received_work_preview_by_subscription")),
        "{per_subscription:?}"
    );
    let scan = plan(
        "EXPLAIN QUERY PLAN SELECT w.subscription_id, w.library_id, p.image_id, w.explicit
         FROM received_work w
         JOIN received_page p ON p.library_id = w.library_id AND p.source = w.source
                              AND p.work_id = w.work_id
         WHERE w.outcome = 'collected' AND w.subscription_id != ''
           AND p.page = (SELECT MIN(q.page) FROM received_page q
                         WHERE q.library_id = w.library_id AND q.source = w.source
                           AND q.work_id = w.work_id)
         ORDER BY w.subscription_id, w.received_at DESC, w.work_id DESC, w.library_id, w.source",
    );
    assert!(
        scan.iter()
            .any(|line| line.contains("received_work_preview_by_subscription")),
        "{scan:?}"
    );
    assert!(
        scan.iter()
            .any(|line| line.contains("SEARCH p") && line.contains("page=?")),
        "scan path should point-lookup the first page by the complete primary key: {scan:?}"
    );
    let unread = plan(
        "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM received_page p
         JOIN received_work w USING (library_id, source, work_id)
         WHERE w.seen = 0 AND w.outcome = 'collected' AND (0 OR w.explicit = 0)",
    );
    assert!(
        unread
            .iter()
            .any(|line| line.contains("received_work_unread")),
        "{unread:?}"
    );
}

#[test]
fn partial_receipts_without_work_rows_are_batched_and_joined_to_registry_names() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    for (lib, page) in [("a", 0), ("a", 2), ("b", 0), ("b", 7)] {
        store.record_page(&key(lib, "3"), page, "id", 15).unwrap();
    }
    let registry = [RegisteredLibrary {
        id: "a".into(),
        name: "Archive".into(),
        root: PathBuf::new(),
    }];
    let rows = store
        .collected(
            SOURCE,
            &[pages("3", 3), pages("4", 1), pages("3", 3)],
            &registry,
        )
        .unwrap();
    assert_eq!(
        rows,
        [
            Received {
                work_id: "3".into(),
                libraries: vec![
                    ReceiptLibrary {
                        library_id: "a".into(),
                        name: Some("Archive".into()),
                        pages: vec![0, 2]
                    },
                    ReceiptLibrary {
                        library_id: "b".into(),
                        name: None,
                        pages: vec![0]
                    },
                ],
                coverage: Coverage::Known { missing: vec![1] },
            },
            Received {
                work_id: "4".into(),
                libraries: vec![],
                coverage: Coverage::Known { missing: vec![0] },
            }
        ]
    );
    assert!(matches!(
        store.collected(SOURCE, &[pages("3", 2), pages("3", 3)], &[]),
        Err(StoreError::InvalidWorkPages)
    ));
    assert!(matches!(
        store.collected(SOURCE, &[pages("3", MAX_PAGES), pages("4", 1)], &[]),
        Err(StoreError::InvalidWorkPages)
    ));
    let over = (0..=MAX_WORKS)
        .map(|id| pages(&id.to_string(), 1))
        .collect::<Vec<_>>();
    assert!(matches!(
        store.collected(SOURCE, &over, &[]),
        Err(StoreError::InvalidWorkPages)
    ));
}

fn import(library: &Library, work_id: &str, page: u32, seed: u8) -> String {
    let mut bytes = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
        2,
        2,
        image::Rgba([seed, 0, 0, 255]),
    ))
    .write_to(&mut bytes, image::ImageFormat::Png)
    .unwrap();
    library
        .import_from_subscription(
            SubscriptionPage {
                source: SOURCE.as_str().into(),
                work_id: work_id.into(),
                page,
                original_name: format!("{work_id}_p{page}.png"),
                page_url: format!("https://www.pixiv.net/artworks/{work_id}"),
                author: None,
                tags: vec![],
                explicit: false,
                collected_at: 0,
            },
            bytes.get_ref(),
        )
        .unwrap()
}

fn add_library(session: &WorkspaceSession, temp: &tempfile::TempDir, name: &str) -> Arc<Library> {
    let library = session
        .with_libraries(|device| device.create(&temp.path().join(name), name))
        .unwrap();
    session.configure_library(&library);
    library
}

#[test]
fn resolution_uses_registration_order_exact_pages_and_effective_cross_library_rating() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("device");
    let search = CatalogSearch::new(
        path.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    let session = WorkspaceSession::new(
        path.clone(),
        SafeMode::new(false, SafeModeScope::Explicit),
        search,
    );
    let store = Store::open(&path).unwrap();
    let a = add_library(&session, &dir, "a");
    let b = add_library(&session, &dir, "b");
    let a_id = &a.info().id;
    let b_id = &b.info().id;
    let a0 = import(&a, "12", 0, 1);
    let a_hidden_duplicate = import(&a, "7", 0, 3);
    let b0 = import(&b, "12", 0, 2);
    let b1 = import(&b, "12", 1, 3);
    for (lib, page, image) in [(a_id, 0, &a0), (b_id, 0, &b0), (b_id, 1, &b1)] {
        store.record_page(&key(lib, "12"), page, image, 0).unwrap();
    }
    let pick = |page, safe| {
        store
            .resolve_collected_reference(
                &session,
                SOURCE,
                &ResolveTarget {
                    work_id: "12".into(),
                    page_count: 2,
                    page,
                },
                safe,
            )
            .unwrap()
    };
    assert!(matches!(pick(Some(0), false), Resolution::Open { card } if card.image_id == a0));
    a.edit(std::slice::from_ref(&a0), &[ImageEdit::Delete])
        .unwrap();
    assert!(matches!(pick(Some(0), false), Resolution::Open { card } if card.image_id == b0));
    b.edit(std::slice::from_ref(&b0), &[ImageEdit::Delete])
        .unwrap();
    assert_eq!(pick(Some(0), false), Resolution::Unavailable);
    assert!(matches!(pick(None, false), Resolution::Open { card } if card.image_id == b1));
    a.edit(
        &[a_hidden_duplicate],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    session
        .visibility()
        .try_commit_safe_mode(|mode| mode.on = true, |_| Ok::<_, ()>(()))
        .unwrap();
    assert_eq!(pick(None, true), Resolution::Unavailable);
    session
        .visibility()
        .try_commit_safe_mode(|mode| mode.on = false, |_| Ok::<_, ()>(()))
        .unwrap();

    // Move only the ledger first. Both copies are usable until the old library is cleaned up.
    let before = import(&a, "42", 0, 4);
    let after = import(&b, "42", 0, 4);
    store.record_page(&key(a_id, "42"), 0, &before, 0).unwrap();
    store
        .record_work(&key(a_id, "42"), "sub", Outcome::Collected, false, 0)
        .unwrap();
    let moved = MovedWork {
        subscription_id: "sub".into(),
        source: "pixiv".into(),
        work_id: "42".into(),
        from_library_id: a_id.clone(),
        to_library_id: b_id.clone(),
        pages: vec![MovedPage {
            page: 0,
            from_image_id: before.clone(),
            to_image_id: after.clone(),
            created: true,
            restored: false,
            layer_existed: false,
        }],
    };
    let moved_target = ResolveTarget {
        work_id: "42".into(),
        page_count: 1,
        page: Some(0),
    };
    store.move_works(std::slice::from_ref(&moved)).unwrap();
    assert!(
        matches!(store.resolve_collected_reference(&session, SOURCE, &moved_target, false).unwrap(),
                     Resolution::Open { card } if card.image_id == after)
    );
    store.move_works(&[moved.reversed()]).unwrap();
    assert!(
        matches!(store.resolve_collected_reference(&session, SOURCE, &moved_target, false).unwrap(),
                     Resolution::Open { card } if card.image_id == before)
    );
    session
        .with_libraries(|device| device.unregister(a_id))
        .unwrap();
    assert_eq!(
        store
            .resolve_collected_reference(&session, SOURCE, &moved_target, false)
            .unwrap(),
        Resolution::Unavailable
    );
}

#[test]
fn rolled_back_receipt_changes_do_not_seed_the_stats_cache_at_the_same_version() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    {
        let conn = store.conn();
        conn.execute(
            "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                         explicit, received_at, seen)
             VALUES ('lib-a', 'pixiv', 'work-a', 'sub-a', 'collected', 0, 100, 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO received_page (library_id, source, work_id, page, image_id,
                                         received_at, source_page_verified)
             VALUES ('lib-a', 'pixiv', 'work-a', 0, 'image-a', 100, 1)",
            [],
        )
        .unwrap();
    }
    assert_eq!(store.previews(4).unwrap()[0].last_received_at, Some(100));
    let receipt_version = |conn: &rusqlite::Connection| {
        conn.query_row(
            "SELECT receipts FROM artist_directory_revision WHERE id = 1",
            [],
            |row| row.get::<_, i64>(0),
        )
        .unwrap()
    };

    {
        let mut conn = store.conn();
        let committed_version = receipt_version(&conn);
        let transaction_version;
        {
            let tx = conn.transaction().unwrap();
            tx.execute(
                "UPDATE received_page SET received_at = 200
                 WHERE library_id = 'lib-a' AND source = 'pixiv' AND work_id = 'work-a'",
                [],
            )
            .unwrap();
            let stats = store.receipt_stats(&tx).unwrap();
            assert_eq!(stats.by_subscription().get("sub-a"), Some(&(1, Some(200))));
            transaction_version = receipt_version(&tx);
            tx.rollback().unwrap();
        }
        assert_eq!(receipt_version(&conn), committed_version);
        // 回滚后版本号回到事务前；这条已提交更新重新用到刚才事务里的同一个版本号，
        // 但不改变 last_received_at。若事务内统计进了缓存，这里会错读成 200。
        conn.execute(
            "UPDATE received_work SET seen = 1
             WHERE library_id = 'lib-a' AND source = 'pixiv' AND work_id = 'work-a'",
            [],
        )
        .unwrap();
        assert_eq!(receipt_version(&conn), transaction_version);
    }

    assert_eq!(store.previews(4).unwrap()[0].last_received_at, Some(100));
}
