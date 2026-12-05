use super::*;

fn insert_collected_receipt(store: &Store) {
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

fn directory_versions(conn: &rusqlite::Connection) -> (i64, i64) {
    conn.query_row(
        "SELECT revision, receipts FROM artist_directory_revision WHERE id = 1",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .unwrap()
}

#[test]
fn seen_only_updates_keep_receipt_revisions_and_the_stats_cache() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    insert_collected_receipt(&store);
    assert_eq!(store.new_count(false).unwrap(), 1);
    let first_stats = {
        let conn = store.conn();
        store.receipt_stats(&conn).unwrap()
    };
    let before = {
        let conn = store.conn();
        directory_versions(&conn)
    };

    store.mark_seen().unwrap();

    assert_eq!(store.new_count(false).unwrap(), 0);
    let conn = store.conn();
    assert_eq!(directory_versions(&conn), before);
    let second_stats = store.receipt_stats(&conn).unwrap();
    assert!(Arc::ptr_eq(&first_stats, &second_stats));
}

#[test]
fn receipt_content_updates_still_advance_receipt_revisions_and_replace_the_stats_cache() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(dir.path()).unwrap();
    insert_collected_receipt(&store);
    let first_stats = {
        let conn = store.conn();
        store.receipt_stats(&conn).unwrap()
    };
    let before = {
        let conn = store.conn();
        directory_versions(&conn)
    };

    let conn = store.conn();
    conn.execute(
        "UPDATE received_work SET outcome = 'skippedAnimation'
         WHERE library_id = 'lib-a' AND source = 'pixiv' AND work_id = 'work-a'",
        [],
    )
    .unwrap();
    let after = directory_versions(&conn);
    assert_eq!(after, (before.0 + 1, before.1 + 1));
    let second_stats = store.receipt_stats(&conn).unwrap();
    assert!(!Arc::ptr_eq(&first_stats, &second_stats));
}

#[test]
fn the_narrowed_update_trigger_survives_opening_an_old_store() {
    let dir = tempfile::tempdir().unwrap();
    {
        let mut old = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
        migrations().to_version(&mut old, 8).unwrap();
    }
    let store = Store::open(dir.path()).unwrap();
    let conn = store.conn();
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        9
    );
    let sql: String = conn
        .query_row(
            "SELECT sql FROM sqlite_master
             WHERE type = 'trigger' AND name = 'artist_directory_received_work_update'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    let normalized = sql.split_whitespace().collect::<Vec<_>>().join(" ");
    assert!(
        normalized.contains(
            "AFTER UPDATE OF library_id, source, work_id, subscription_id, outcome, explicit, received_at ON received_work"
        ),
        "{normalized}"
    );
}

#[test]
fn a_failed_trigger_migration_rolls_back_the_old_trigger_and_user_version() {
    let dir = tempfile::tempdir().unwrap();
    let before_failure;
    {
        let mut old = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
        migrations().to_version(&mut old, 8).unwrap();
        old.execute(
            "ALTER TABLE received_work RENAME TO received_work_before_0982",
            [],
        )
        .unwrap();
        before_failure = old
            .query_row(
                "SELECT sql FROM sqlite_master
                 WHERE type = 'trigger' AND name = 'artist_directory_received_work_update'",
                [],
                |row| row.get::<_, String>(0),
            )
            .unwrap();
    }

    assert!(Store::open(dir.path()).is_err());

    {
        let conn = rusqlite::Connection::open(dir.path().join(FILE)).unwrap();
        assert_eq!(
            conn.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
                .unwrap(),
            8
        );
        let sql: String = conn
            .query_row(
                "SELECT sql FROM sqlite_master
                 WHERE type = 'trigger' AND name = 'artist_directory_received_work_update'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(sql, before_failure);
        conn.execute(
            "ALTER TABLE received_work_before_0982 RENAME TO received_work",
            [],
        )
        .unwrap();
    }

    let store = Store::open(dir.path()).unwrap();
    let conn = store.conn();
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        9
    );
}
