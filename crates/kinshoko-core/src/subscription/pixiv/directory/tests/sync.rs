//! 读关注名单：逐页可见、整轮读完整才换代、失败与取消不动上一份名单、并发与换号。

use super::*;
use crate::subscription::{Backlog, NewSubscription, Target};

fn subscribe_by_hand(h: &Harness, user_id: &str) {
    h.store
        .add(
            NewSubscription {
                target: Target::PixivArtist {
                    user_id: user_id.into(),
                },
                name: format!("Sub{user_id}"),
                library_id: "lib".into(),
                include_explicit: true,
                include_manga: false,
                backlog: Backlog::NewOnly,
                private_backlog: None,
            },
            T0,
        )
        .unwrap();
}

#[test]
fn first_pages_show_while_the_rest_is_read_and_only_a_complete_read_settles() {
    let h = harness();
    subscribe_by_hand(&h, "50");
    let before = h.read();
    assert_eq!(follows(&before), [("50", FollowState::Unknown)]);
    assert!(!before.sync.complete);

    let p2 = next("public", 30);
    let script = Script::default()
        .on(&first("public"), Ok(page(&[10, 11], Some(&p2))))
        .on(&first("private"), Ok(page(&[13, 14], None)))
        .on(&p2, Ok(page(&[12, 13], None)))
        .on(&first("public"), Ok(page(&[10, 11], Some(&p2))));
    let (mut script, entered, release) = script.hold(&p2);
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::EnsureFresh, T0)
        .unwrap();
    let run = run.expect("a first read starts");
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || {
            directory.synchronize(run, &mut script, || T0, || ());
            script
        });
        entered.recv().unwrap();
        // 第二页还没回来：第一页的人已经能看到、能订阅；没读到的订阅还不知道关系。
        let partial = h.read();
        assert_eq!(
            follows(&partial),
            [
                ("10", FollowState::Public),
                ("11", FollowState::Public),
                ("13", FollowState::Private),
                ("14", FollowState::Private),
                ("50", FollowState::Unknown),
            ]
        );
        let progress = partial.sync.running.clone().expect("still reading");
        assert_eq!((progress.pages, progress.artists), (2, 4));
        assert!(!partial.sync.complete);
        let subscribed = h
            .directory
            .set_subscriptions(
                h.epoch(),
                OPEN,
                vec![DesiredArtist {
                    user_id: "10".into(),
                    expected: None,
                    subscription: Some(options("lib")),
                }],
                T0,
            )
            .unwrap();
        assert!(subscribed.snapshot.rows[0].subscription.is_some());
        assert!(subscribed.snapshot.revision > partial.revision);
        // 再打开一次只是加入这一轮。
        let (joined, again) = h
            .directory
            .start(h.epoch(), DirectoryIntent::EnsureFresh, T0)
            .unwrap();
        assert!(again.is_none());
        assert_eq!(joined.running.map(|r| r.run_id), Some(progress.run_id));
        release.send(()).unwrap();
        let script = worker.join().unwrap();
        assert_eq!(
            script.paths(),
            [
                first("public"),
                first("private"),
                p2.clone(),
                first("public")
            ]
        );
        assert_eq!(script.asked.lock().unwrap()[0].1, Priority::Foreground);
        assert_eq!(script.asked.lock().unwrap()[2].1, Priority::Background);
    });
    let done = h.read();
    assert_eq!(
        follows(&done),
        [
            ("10", FollowState::Public),
            ("11", FollowState::Public),
            ("12", FollowState::Public),
            ("13", FollowState::Public),
            ("14", FollowState::Private),
            ("50", FollowState::None),
        ]
    );
    assert!(done.sync.complete && done.sync.running.is_none());
    assert_eq!(done.sync.last_full_sync_at, Some(T0));
    assert_eq!(done.rows[5].name, "Sub50");
    assert_eq!(done.rows[0].name, "A10");
    assert_eq!(
        done.rows[0].avatar.as_deref(),
        Some("https://i.pximg.net/user-profile/10.jpg")
    );
    assert_eq!(
        h.count("SELECT COUNT(DISTINCT generation) FROM pixiv_follow_member"),
        1
    );
}

#[test]
fn an_interrupted_read_keeps_the_last_complete_list() {
    let h = harness();
    let mut first_read = Script::default()
        .on(&first("public"), Ok(page(&[10, 11], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut first_read));
    let baseline = h.read();

    let p2 = next("public", 30);
    for failure in [
        SourceError::RateLimited,
        SourceError::Network,
        SourceError::LoginExpired,
    ] {
        let mut limited = Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
            .on(&first("private"), Ok(page(&[], None)))
            .on(&p2, Err(failure.clone()));
        assert!(h.sync(DirectoryIntent::Full, T0 + MINUTE, &mut limited));
        let after = h.read();
        assert_eq!(follows(&after), follows(&baseline), "{failure:?}");
        assert_eq!(
            after.sync.error.as_ref().map(|f| &f.kind),
            Some(&crate::error_projection::ErrorKind::SubscriptionSource { reason: failure })
        );
        assert_eq!(after.sync.last_full_sync_at, Some(T0));
        assert_eq!(
            h.count("SELECT COUNT(DISTINCT generation) FROM pixiv_follow_member"),
            1
        );
    }

    // 读完整的一轮才去掉已取关的人；上一轮的失败随之清掉。
    let mut complete = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0 + 2 * MINUTE, &mut complete));
    let settled = h.read();
    assert_eq!(follows(&settled), [("10", FollowState::Public)]);
    assert!(settled.sync.error.is_none());
}

#[test]
fn broken_cursors_and_moving_heads_do_not_count_as_complete() {
    let looping = next("public", 30);
    let cases = [
        // 下一页不在 pixiv 接口上。
        Script::default().on(
            &first("public"),
            Ok(page(
                &[10],
                Some("https://example.com/v1/user/following?user_id=1&restrict=public"),
            )),
        ),
        // 下一页换了账号或换了一组。
        Script::default().on(
            &first("public"),
            Ok(page(
                &[10],
                Some(&next("private", 30).replace("user_id=1", "user_id=2")),
            )),
        ),
        // 下一页兜圈子。
        Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&looping))))
            .on(&first("private"), Ok(page(&[], None)))
            .on(&looping, Ok(page(&[11], Some(&looping))))
            .on(&looping, Ok(page(&[11], Some(&looping)))),
        // 读的途中第一页变了。
        Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&looping))))
            .on(&first("private"), Ok(page(&[], None)))
            .on(&looping, Ok(page(&[11], None)))
            .on(&first("public"), Ok(page(&[9, 10], Some(&looping)))),
    ];
    for (i, mut script) in cases.into_iter().enumerate() {
        let h = harness();
        assert!(h.sync(DirectoryIntent::EnsureFresh, T0, &mut script));
        let snapshot = h.read();
        assert!(!snapshot.sync.complete, "case {i}");
        assert!(snapshot.rows.is_empty(), "case {i}");
        assert_eq!(
            snapshot.sync.error.map(|f| f.kind),
            Some(crate::error_projection::ErrorKind::SubscriptionSource {
                reason: SourceError::Unreadable
            }),
            "case {i}"
        );
    }
}

#[test]
fn fresh_lists_only_look_at_first_pages() {
    let h = harness();
    let p2 = next("public", 30);
    let full = || {
        Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
            .on(&first("private"), Ok(page(&[20], None)))
            .on(&p2, Ok(page(&[11], None)))
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
    };
    assert!(h.sync(DirectoryIntent::EnsureFresh, T0, &mut full()));
    // 刚核对过：不发请求。
    let mut idle = Script::default();
    assert!(!h.sync(DirectoryIntent::EnsureFresh, T0 + MINUTE, &mut idle));
    assert!(idle.paths().is_empty());
    // 第一页没变：只读两组第一页。
    let mut heads = Script::default()
        .on(&first("public"), Ok(page(&[10], Some(&p2))))
        .on(&first("private"), Ok(page(&[20], None)));
    assert!(h.sync(DirectoryIntent::EnsureFresh, T0 + 20 * MINUTE, &mut heads));
    assert_eq!(heads.paths(), [first("public"), first("private")]);
    let checked = h.read();
    assert_eq!(checked.sync.last_head_check_at, Some(T0 + 20 * MINUTE));
    assert_eq!(checked.sync.last_full_sync_at, Some(T0));
    assert_eq!(checked.rows.len(), 3);
    // 第一页变了：接着读完整。
    let mut moved = Script::default()
        .on(&first("public"), Ok(page(&[12, 10], Some(&p2))))
        .on(&first("private"), Ok(page(&[20], None)))
        .on(&p2, Ok(page(&[11], None)))
        .on(&first("public"), Ok(page(&[12, 10], Some(&p2))));
    assert!(h.sync(DirectoryIntent::EnsureFresh, T0 + 40 * MINUTE, &mut moved));
    assert_eq!(moved.paths().len(), 4);
    let reread = h.read();
    assert_eq!(reread.sync.last_full_sync_at, Some(T0 + 40 * MINUTE));
    assert_eq!(reread.rows[0].user_id, "12");
    // 要求完整核对时，第一页没变也读完整。
    let mut forced = full();
    assert!(h.sync(DirectoryIntent::Full, T0 + 41 * MINUTE, &mut forced));
    assert_eq!(forced.paths().len(), 4);
}

#[test]
fn cancelling_or_switching_accounts_stops_the_read_without_touching_the_list() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));

    // 取消：别的代号不管用，这一轮的代号才停下。
    let script = Script::default()
        .on(&first("public"), Ok(page(&[30], None)))
        .on(&first("private"), Ok(page(&[], None)));
    let (mut script, entered, release) = script.hold(&first("public"));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    let id = run.progress().run_id;
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || directory.synchronize(run, &mut script, || T0, || ()));
        entered.recv().unwrap();
        let other = DirectoryIntent::Cancel {
            run_id: "other".into(),
        };
        let (state, _) = h.directory.start(h.epoch(), other, T0).unwrap();
        assert!(state.running.is_some());
        let mine = DirectoryIntent::Cancel { run_id: id };
        let (state, _) = h.directory.start(h.epoch(), mine, T0).unwrap();
        assert!(state.running.is_none());
        release.send(()).unwrap();
        worker.join().unwrap();
    });
    let cancelled = h.read();
    assert_eq!(follows(&cancelled), [("10", FollowState::Public)]);
    assert_eq!(
        cancelled.sync.error.map(|f| f.kind),
        Some(crate::error_projection::ErrorKind::SubscriptionSource {
            reason: SourceError::Cancelled
        })
    );

    // 换号：旧账号晚到的一页不写进任何名单，新账号看不到旧账号的关注。
    let script = Script::default().on(&first("public"), Ok(page(&[40], None)));
    let (mut script, entered, release) = script.hold(&first("public"));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + 2 * MINUTE)
        .unwrap();
    let run = run.unwrap();
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || directory.synchronize(run, &mut script, || T0, || ()));
        entered.recv().unwrap();
        h.account.logged_in(session("2")).unwrap();
        release.send(()).unwrap();
        worker.join().unwrap();
    });
    let other = h.read();
    assert_eq!(other.context.owner_user_id, "2");
    assert!(other.rows.is_empty());
    assert_eq!(
        h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE artist_id = '40'"),
        0
    );
    let revision = other.revision;
    h.directory.retain_only(Some("2")).unwrap();
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_member"), 0);
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_sync"), 0);
    assert!(h.read().revision > revision);
}

#[test]
fn a_restart_drops_an_unfinished_read() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    let page = super::super::page::Page::parse(
        &page(&[30], None),
        "1",
        super::super::page::Visibility::Public,
    )
    .unwrap();
    h.directory
        .stage(&run, super::super::page::Visibility::Public, 0, &page, T0)
        .unwrap();
    assert_eq!(h.read().rows.len(), 2);
    let reopened = ArtistDirectory::new(h.store.clone(), h.account.clone());
    let snapshot = reopened.read(h.epoch(), OPEN).unwrap();
    assert_eq!(follows(&snapshot), [("10", FollowState::Public)]);
    assert_eq!(
        h.count("SELECT COUNT(DISTINCT generation) FROM pixiv_follow_member"),
        1
    );
}
