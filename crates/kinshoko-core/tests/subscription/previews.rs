use super::*;

fn insert_receipt(
    f: &Fixture,
    subscription_id: &str,
    library_id: &str,
    work_id: &str,
    received_at: i64,
    pages: &[u32],
    explicit: bool,
) {
    let conn = rusqlite::Connection::open(f._dir.path().join("device/subscriptions.db")).unwrap();
    conn.execute(
        "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                     explicit, received_at, seen)
         VALUES (?1, 'pixiv', ?2, ?3, 'collected', ?4, ?5, 0)",
        rusqlite::params![library_id, work_id, subscription_id, explicit, received_at],
    )
    .unwrap();
    for page in pages {
        conn.execute(
            "INSERT INTO received_page (library_id, source, work_id, page, image_id,
                                        received_at, source_page_verified)
             VALUES (?1, 'pixiv', ?2, ?3, ?4, ?5, 1)",
            rusqlite::params![
                library_id,
                work_id,
                page,
                format!("{library_id}-{work_id}-p{page}"),
                received_at + i64::from(*page)
            ],
        )
        .unwrap();
    }
}

fn insert_tied_source_receipt(f: &Fixture, source: &str) {
    let conn = rusqlite::Connection::open(f._dir.path().join("device/subscriptions.db")).unwrap();
    conn.execute(
        "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                     explicit, received_at, seen)
         VALUES ('lib-a', ?1, 'same-work', ?2, 'collected', 0, 100, 0)",
        rusqlite::params![source, f.subscription.id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO received_page (library_id, source, work_id, page, image_id,
                                     received_at, source_page_verified)
         VALUES ('lib-a', ?1, 'same-work', 0, ?2, 100, 1)",
        rusqlite::params![source, format!("lib-a-{source}-same-work-p0")],
    )
    .unwrap();
}

fn images(preview: &kinshoko_core::subscription::SubscriptionPreview) -> Vec<(String, String)> {
    preview
        .images
        .iter()
        .map(|image| (image.library_id.clone(), image.image_id.clone()))
        .collect()
}

#[test]
fn previews_count_pages_and_show_the_first_page_of_the_newest_works() {
    let f = Fixture::new();
    let mut works = vec![
        work("1", WorkKind::Illustration, false, 1),
        work("2", WorkKind::Illustration, true, 3),
        work("3", WorkKind::Illustration, false, 1),
    ];
    for (i, w) in works.iter_mut().enumerate() {
        w.posted_at += i as i64;
    }
    let mut source = FakeSource::with(works);
    f.check(&mut source).unwrap();

    let previews = f.store.previews(2).unwrap();
    assert_eq!(previews.len(), 1);
    let p = &previews[0];
    assert_eq!(p.subscription_id, f.subscription.id);
    assert_eq!(p.received, 5);
    assert!(p.last_received_at.is_some());
    assert_eq!(p.images.len(), 2);
    let recent = f.store.recent(10).unwrap();
    let first_page = |work: &str| {
        recent
            .iter()
            .find(|r| r.work_id == work && r.page == 0)
            .unwrap()
            .image_id
            .clone()
    };
    // 从新到旧：最后收的作品在前；作品 2 有三页，只带首页。
    let ids: Vec<_> = p.images.iter().map(|i| i.image_id.clone()).collect();
    let newest: Vec<_> = recent
        .iter()
        .filter(|r| r.page == 0)
        .take(2)
        .map(|r| first_page(&r.work_id))
        .collect();
    assert_eq!(ids, newest);
    assert!(
        p.images
            .iter()
            .all(|i| i.explicit == (i.image_id == first_page("2")))
    );
}

#[test]
fn previews_use_the_smallest_collected_page_when_page_zero_is_missing() {
    let f = Fixture::new();
    insert_receipt(
        &f,
        &f.subscription.id,
        "lib-a",
        "sparse",
        100,
        &[3, 1],
        false,
    );

    let previews = f.store.previews(4).unwrap();
    assert_eq!(previews.len(), 1);
    let p = &previews[0];
    assert_eq!(p.received, 2);
    assert_eq!(p.last_received_at, Some(103));
    assert_eq!(images(p), [("lib-a".into(), "lib-a-sparse-p1".into())]);
}

#[test]
fn works_without_any_collected_page_do_not_take_a_preview_slot() {
    let f = Fixture::new();
    insert_receipt(&f, &f.subscription.id, "lib-a", "older", 100, &[0], false);
    insert_receipt(&f, &f.subscription.id, "lib-a", "oldest", 90, &[0], false);
    insert_receipt(&f, &f.subscription.id, "lib-a", "empty", 200, &[], false);
    for n in 0..20 {
        insert_receipt(
            &f,
            &f.subscription.id,
            "lib-a",
            &format!("earlier-{n}"),
            10 + n,
            &[0],
            false,
        );
    }

    let previews = f.store.previews(2).unwrap();
    assert_eq!(
        images(&previews[0]),
        [
            ("lib-a".into(), "lib-a-older-p0".into()),
            ("lib-a".into(), "lib-a-oldest-p0".into())
        ]
    );
}

#[test]
fn tied_collection_times_have_a_defined_work_library_and_source_order() {
    let f = Fixture::new();
    insert_receipt(&f, &f.subscription.id, "lib-a", "work-a", 100, &[0], false);
    insert_receipt(&f, &f.subscription.id, "lib-a", "work-b", 100, &[0], false);
    insert_receipt(&f, &f.subscription.id, "lib-b", "work-c", 200, &[0], false);
    insert_receipt(&f, &f.subscription.id, "lib-a", "work-c", 200, &[0], false);

    let previews = f.store.previews(4).unwrap();
    assert_eq!(
        images(&previews[0]),
        [
            ("lib-a".into(), "lib-a-work-c-p0".into()),
            ("lib-b".into(), "lib-b-work-c-p0".into()),
            ("lib-a".into(), "lib-a-work-b-p0".into()),
            ("lib-a".into(), "lib-a-work-a-p0".into())
        ]
    );
}

#[test]
fn tied_collection_times_order_sources_in_ascending_order() {
    let f = Fixture::new();
    for source in ["z-source", "a-source"] {
        insert_tied_source_receipt(&f, source);
    }
    let previews = f.store.previews(2).unwrap();
    assert_eq!(
        images(&previews[0]),
        [
            ("lib-a".into(), "lib-a-a-source-same-work-p0".into()),
            ("lib-a".into(), "lib-a-z-source-same-work-p0".into())
        ]
    );
}

#[test]
fn hand_collected_rows_stay_out_and_do_not_shadow_the_subscriptions_copy() {
    let f = Fixture::new();
    insert_receipt(&f, "", "lib-hand", "same-work", 300, &[0], false);
    assert!(f.store.previews(4).unwrap().is_empty());

    insert_receipt(
        &f,
        &f.subscription.id,
        "lib-a",
        "same-work",
        100,
        &[0],
        false,
    );
    let previews = f.store.previews(4).unwrap();
    assert_eq!(
        images(&previews[0]),
        [("lib-a".into(), "lib-a-same-work-p0".into())]
    );
}

#[test]
fn previews_still_cover_every_subscription_when_the_scan_path_is_used() {
    let f = Fixture::new();
    for n in 0..129 {
        let id = format!("scan-{n:03}");
        insert_receipt(
            &f,
            &id,
            "lib-a",
            &format!("work-{n:03}"),
            100 + n,
            &[0],
            false,
        );
    }

    let previews = f.store.previews(2).unwrap();
    assert_eq!(previews.len(), 129);
    for (n, preview) in previews.iter().enumerate() {
        assert_eq!(preview.subscription_id, format!("scan-{n:03}"));
        assert_eq!(
            images(preview),
            [("lib-a".into(), format!("lib-a-work-{n:03}-p0"))]
        );
    }
}

#[test]
fn scan_path_uses_the_smallest_page_of_multi_page_works() {
    let f = Fixture::new();
    let pages: Vec<u32> = (4..20).collect();
    for n in 0..9 {
        let id = format!("multi-scan-{n}");
        insert_receipt(
            &f,
            &id,
            "lib-a",
            &format!("multi-{n}"),
            100 + n,
            &pages,
            false,
        );
    }

    let previews = f.store.previews(2).unwrap();
    assert_eq!(previews.len(), 9);
    for (n, preview) in previews.iter().enumerate() {
        assert_eq!(preview.received, 16);
        assert_eq!(
            images(preview),
            [("lib-a".into(), format!("lib-a-multi-{n}-p4"))]
        );
    }
}

#[test]
fn previews_recount_when_receipts_change() {
    let f = Fixture::new();
    insert_receipt(&f, &f.subscription.id, "lib-a", "first", 100, &[0], false);
    assert_eq!(f.store.previews(1).unwrap()[0].received, 1);

    insert_receipt(
        &f,
        &f.subscription.id,
        "lib-a",
        "second",
        200,
        &[0, 1],
        false,
    );
    let previews = f.store.previews(1).unwrap();
    assert_eq!(previews[0].received, 3);
    assert_eq!(previews[0].last_received_at, Some(201));
    assert_eq!(
        images(&previews[0]),
        [("lib-a".into(), "lib-a-second-p0".into())]
    );
}

#[test]
fn previews_match_the_previous_window_query_when_collection_times_are_unique() {
    let f = Fixture::new();
    for n in 0..16 {
        insert_receipt(
            &f,
            &f.subscription.id,
            "lib-a",
            &format!("work-{n:02}"),
            100 + n,
            &[0],
            false,
        );
    }
    insert_receipt(
        &f,
        &f.subscription.id,
        "lib-a",
        "sparse",
        900,
        &[2, 1],
        false,
    );
    insert_receipt(&f, &f.subscription.id, "lib-a", "empty", 1000, &[], false);
    insert_receipt(&f, "", "lib-hand", "manual", 1100, &[0], false);

    let conn = rusqlite::Connection::open(f._dir.path().join("device/subscriptions.db")).unwrap();
    conn.execute(
        "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                     explicit, received_at, seen)
         VALUES ('lib-a', 'pixiv', 'skipped', ?1, 'skippedAnimation', 0, 1200, 1)",
        [&f.subscription.id],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO received_page (library_id, source, work_id, page, image_id,
                                    received_at, source_page_verified)
         VALUES ('lib-a', 'pixiv', 'skipped', 0, 'skipped-p0', 1200, 1)",
        [],
    )
    .unwrap();

    let previews = f.store.previews(2).unwrap();
    assert_eq!(previews.len(), 1);
    let preview = &previews[0];

    let (received, last_received_at): (u32, Option<i64>) = conn
        .query_row(
            "SELECT COUNT(*), MAX(p.received_at)
             FROM received_page p
             JOIN received_work w USING (library_id, source, work_id)
             WHERE w.outcome = 'collected' AND w.subscription_id != ''
               AND w.subscription_id = ?1
             GROUP BY w.subscription_id",
            [&f.subscription.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(
        (preview.received, preview.last_received_at),
        (received, last_received_at)
    );
    assert_eq!((received, last_received_at), (18, Some(902)));

    let mut firsts = conn
        .prepare(
            "SELECT subscription_id, library_id, image_id, explicit FROM (
                 SELECT w.subscription_id, p.library_id, p.image_id, w.explicit,
                        ROW_NUMBER() OVER (PARTITION BY w.subscription_id
                                           ORDER BY w.received_at DESC, p.work_id DESC) AS n
                 FROM received_page p
                 JOIN received_work w USING (library_id, source, work_id)
                 WHERE w.outcome = 'collected' AND w.subscription_id != ''
                   AND p.page = (SELECT MIN(q.page) FROM received_page q
                                 WHERE q.library_id = p.library_id AND q.source = p.source
                                   AND q.work_id = p.work_id)
             )
             WHERE n <= ?1
             ORDER BY subscription_id, n",
        )
        .unwrap();
    let reference: Vec<(String, String)> = firsts
        .query_map([2], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap()
        .into_iter()
        .filter(|(id, _, _)| id == &f.subscription.id)
        .map(|(_, library_id, image_id)| (library_id, image_id))
        .collect();
    assert_eq!(reference.len(), 2);
    assert_eq!(reference[0].1, "lib-a-sparse-p1");
    assert_eq!(images(preview), reference);
}
