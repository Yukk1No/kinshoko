//! 交错与边界：清理事务回滚、退出登录没删完又登回同一个账号、新旧入口的画师 ID 写法、
//! 只核对第一页的一轮与随后要求的完整核对。

use std::sync::atomic::{AtomicUsize, Ordering};

use super::page::{Page, Visibility};
use super::writes::{set, subscription_of, want};
use super::*;
use crate::error_projection::ErrorKind;
use crate::subscription::{NewSubscription, StoreError, Target};

/// 删关注记录的事务回滚（像磁盘写不进那样）。
fn block_follow_deletes(h: &Harness) {
    h.store
        .conn()
        .execute_batch(
            "CREATE TRIGGER keep_follows BEFORE DELETE ON pixiv_follow_member
             BEGIN SELECT RAISE(ABORT, 'busy'); END;",
        )
        .unwrap();
}

fn allow_follow_deletes(h: &Harness) {
    h.store
        .conn()
        .execute_batch("DROP TRIGGER keep_follows")
        .unwrap();
}

fn error_of(snapshot: &ArtistDirectorySnapshot) -> Option<ErrorKind> {
    snapshot.sync.error.clone().map(|f| f.kind)
}

fn source(reason: SourceError) -> Option<ErrorKind> {
    Some(ErrorKind::SubscriptionSource { reason })
}

fn baseline(h: &Harness) {
    let mut script = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[11], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut script));
}

/// 取消一轮时丢页的事务回滚：登记、读到的页与版本号都不动，原因留着；读取线程自己收尾时重做，
/// 那时才版本号加一、不再显示在读，并记下取消。
#[test]
fn a_stop_whose_cleanup_rolls_back_keeps_the_run_until_the_cleanup_commits() {
    let h = harness();
    baseline(&h);
    let script = Script::default()
        .on(&first("public"), Ok(page(&[30], None)))
        .on(&first("private"), Ok(page(&[], None)));
    let (mut script, entered, release) = script.hold(&first("private"));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    let id = run.progress().run_id;
    let reading = std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || directory.synchronize(run, &mut script, || T0, || ()));
        entered.recv().unwrap();
        let reading = h.read();
        assert!(reading.sync.running.is_some());
        assert_eq!(
            h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE artist_id = '30'"),
            1
        );

        block_follow_deletes(&h);
        assert!(
            h.directory
                .start(h.epoch(), DirectoryIntent::Cancel { run_id: id }, T0)
                .is_err()
        );
        // 什么也没提交：同一个版本号下仍是原来的样子。
        assert_eq!(h.read(), reading);

        allow_follow_deletes(&h);
        release.send(()).unwrap();
        worker.join().unwrap();
        reading
    });
    let stopped = h.read();
    assert!(stopped.revision > reading.revision);
    assert!(stopped.sync.running.is_none());
    assert_eq!(error_of(&stopped), source(SourceError::Cancelled));
    assert_eq!(
        follows(&stopped),
        [("10", FollowState::Public), ("11", FollowState::Private)]
    );
    assert_eq!(
        h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE artist_id = '30'"),
        0
    );
}

/// 读取线程收尾（这里是没能开始）时丢页的事务回滚：照样登记着、原因留着；下一次拿锁停它时
/// 重做清理，版本号加一，记下的是第一次的原因。
#[test]
fn a_settle_whose_cleanup_rolls_back_is_redone_with_its_first_reason() {
    let h = harness();
    baseline(&h);
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    let id = run.progress().run_id;
    let staged = Page::parse(&page(&[30], None), "1", Visibility::Public).unwrap();
    h.directory
        .stage(&run, Visibility::Public, 0, &staged, T0)
        .unwrap();
    let reading = h.read();
    assert!(reading.sync.running.is_some());

    block_follow_deletes(&h);
    h.directory.abort(&run, SourceError::Network);
    assert_eq!(h.read(), reading);
    // 叫停之后不能再记页。
    assert!(
        h.directory
            .stage(&run, Visibility::Private, 0, &staged, T0)
            .is_err()
    );
    // 关掉订阅功能时也丢不掉：上一轮的原因与登记都不动。
    h.directory.cancel_all();
    assert_eq!(h.read(), reading);

    allow_follow_deletes(&h);
    let (state, launched) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Cancel { run_id: id }, T0)
        .unwrap();
    assert!(launched.is_none());
    assert!(state.running.is_none());
    let stopped = h.read();
    assert!(stopped.revision > reading.revision);
    assert!(stopped.sync.running.is_none());
    assert_eq!(error_of(&stopped), source(SourceError::Network));
    assert_eq!(
        h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE artist_id = '30'"),
        0
    );
    // 晚到的收尾什么也不改。
    h.directory.abort(&run, SourceError::Network);
    assert_eq!(h.read(), stopped);
}

/// 关掉订阅功能时丢页没做成（不记原因），读取线程随后以网络失败收尾重做清理：仍按第一次的意图，
/// 不记成上一轮没读完。
#[test]
fn a_redone_cleanup_keeps_the_first_stops_intent() {
    let h = harness();
    baseline(&h);
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0 + MINUTE)
        .unwrap();
    let run = run.unwrap();
    let staged = Page::parse(&page(&[30], None), "1", Visibility::Public).unwrap();
    h.directory
        .stage(&run, Visibility::Public, 0, &staged, T0)
        .unwrap();
    let reading = h.read();
    block_follow_deletes(&h);
    h.directory.cancel_all();
    assert_eq!(h.read(), reading);
    allow_follow_deletes(&h);
    h.directory.abort(&run, SourceError::Network);
    let stopped = h.read();
    assert!(stopped.revision > reading.revision);
    assert!(stopped.sync.running.is_none());
    assert_eq!(error_of(&stopped), None);
}

/// 退出登录（全删）没删完，又登回同一个账号：上一次登录留下的关注（含非公开）也要删掉，
/// 不能被“只留这个账号”盖掉。
#[test]
fn a_failed_logout_purge_survives_signing_back_in_as_the_same_account() {
    let h = harness();
    baseline(&h);
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("pixiv-follow.forget");
    let members = || h.count("SELECT COUNT(*) FROM pixiv_follow_member");

    block_follow_deletes(&h);
    assert!(h.directory.forget_others(None, &marker).is_err());
    assert_eq!(members(), 2);
    // 登回同一个账号时还是删不掉：记号里的全删不能换成“只留这个账号”。
    assert!(h.directory.forget_others(Some("1"), &marker).is_err());
    assert_eq!(std::fs::read(&marker).unwrap(), b"");
    allow_follow_deletes(&h);

    // 再登录一次：先做完上次的全删。
    h.directory.forget_others(Some("1"), &marker).unwrap();
    assert_eq!(members(), 0);
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_sync"), 0);
    assert!(!marker.exists());

    // 启动时补删同样先做全删，即使保存着的是同一个账号。
    baseline(&h);
    block_follow_deletes(&h);
    assert!(h.directory.forget_others(None, &marker).is_err());
    allow_follow_deletes(&h);
    let restarted = ArtistDirectory::new(h.store.clone(), h.account.clone());
    restarted.finish_forgetting(Some("1"), &marker).unwrap();
    assert_eq!(members(), 0);
    assert!(!marker.exists());

    // 换号（只留新账号）没删完、又登回同一个新账号：只留它，不全删。
    baseline(&h);
    h.store
        .conn()
        .execute(
            "INSERT INTO pixiv_follow_sync (owner_user_id) VALUES ('2')",
            [],
        )
        .unwrap();
    h.store
        .conn()
        .execute(
            "INSERT INTO pixiv_follow_member (owner_user_id, generation, visibility, artist_id,
                                              ordinal, observed_at, name, avatar_url, preview_works)
             VALUES ('2', 'g', 'private', '99', 0, 0, 'B', NULL, '[]')",
            [],
        )
        .unwrap();
    block_follow_deletes(&h);
    assert!(h.directory.forget_others(Some("1"), &marker).is_err());
    assert_eq!(std::fs::read(&marker).unwrap(), b"keep:1");
    allow_follow_deletes(&h);
    h.directory.forget_others(Some("1"), &marker).unwrap();
    assert_eq!(members(), 2);
    assert_eq!(
        h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE owner_user_id = '2'"),
        0
    );
}

/// 换到账号 1 的清理失败留下 `keep:1`，退出登录时记号又写不下：旧意图不能被这次失败改掉。
/// 写入故障解除后先升格成全删；即使随后的清理也失败，重新登录账号 1 时，
/// 它上一代已提交的非公开关注也要一起清掉。
#[test]
fn a_failed_logout_after_a_failed_account_switch_upgrades_the_marker_to_forget_everyone() {
    let h = harness();
    baseline(&h);
    h.store
        .conn()
        .execute(
            "INSERT INTO pixiv_follow_member (owner_user_id, generation, visibility, artist_id,
                                              ordinal, observed_at, name, avatar_url, preview_works)
             VALUES ('2', 'g', 'public', '99', 0, 0, 'B', NULL, '[]')",
            [],
        )
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("pixiv-follow.forget");
    let members = || h.count("SELECT COUNT(*) FROM pixiv_follow_member");
    let private_of_first = || {
        h.count(
            "SELECT COUNT(*) FROM pixiv_follow_member
             WHERE owner_user_id = '1' AND visibility = 'private'",
        )
    };
    assert_eq!(members(), 3);
    assert_eq!(private_of_first(), 1);

    block_follow_deletes(&h);
    assert!(h.directory.forget_others(Some("1"), &marker).is_err());
    let kept = std::fs::read(&marker).unwrap();
    assert_eq!(kept, b"keep:1");

    // 记号路径变成目录时写不下。失败的写入不能动关注记录；故障解除后把旧记号原样放回。
    std::fs::remove_file(&marker).unwrap();
    std::fs::create_dir(&marker).unwrap();
    assert!(h.directory.prepare_forgetting(None, &marker).is_err());
    assert_eq!(members(), 3);
    std::fs::remove_dir(&marker).unwrap();
    std::fs::write(&marker, kept).unwrap();

    // 退出登录提交前先持久化全删意图；随后删除事务失败也不能把它放宽回 `keep:1`。
    h.directory.prepare_forgetting(None, &marker).unwrap();
    assert_eq!(std::fs::read(&marker).unwrap(), b"");
    assert!(h.directory.forget_others(None, &marker).is_err());
    assert_eq!(std::fs::read(&marker).unwrap(), b"");
    assert_eq!(members(), 3);
    allow_follow_deletes(&h);

    h.directory.forget_others(Some("1"), &marker).unwrap();
    assert_eq!(private_of_first(), 0);
    assert_eq!(members(), 0);
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_sync"), 0);
    assert!(!marker.exists());
}

fn artist(user_id: &str) -> NewSubscription {
    NewSubscription {
        target: Target::PixivArtist {
            user_id: user_id.into(),
        },
        name: "Artist".into(),
        library_id: "lib".into(),
        include_explicit: true,
        include_manga: false,
        backlog: Backlog::NewOnly,
        private_backlog: None,
    }
}

/// 旧入口写 `"010"`、目录写 `"10"`：是同一位画师，不论先后都只有一条订阅，目录里也只有一行。
#[test]
fn artist_ids_written_two_ways_are_one_artist_in_both_entries() {
    // 旧入口先加：目录看到已经是要的样子。
    let h = harness();
    h.store.add_all(vec![artist("010")], T0).unwrap();
    let made = set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    assert_eq!(h.store.list().unwrap().len(), 1);
    assert_eq!(made.rows.len(), 1);
    assert_eq!(made.rows[0].user_id, "10");
    assert!(made.rows[0].subscription.is_some());
    // 选项不同时报已订阅，不多加一条。
    let mut other = want("10", None, Some("other"));
    other.user_id = "0010".into();
    assert!(matches!(
        set(&h, vec![other]),
        Err(ErrorKind::AlreadySubscribed)
    ));
    assert_eq!(h.store.list().unwrap().len(), 1);

    // 目录先加：旧入口加 `"010"` 报已订阅。
    let h = harness();
    set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    assert!(matches!(
        h.store.add_all(vec![artist("010")], T0),
        Err(StoreError::AlreadySubscribed)
    ));
    assert_eq!(h.store.list().unwrap().len(), 1);

    // 同一批里两种写法也算重复。
    let h = harness();
    assert!(matches!(
        h.store.add_all(vec![artist("010"), artist("10")], T0),
        Err(StoreError::AlreadySubscribed)
    ));
    assert!(h.store.list().unwrap().is_empty());

    // 旧版本存下的 `"010"`：目录按 `"10"` 认出它，退订的也是它。
    let h = harness();
    h.store.add_all(vec![artist("10")], T0).unwrap();
    h.store
        .conn()
        .execute(
            "UPDATE subscription SET target = '{\"kind\":\"pixivArtist\",\"userId\":\"010\"}'",
            [],
        )
        .unwrap();
    let read = h.read();
    assert_eq!(read.rows.len(), 1);
    assert_eq!(read.rows[0].user_id, "10");
    let held = subscription_of(&read, "10");
    assert_eq!(
        set(&h, vec![want("10", None, Some("lib"))])
            .unwrap()
            .rows
            .len(),
        1
    );
    assert_eq!(h.store.list().unwrap().len(), 1);
    let removed = set(&h, vec![want("10", Some(&held), None)]).unwrap();
    assert!(removed.rows.is_empty());
    assert!(h.store.list().unwrap().is_empty());
}

/// 只核对第一页的一轮已经定下“和上次一样”、还没收尾时，再要求完整核对：不能加入它然后
/// 只收尾第一页，要另开一轮完整的。定下之前要求的，它接着读完整。
#[test]
fn a_full_check_asked_while_heads_only_settles_still_reads_everything() {
    let p2 = next("public", 30);
    let full = || {
        Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
            .on(&first("private"), Ok(page(&[20], None)))
            .on(&p2, Ok(page(&[11], None)))
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
    };
    let heads = || {
        Script::default()
            .on(&first("public"), Ok(page(&[10], Some(&p2))))
            .on(&first("private"), Ok(page(&[20], None)))
    };
    // 第 `at` 次取时间时要求完整核对，返回 start 的结果。读取线程取时间的先后：两组第一页各记一次，
    // 然后收尾前一次——第 3 次已经定下只核对第一页，第 2 次还没有。
    let run_with_full_at = |h: &Harness, at: usize, now: i64| {
        let (_, run) = h
            .directory
            .start(h.epoch(), DirectoryIntent::EnsureFresh, now)
            .unwrap();
        let run = run.unwrap();
        let calls = AtomicUsize::new(0);
        let asked = Mutex::new(None);
        let mut script = heads();
        if at == 2 {
            // 定下之前加入的这一轮会接着读后面的页。
            script = script
                .on(&p2, Ok(page(&[11], None)))
                .on(&first("public"), Ok(page(&[10], Some(&p2))));
        }
        h.directory.synchronize(
            run,
            &mut script,
            || {
                if calls.fetch_add(1, Ordering::SeqCst) + 1 == at {
                    *asked.lock().unwrap() =
                        Some(h.directory.start(h.epoch(), DirectoryIntent::Full, now));
                }
                now
            },
            || (),
        );
        let (state, launched) = asked.into_inner().unwrap().unwrap().unwrap();
        (state, launched, script.paths())
    };

    // 定下之后才要求：另开一轮完整的，读完后完整时间是这一次。
    let h = harness();
    assert!(h.sync(DirectoryIntent::EnsureFresh, T0, &mut full()));
    let later = T0 + 20 * MINUTE;
    let (state, launched, paths) = run_with_full_at(&h, 3, later);
    assert_eq!(paths, [first("public"), first("private")]);
    let launched = launched.expect("a full read starts after the heads-only one");
    assert_eq!(
        state.running.map(|r| r.run_id),
        Some(launched.progress().run_id)
    );
    let mut again = full();
    h.directory
        .synchronize(launched, &mut again, || later, || ());
    assert_eq!(again.paths().len(), 4);
    let done = h.read();
    assert_eq!(done.sync.last_full_sync_at, Some(later));
    assert!(done.sync.running.is_none());
    assert_eq!(error_of(&done), None);

    // 定下之前要求：加入这一轮，它接着读完整。
    let h = harness();
    assert!(h.sync(DirectoryIntent::EnsureFresh, T0, &mut full()));
    let (_, launched, paths) = run_with_full_at(&h, 2, later);
    assert!(launched.is_none());
    assert_eq!(paths.len(), 4);
    assert_eq!(h.read().sync.last_full_sync_at, Some(later));
}
