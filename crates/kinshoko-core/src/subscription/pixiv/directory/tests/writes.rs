//! 目录里的写入：成批订阅与退订、冲突、在 Kinshoko 里写的关注，以及安全模式下的预览。

use super::*;
use crate::error_projection::ErrorKind;
use crate::subscription::{NewSubscription, Subscription, Target};

/// 界面读到的订阅。
pub(super) fn read_as(subscription: &Subscription) -> ExpectedSubscription {
    ExpectedSubscription {
        id: subscription.id.clone(),
        library_id: subscription.library_id.clone(),
        include_explicit: subscription.include_explicit,
        include_manga: subscription.include_manga,
    }
}

pub(super) fn want(
    user_id: &str,
    expected: Option<&Subscription>,
    library: Option<&str>,
) -> DesiredArtist {
    DesiredArtist {
        user_id: user_id.into(),
        expected: expected.map(read_as),
        subscription: library.map(options),
    }
}

pub(super) fn write(
    h: &Harness,
    desired: Vec<DesiredArtist>,
) -> Result<ArtistSubscriptionsReceipt, ErrorKind> {
    h.directory
        .set_subscriptions(h.epoch(), OPEN, desired, T0)
        .map_err(ErrorKind::from)
}

pub(super) fn set(
    h: &Harness,
    desired: Vec<DesiredArtist>,
) -> Result<ArtistDirectorySnapshot, ErrorKind> {
    write(h, desired).map(|receipt| receipt.snapshot)
}

pub(super) fn subscription_of(snapshot: &ArtistDirectorySnapshot, user_id: &str) -> Subscription {
    snapshot
        .rows
        .iter()
        .find(|row| row.user_id == user_id)
        .and_then(|row| row.subscription.clone())
        .unwrap()
}

#[test]
fn a_batch_is_written_in_one_transaction_and_repeats_are_harmless() {
    let h = harness();
    let mut broken = options("");
    broken.name = "Artist".into();
    let invalid = set(
        &h,
        vec![
            want("10", None, Some("lib")),
            DesiredArtist {
                user_id: "11".into(),
                expected: None,
                subscription: Some(broken),
            },
        ],
    );
    assert!(matches!(invalid, Err(ErrorKind::System { .. })));
    assert!(h.store.list().unwrap().is_empty());
    assert!(matches!(
        set(&h, vec![want("x", None, Some("lib"))]),
        Err(ErrorKind::System { .. })
    ));
    assert!(matches!(
        set(&h, vec![want("10", None, None), want("010", None, None)]),
        Err(ErrorKind::System { .. })
    ));

    let start = h.read().revision;
    let both = set(
        &h,
        vec![want("10", None, Some("lib")), want("11", None, Some("lib"))],
    )
    .unwrap();
    assert!(both.revision >= start + 2);
    assert_eq!(h.store.list().unwrap().len(), 2);
    assert_eq!(both.rows.len(), 2);
    assert!(
        both.rows
            .iter()
            .all(|row| row.follow == FollowState::Unknown)
    );
    // 同一个意图再发一次：不改记录，版本号不动。
    let again = set(
        &h,
        vec![want("10", None, Some("lib")), want("11", None, Some("lib"))],
    )
    .unwrap();
    assert_eq!(again.revision, both.revision);
    assert_eq!(h.store.list().unwrap().len(), 2);

    // 第二条冲突时，第一条也不改。
    let ten = subscription_of(&both, "10");
    let eleven = subscription_of(&both, "11");
    let conflict = set(
        &h,
        vec![
            want("10", Some(&ten), Some("other")),
            want("11", None, Some("other")),
        ],
    );
    assert_eq!(conflict.unwrap_err(), ErrorKind::AlreadySubscribed);
    assert!(
        h.store
            .list()
            .unwrap()
            .iter()
            .all(|s| s.library_id == "lib")
    );

    // 按读到的订阅改设置与退订。
    let mut manga = options("other");
    manga.include_manga = true;
    let changed = h
        .directory
        .set_subscriptions(
            h.epoch(),
            OPEN,
            vec![
                DesiredArtist {
                    user_id: "10".into(),
                    expected: Some(read_as(&ten)),
                    subscription: Some(manga),
                },
                want("11", Some(&eleven), None),
            ],
            T0,
        )
        .unwrap()
        .snapshot;
    let list = h.store.list().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, ten.id);
    assert_eq!(list[0].library_id, "other");
    assert!(list[0].include_manga);
    assert_eq!(changed.rows.len(), 1);
    // 退订已经退掉的：做到了，不报错。
    set(&h, vec![want("11", Some(&eleven), None)]).unwrap();
}

#[test]
fn a_write_receipt_says_what_this_transaction_itself_did() {
    let h = harness();
    let first = write(&h, vec![want("10", None, Some("lib"))]).unwrap();
    assert_eq!(
        first.writes[0].outcome,
        ArtistSubscriptionWriteKind::Inserted
    );
    assert_eq!(first.subscriptions.len(), 1);
    assert_eq!(
        first.snapshot.rows[0].subscription,
        Some(first.subscriptions[0].clone())
    );

    // 两个窗口发同一个意图时，后到的一方看到的是 existing：它不是这次新建的，不能进自己的撤销闭包。
    let again = write(&h, vec![want("10", None, Some("lib"))]).unwrap();
    assert_eq!(
        again.writes[0].outcome,
        ArtistSubscriptionWriteKind::Existing
    );
    assert_eq!(again.snapshot.revision, first.snapshot.revision);

    let ten = subscription_of(&first.snapshot, "10");
    let mut manga = options("lib");
    manga.include_manga = true;
    let changed = write(
        &h,
        vec![DesiredArtist {
            user_id: "10".into(),
            expected: Some(read_as(&ten)),
            subscription: Some(manga),
        }],
    )
    .unwrap();
    assert_eq!(
        changed.writes[0].outcome,
        ArtistSubscriptionWriteKind::Changed
    );
    let unchanged = write(
        &h,
        vec![DesiredArtist {
            user_id: "10".into(),
            expected: Some(read_as(&subscription_of(&changed.snapshot, "10"))),
            subscription: Some({
                let mut again = options("lib");
                again.include_manga = true;
                again
            }),
        }],
    )
    .unwrap();
    assert_eq!(
        unchanged.writes[0].outcome,
        ArtistSubscriptionWriteKind::Unchanged
    );
    let removed = write(
        &h,
        vec![want(
            "10",
            Some(&subscription_of(&changed.snapshot, "10")),
            None,
        )],
    )
    .unwrap();
    assert_eq!(
        removed.writes[0].outcome,
        ArtistSubscriptionWriteKind::Removed
    );
    assert!(removed.subscriptions.is_empty());
}

#[test]
fn writes_from_elsewhere_are_conflicts_not_overwrites() {
    let h = harness();
    let first = set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    let old = subscription_of(&first, "10");
    // 界面以为没订阅，要退订：别处已经订阅了。
    assert_eq!(
        set(&h, vec![want("10", None, None)]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    // 别处退订后又重新订阅：旧的订阅身份不能改新的那条。
    h.store.remove(&old.id).unwrap();
    let renewed = h
        .store
        .add(
            NewSubscription {
                target: Target::PixivArtist {
                    user_id: "10".into(),
                },
                name: "Again".into(),
                library_id: "lib".into(),
                include_explicit: true,
                include_manga: false,
                backlog: Backlog::NewOnly,
                private_backlog: None,
            },
            T0,
        )
        .unwrap();
    assert_eq!(
        set(&h, vec![want("10", Some(&old), None)]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    assert_eq!(
        set(&h, vec![want("10", Some(&old), Some("lib"))]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    assert_eq!(h.store.list().unwrap()[0].id, renewed.id);
    // 别处退订了，界面要改设置：冲突；要退订：已经做到了。
    h.store.remove(&renewed.id).unwrap();
    assert_eq!(
        set(&h, vec![want("10", Some(&renewed), Some("lib"))]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    set(&h, vec![want("10", Some(&renewed), None)]).unwrap();
}

#[test]
fn legacy_writers_advance_the_same_revision() {
    let h = harness();
    let start = h.read().revision;
    let added = h
        .store
        .add(
            NewSubscription {
                target: Target::PixivArtist {
                    user_id: "10".into(),
                },
                name: "Legacy".into(),
                library_id: "lib".into(),
                include_explicit: true,
                include_manga: false,
                backlog: Backlog::NewOnly,
                private_backlog: None,
            },
            T0,
        )
        .unwrap();
    let after_add = h.read();
    assert!(after_add.revision > start);
    assert_eq!(after_add.rows[0].name, "Legacy");
    h.store.mark_checked(&added.id, T0 + 1).unwrap();
    assert!(h.read().revision > after_add.revision);
    // 收图概况跟着收图记录走，不等订阅名单变。
    let record = |work: &str, page: u32| {
        let conn = h.store.conn();
        conn.execute(
            "INSERT OR IGNORE INTO received_work (library_id, source, work_id, subscription_id,
                                                  outcome, explicit, received_at, seen)
             VALUES ('lib', 'pixiv', ?1, ?2, 'collected', 0, ?3, 1)",
            rusqlite::params![work, added.id, T0 + 5],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO received_page (library_id, source, work_id, page, image_id, received_at)
             VALUES ('lib', 'pixiv', ?1, ?2, ?1, ?3)",
            rusqlite::params![work, page, T0 + 5],
        )
        .unwrap();
    };
    record("w1", 0);
    assert_eq!(h.read().rows[0].received, 1);
    record("w1", 1);
    let counted = h.read();
    assert_eq!(counted.rows[0].received, 2);
    assert_eq!(counted.rows[0].last_received_at, Some(T0 + 5));
    let change = h.directory.change(h.epoch()).unwrap();
    assert_eq!(change.owner_user_id, "1");
    assert_eq!(change.revision, h.read().revision);
}

#[test]
fn a_follow_written_in_kinshoko_outlives_reads_that_started_before_it() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10, 11], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));

    // 一轮读到一半时在 Kinshoko 里关注 20、取消关注 10；这一轮读到的是写之前的名单。
    let stale = Script::default()
        .on(&first("public"), Ok(page(&[10, 11], None)))
        .on(&first("private"), Ok(page(&[], None)));
    let (mut stale, entered, release) = stale.hold(&first("public"));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker =
            scope.spawn(move || directory.synchronize(run, &mut stale, || T0 + MINUTE, || ()));
        entered.recv().unwrap();
        h.directory
            .followed(h.epoch(), "20", true, false, T0 + 2)
            .unwrap();
        h.directory
            .followed(h.epoch(), "10", false, false, T0 + 3)
            .unwrap();
        release.send(()).unwrap();
        worker.join().unwrap();
    });
    let after = h.read();
    assert!(after.sync.complete);
    assert_eq!(
        follows(&after),
        [("20", FollowState::Public), ("11", FollowState::Public)]
    );
    assert_eq!(after.rows[0].follow_seen_at, Some(T0 + 2));
    // 写之后开始的一轮读完整：以 pixiv 的名单为准，写的记录随之丢掉。
    let mut fresh = Script::default()
        .on(&first("public"), Ok(page(&[11], None)))
        .on(&first("private"), Ok(page(&[20], None)));
    assert!(h.sync(DirectoryIntent::Full, T0 + 2 * MINUTE, &mut fresh));
    assert_eq!(
        follows(&h.read()),
        [("11", FollowState::Public), ("20", FollowState::Private)]
    );
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_write"), 0);
}

#[test]
fn follow_writes_override_cached_visibility_even_without_a_member() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));
    for id in ["10", "20"] {
        h.directory
            .followed(h.epoch(), id, true, true, T0 + 1)
            .unwrap();
    }
    assert_eq!(
        follows(&h.read()),
        [("20", FollowState::Private), ("10", FollowState::Private)]
    );
}

#[test]
fn unfollowed_subscriptions_stay_and_previews_follow_safe_mode() {
    let h = harness();
    let mut entry = page(&[10], None);
    entry["user_previews"][0]["illusts"] = json!([
        work(1, 10, json!(1)),
        work(2, 10, json!(0)),
        work(3, 10, Value::Null),
        work(4, 99, json!(0)),
        work(5, 10, json!(0)),
        work(6, 10, json!(0)),
    ]);
    let mut script = Script::default()
        .on(&first("public"), Ok(entry))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut script));
    let open = h.read();
    let ids: Vec<&str> = open.rows[0]
        .preview_works
        .iter()
        .map(|p| p.work_id.as_str())
        .collect();
    assert_eq!(ids, ["1", "2", "5"]);
    let safe = h.directory.read(h.epoch(), SAFE).unwrap();
    assert!(safe.context.safe_mode);
    let ids: Vec<&str> = safe.rows[0]
        .preview_works
        .iter()
        .map(|p| p.work_id.as_str())
        .collect();
    assert_eq!(ids, ["2", "5"]);

    // 订阅了再在 pixiv 上取关：还在目录里、照样收图。
    set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    h.directory
        .followed(h.epoch(), "10", false, false, T0 + 1)
        .unwrap();
    let kept = h.read();
    assert_eq!(follows(&kept), [("10", FollowState::None)]);
    assert!(kept.rows[0].subscription.is_some());
    // 退出登录：关注记录全部删掉，订阅名单不动。
    h.directory.retain_only(None).unwrap();
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_member"), 0);
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_write"), 0);
    assert_eq!(h.store.list().unwrap().len(), 1);
}
