//! 订阅收图概况与未读数的合成库测量。只用临时目录里的 subscriptions.db，不碰本设备数据。
//!
//! 用法（务必 release）：
//!   cargo run --release -p kinshoko-core --example subscription_perf

use std::path::Path;
use std::time::{Duration, Instant};

use kinshoko_core::subscription::Store;
use rusqlite::Connection;

fn ms(duration: Duration) -> f64 {
    duration.as_secs_f64() * 1000.0
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    values[values.len() / 2]
}

fn percentile(mut values: Vec<f64>, p: f64) -> f64 {
    values.sort_by(f64::total_cmp);
    let index = ((values.len() - 1) as f64 * p).round() as usize;
    values[index]
}

struct Shape {
    name: &'static str,
    subscriptions: u32,
    works_per_subscription: u32,
    pages_per_work: u32,
    last_subscription_works: Option<u32>,
}

fn works_in_subscription(shape: &Shape, subscription: u32) -> u32 {
    if subscription + 1 == shape.subscriptions {
        shape
            .last_subscription_works
            .unwrap_or(shape.works_per_subscription)
    } else {
        shape.works_per_subscription
    }
}

fn work_count(shape: &Shape) -> u32 {
    if shape.subscriptions == 0 {
        return 0;
    }
    shape.works_per_subscription * (shape.subscriptions - 1)
        + works_in_subscription(shape, shape.subscriptions - 1)
}

fn fill(dir: &std::path::Path, shape: &Shape) {
    let store = Store::open(dir).expect("open empty subscription store");
    drop(store);
    fill_rows(dir, shape);
}

fn fill_rows(dir: &std::path::Path, shape: &Shape) {
    let mut conn = Connection::open(dir.join("subscriptions.db")).expect("open generated db");
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .expect("busy timeout");
    // 测量的是读取，不是目录修订触发器；逐行触发器只会让合成库填充慢几个数量级。
    for trigger in [
        "artist_directory_received_work_insert",
        "artist_directory_received_work_update",
        "artist_directory_received_work_delete",
        "artist_directory_received_page_insert",
        "artist_directory_received_page_update",
        "artist_directory_received_page_delete",
    ] {
        conn.execute(&format!("DROP TRIGGER IF EXISTS {trigger}"), [])
            .expect("drop generated-data trigger");
    }
    let tx = conn.transaction().expect("transaction");
    let mut ordinal = 0u32;
    for subscription in 0..shape.subscriptions {
        let subscription_id = format!("s{subscription:05}");
        tx.execute(
            "INSERT INTO subscription (id, source, target, name, library_id, include_explicit,
                                       include_manga, created_at)
             VALUES (?1, 'pixiv', '{}', ?1, 'lib', 1, 0, 0)",
            [&subscription_id],
        )
        .expect("insert subscription");
        for _work in 0..works_in_subscription(shape, subscription) {
            let work_id = format!("w{ordinal:07}");
            let received_at = 1_000_000_000i64 + i64::from(ordinal);
            tx.execute(
                "INSERT INTO received_work (library_id, source, work_id, subscription_id, outcome,
                                            explicit, received_at, seen)
                 VALUES ('lib', 'pixiv', ?1, ?2, 'collected', ?3, ?4, 0)",
                rusqlite::params![
                    work_id,
                    subscription_id,
                    ordinal.is_multiple_of(2),
                    received_at
                ],
            )
            .expect("insert work");
            for page in 0..shape.pages_per_work {
                tx.execute(
                    "INSERT INTO received_page (library_id, source, work_id, page, image_id,
                                                received_at, source_page_verified)
                     VALUES ('lib', 'pixiv', ?1, ?2, ?3, ?4, 1)",
                    rusqlite::params![
                        work_id,
                        page,
                        format!("i{ordinal:07}p{page}"),
                        received_at + i64::from(page)
                    ],
                )
                .expect("insert page");
            }
            ordinal += 1;
        }
    }
    tx.commit().expect("commit generated rows");
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
        .expect("checkpoint generated rows");
    restore_receipt_triggers(&conn);
}

fn restore_receipt_triggers(conn: &Connection) {
    conn.execute_batch(
        "CREATE TRIGGER artist_directory_received_work_insert AFTER INSERT ON received_work BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;
         CREATE TRIGGER artist_directory_received_work_update
         AFTER UPDATE OF library_id, source, work_id, subscription_id, outcome, explicit, received_at
         ON received_work BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;
         CREATE TRIGGER artist_directory_received_work_delete AFTER DELETE ON received_work BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;
         CREATE TRIGGER artist_directory_received_page_insert AFTER INSERT ON received_page BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;
         CREATE TRIGGER artist_directory_received_page_update AFTER UPDATE ON received_page BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;
         CREATE TRIGGER artist_directory_received_page_delete AFTER DELETE ON received_page BEGIN
             UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
         END;",
    )
    .expect("restore generated-data triggers");
}

fn create_version_7(dir: &std::path::Path) {
    std::fs::create_dir_all(dir).expect("create migration measurement directory");
    let conn = Connection::open(dir.join("subscriptions.db")).expect("create old db");
    conn.pragma_update(None, "journal_mode", "WAL")
        .expect("old db in wal mode");
    let migrations = [
        "0368_subscription.sql",
        "0369_backlog.sql",
        "0371_bookmarks.sql",
        "0461_received_by.sql",
        "0462_source_page_and_artist_profile.sql",
        "0970_artist_directory.sql",
        "0971_artist_directory_revision.sql",
    ];
    for file in migrations {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src/subscription/migrations")
            .join(file);
        let sql = std::fs::read_to_string(path).expect("read migration");
        conn.execute_batch(&sql).expect("apply old migration");
    }
    conn.pragma_update(None, "user_version", 7)
        .expect("set old schema version");
}

fn time_migration(shape: &Shape) -> serde_json::Value {
    let template = tempfile::tempdir().expect("migration template directory");
    create_version_7(template.path());
    fill_rows(template.path(), shape);
    let template_db = template.path().join("subscriptions.db");
    let mut times = Vec::new();
    for round in 0..5 {
        let dir = tempfile::tempdir().expect("migration measurement directory");
        std::fs::copy(&template_db, dir.path().join("subscriptions.db"))
            .expect("copy pre-migration db");
        let start = Instant::now();
        let store = Store::open(dir.path()).expect("migrate store");
        if round > 0 {
            times.push(ms(start.elapsed()));
        }
        drop(store);
    }
    serde_json::json!({
        "shape": shape.name,
        "works": work_count(shape),
        "pages": work_count(shape) * shape.pages_per_work,
        "p50Ms": median(times.clone()),
        "p95Ms": percentile(times, 0.95),
    })
}

fn time_previews(store: &Store) -> (f64, f64, f64, usize, usize) {
    let mut times = Vec::new();
    let mut first = 0.0;
    let mut subscriptions = 0;
    let mut images = 0;
    for round in 0..10 {
        let start = Instant::now();
        let found = store.previews(4).expect("previews");
        if round == 0 {
            first = ms(start.elapsed());
        } else {
            times.push(ms(start.elapsed()));
        }
        subscriptions = found.len();
        images = found.iter().map(|p| p.images.len()).sum();
        std::hint::black_box(&found);
    }
    (
        first,
        median(times.clone()),
        percentile(times, 0.95),
        subscriptions,
        images,
    )
}

fn time_count(store: &Store, include_explicit: bool) -> (f64, f64, u32) {
    let mut times = Vec::new();
    let mut count = 0;
    for round in 0..22 {
        let start = Instant::now();
        count = store.new_count(include_explicit).expect("new count");
        if round > 0 {
            times.push(ms(start.elapsed()));
        }
    }
    (median(times.clone()), percentile(times, 0.95), count)
}

fn scenario(shape: &Shape) -> serde_json::Value {
    let dir = tempfile::tempdir().expect("temporary directory");
    fill(dir.path(), shape);
    let store = Store::open(dir.path()).expect("open generated store");
    let (previews_first, previews_p50, previews_p95, subscriptions, images) = time_previews(&store);
    // 未读分布：先全部未读，批量标为已看后只留 10 个作品未读。重置是数据准备，不计时。
    let (unread_all_p50, unread_all_p95, unread_all) = time_count(&store, false);
    let mark_start = Instant::now();
    store.mark_seen().expect("mark all seen");
    let mark_all_ms = ms(mark_start.elapsed());
    {
        let conn = Connection::open(dir.path().join("subscriptions.db")).expect("open for reset");
        conn.execute("UPDATE received_work SET seen = 1", [])
            .expect("reset seen");
        conn.execute(
            "UPDATE received_work SET seen = 0
             WHERE rowid IN (SELECT rowid FROM received_work WHERE explicit = 0 LIMIT 10)",
            [],
        )
        .expect("leave ten non-explicit works unseen");
    }
    let (unread_ten_p50, unread_ten_p95, unread_ten) = time_count(&store, false);

    serde_json::json!({
        "scenario": shape.name,
        "subscriptions": shape.subscriptions,
        "works": work_count(shape),
        "pages": work_count(shape) * shape.pages_per_work,
        "previews": {
            "firstMs": previews_first,
            "p50Ms": previews_p50,
            "p95Ms": previews_p95,
            "subscriptionsReturned": subscriptions,
            "imagesReturned": images,
        },
        "unread": {
            "tenWorks": { "p50Ms": unread_ten_p50, "p95Ms": unread_ten_p95, "count": unread_ten },
            "allWorks": { "p50Ms": unread_all_p50, "p95Ms": unread_all_p95, "count": unread_all },
            "markAllSeenMs": mark_all_ms,
        },
    })
}

fn main() {
    let shapes = [
        Shape {
            name: "long-history-50-subscriptions",
            subscriptions: 50,
            works_per_subscription: 1000,
            pages_per_work: 2,
            last_subscription_works: None,
        },
        Shape {
            name: "short-history-5000-subscriptions",
            subscriptions: 5000,
            works_per_subscription: 4,
            pages_per_work: 1,
            last_subscription_works: None,
        },
        Shape {
            name: "multi-page-500-subscriptions",
            subscriptions: 500,
            works_per_subscription: 4,
            pages_per_work: 32,
            last_subscription_works: None,
        },
        Shape {
            name: "mixed-history-500-subscriptions",
            subscriptions: 500,
            works_per_subscription: 1,
            pages_per_work: 16,
            last_subscription_works: Some(7000),
        },
    ];
    let scenarios: Vec<_> = shapes.iter().map(scenario).collect();
    let migration = time_migration(&shapes[0]);
    let out = serde_json::json!({ "scenarios": scenarios, "migrationFromV7ToCurrent": migration });
    println!("{}", serde_json::to_string_pretty(&out).expect("json"));
}
