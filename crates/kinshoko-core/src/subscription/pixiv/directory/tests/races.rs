//! 竞态：读到的版本号与读取状态同时变、迟到的旧调用、线程没能开始、两处同时写订阅、
//! 收图与资料推进版本号、删不掉的关注记录下次再删。

use std::collections::HashMap;
use std::sync::Barrier;
use std::sync::atomic::{AtomicBool, Ordering};

use super::writes::{read_as, set, subscription_of, want};
use super::*;
use crate::error_projection::ErrorKind;
use crate::subscription::store::{Outcome, WorkKey};
use crate::subscription::{NewSubscription, SourceId, StoreError, Target};

fn first_of(user: &str, visibility: &str) -> String {
    format!("/v1/user/following?user_id={user}&restrict={visibility}")
}

fn cancelled() -> Option<ErrorKind> {
    Some(ErrorKind::SubscriptionSource {
        reason: SourceError::Cancelled,
    })
}

#[test]
fn one_revision_never_shows_two_states_and_the_last_event_shows_the_end() {
    let h = harness();
    // 公开关注 30 页，读完再看一次第一页。
    let mut script = Script::default();
    for i in 0..30u32 {
        let path = if i == 0 {
            first("public")
        } else {
            next("public", i)
        };
        let following = (i < 29).then(|| next("public", i + 1));
        script = script.on(&path, Ok(page(&[u64::from(i) + 10], following.as_deref())));
    }
    let mut script = script
        .on(&first("public"), Ok(page(&[10], Some(&next("public", 1)))))
        .on(&first("private"), Ok(page(&[], None)));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0)
        .unwrap();
    let run = run.unwrap();
    let epoch = h.epoch();
    let done = AtomicBool::new(false);
    let seen: Mutex<Vec<ArtistDirectorySnapshot>> = Mutex::default();
    let events: Mutex<Vec<ArtistDirectorySnapshot>> = Mutex::default();
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let reader = scope.spawn(|| {
            while !done.load(Ordering::SeqCst) {
                seen.lock()
                    .unwrap()
                    .push(directory.read(epoch, OPEN).unwrap());
            }
        });
        directory.synchronize(
            run,
            &mut script,
            || T0,
            || {
                // 推事件时界面读到的那一份。
                events
                    .lock()
                    .unwrap()
                    .push(directory.read(epoch, OPEN).unwrap());
            },
        );
        done.store(true, Ordering::SeqCst);
        reader.join().unwrap();
    });
    let mut by_revision: HashMap<i64, ArtistDirectorySnapshot> = HashMap::new();
    let seen = seen.into_inner().unwrap();
    let events = events.into_inner().unwrap();
    assert!(seen.len() > 1);
    for snapshot in seen.iter().chain(&events) {
        let held = by_revision
            .entry(snapshot.revision)
            .or_insert_with(|| snapshot.clone());
        assert_eq!(
            held, snapshot,
            "revision {} shows two states",
            snapshot.revision
        );
    }
    let last = events.last().unwrap();
    assert!(last.sync.running.is_none());
    assert!(last.sync.complete);
    assert_eq!(last.rows.len(), 30);
    // 读完时推出的版本号比任何还显示“在读”的版本号都大。
    let running_max = by_revision
        .values()
        .filter(|s| s.sync.running.is_some())
        .map(|s| s.revision)
        .max()
        .unwrap();
    assert!(last.revision > running_max);
}

#[test]
fn cancelling_hides_the_pages_and_moves_the_revision_at_once() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));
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
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || directory.synchronize(run, &mut script, || T0, || ()));
        entered.recv().unwrap();
        let reading = h.read();
        assert!(reading.sync.running.is_some());
        assert_eq!(reading.rows.len(), 2);
        let (state, _) = h
            .directory
            .start(h.epoch(), DirectoryIntent::Cancel { run_id: id }, T0)
            .unwrap();
        assert!(state.running.is_none());
        let stopped = h.read();
        assert!(stopped.revision > reading.revision);
        assert!(stopped.sync.running.is_none());
        assert_eq!(stopped.sync.error.clone().map(|f| f.kind), cancelled());
        assert_eq!(follows(&stopped), [("10", FollowState::Public)]);
        assert_eq!(
            h.count("SELECT COUNT(*) FROM pixiv_follow_member WHERE artist_id = '30'"),
            0
        );
        release.send(()).unwrap();
        worker.join().unwrap();
        // 读取线程晚到的收尾不再改什么。
        assert_eq!(h.read(), stopped);
    });
}

/// 核对的是不变式：核对这次登录与改登记在同一段锁里。旧代码里那个空当要靠线程调度才碰得到，
/// 这里不去重现它，只确认迟到的旧调用拿不到也停不了新账号的这一轮。
#[test]
fn a_late_call_from_the_old_login_cannot_touch_the_new_accounts_read() {
    let h = harness();
    let old = h.epoch();
    h.account.logged_in(session("2")).unwrap();
    let script = Script::default()
        .on(&first_of("2", "public"), Ok(page(&[20], None)))
        .on(&first_of("2", "private"), Ok(page(&[], None)));
    let (mut script, entered, release) = script.hold(&first_of("2", "public"));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0)
        .unwrap();
    let run = run.unwrap();
    let id = run.progress().run_id;
    std::thread::scope(|scope| {
        let directory = &h.directory;
        let worker = scope.spawn(move || directory.synchronize(run, &mut script, || T0, || ()));
        entered.recv().unwrap();
        let before = h.read();
        assert!(
            h.directory
                .start(old, DirectoryIntent::EnsureFresh, T0)
                .is_err()
        );
        assert!(
            h.directory
                .start(old, DirectoryIntent::Cancel { run_id: id }, T0)
                .is_err()
        );
        assert_eq!(h.read(), before);
        assert!(before.sync.running.is_some());
        release.send(()).unwrap();
        worker.join().unwrap();
    });
    let after = h.read();
    assert!(after.sync.complete);
    assert_eq!(follows(&after), [("20", FollowState::Public)]);
}

#[test]
fn a_read_that_could_not_start_is_settled_by_its_own_run_id() {
    let h = harness();
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::Full, T0)
        .unwrap();
    let run = run.unwrap();
    let started = h.read();
    assert!(started.sync.running.is_some());
    h.directory.abort(&run, SourceError::Network);
    let aborted = h.read();
    assert!(aborted.revision > started.revision);
    assert!(aborted.sync.running.is_none());
    assert_eq!(
        aborted.sync.error.clone().map(|f| f.kind),
        Some(ErrorKind::SubscriptionSource {
            reason: SourceError::Network
        })
    );
    // 下一次打开会重新开始；这时再收尾旧的那一轮不碰新的一轮。
    let (_, again) = h
        .directory
        .start(h.epoch(), DirectoryIntent::EnsureFresh, T0)
        .unwrap();
    assert!(again.is_some());
    let running = h.read();
    h.directory.abort(&run, SourceError::Network);
    assert_eq!(h.read(), running);
    assert!(running.sync.running.is_some());
    // 关掉订阅功能：停下这一轮，版本号也跟着变。
    h.directory.cancel_all();
    let off = h.read();
    assert!(off.revision > running.revision);
    assert!(off.sync.running.is_none());
}

#[test]
fn two_windows_editing_one_subscription_conflict_instead_of_overwriting() {
    let h = harness();
    let made = set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    // 两个窗口读到的是同一份。
    let seen = subscription_of(&made, "10");
    set(&h, vec![want("10", Some(&seen), Some("a"))]).unwrap();
    let mut manga = options("lib");
    manga.include_manga = true;
    let stale = DesiredArtist {
        user_id: "10".into(),
        expected: Some(read_as(&seen)),
        subscription: Some(manga),
    };
    assert_eq!(
        set(&h, vec![stale.clone()]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    assert_eq!(
        set(&h, vec![want("10", Some(&seen), None)]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );
    let kept = &h.store.list().unwrap()[0];
    assert_eq!((kept.library_id.as_str(), kept.include_manga), ("a", false));
    // 先写的一方再发一次同一个意图：已经是要的样子，什么也不改。
    let revision = h.read().revision;
    set(&h, vec![want("10", Some(&seen), Some("a"))]).unwrap();
    assert_eq!(h.read().revision, revision);
    // 旧入口改了选项，目录里按旧样子改也是冲突。
    let current = subscription_of(&h.read(), "10");
    h.store
        .set_options(&current.id, false, false, None)
        .unwrap();
    assert_eq!(
        set(&h, vec![want("10", Some(&current), Some("b"))]).unwrap_err(),
        ErrorKind::SubscriptionUnknown
    );

    // 两个窗口同时按同一份改成不同的资料库：只有一个成。
    let current = subscription_of(&h.read(), "10");
    let barrier = Barrier::new(2);
    let results: Vec<_> = std::thread::scope(|scope| {
        ["x", "y"]
            .map(|library| {
                let (h, barrier, current) = (&h, &barrier, &current);
                scope.spawn(move || {
                    barrier.wait();
                    set(h, vec![want("10", Some(current), Some(library))])
                })
            })
            .map(|worker| worker.join().unwrap())
            .into()
    });
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert!(
        results
            .iter()
            .any(|r| r.as_ref().err() == Some(&ErrorKind::SubscriptionUnknown))
    );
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

#[test]
fn overlapping_adds_never_make_two_subscriptions() {
    for _ in 0..10 {
        let h = harness();
        let barrier = Barrier::new(3);
        std::thread::scope(|scope| {
            let (h, barrier) = (&h, &barrier);
            let legacy = [0, 1].map(|_| {
                scope.spawn(move || {
                    barrier.wait();
                    h.store.add_all(vec![artist("10")], T0)
                })
            });
            let directory = scope.spawn(move || {
                barrier.wait();
                set(h, vec![want("10", None, Some("lib"))])
            });
            let added = legacy
                .map(|worker| worker.join().unwrap())
                .into_iter()
                .filter(|r| match r {
                    Ok(_) => true,
                    Err(StoreError::AlreadySubscribed) => false,
                    Err(e) => panic!("{e}"),
                })
                .count();
            // 选项相同：目录这一边要么新建，要么看到已经是要的样子。
            directory.join().unwrap().unwrap();
            assert!(added <= 1);
        });
        assert_eq!(h.store.list().unwrap().len(), 1);
    }
    // 一批里重复的、和已有的重复的，都一条不加。
    let h = harness();
    assert!(matches!(
        h.store.add_all(vec![artist("10"), artist("10")], T0),
        Err(StoreError::AlreadySubscribed)
    ));
    h.store.add_all(vec![artist("10")], T0).unwrap();
    assert!(matches!(
        h.store.add_all(vec![artist("11"), artist("10")], T0),
        Err(StoreError::AlreadySubscribed)
    ));
    assert_eq!(h.store.list().unwrap().len(), 1);
}

#[test]
fn received_pages_and_profile_names_move_the_revision() {
    let h = harness();
    let made = set(&h, vec![want("10", None, Some("lib"))]).unwrap();
    let id = subscription_of(&made, "10").id;
    let revision = || h.read().revision;
    let before = revision();
    // 走检查与手动收图用的那几个写入口。
    let key = WorkKey {
        library_id: "lib",
        source: SourceId::Pixiv,
        work_id: "w1",
    };
    h.store
        .record_work(&key, &id, Outcome::Collected, false, T0)
        .unwrap();
    let after_work = revision();
    assert!(after_work > before);
    // 补收一页：收图概况变了，版本号也要变，界面才会重读。
    h.store.record_page(&key, 3, "img", T0 + 1).unwrap();
    let after_page = h.read();
    assert!(after_page.revision > after_work);
    assert_eq!(after_page.rows[0].received, 1);
    assert_eq!(after_page.rows[0].last_received_at, Some(T0 + 1));
    // 同一页再收一次（覆盖旧记录）：收图时间变了。
    h.store.record_page(&key, 3, "img2", T0 + 2).unwrap();
    let again = h.read();
    assert!(again.revision > after_page.revision);
    assert_eq!(again.rows[0].last_received_at, Some(T0 + 2));
    // 旧入口改设置与资料库。
    h.store.set_options(&id, false, true, None).unwrap();
    let options = revision();
    assert!(options > again.revision);
    h.store
        .set_library(std::slice::from_ref(&id), "other")
        .unwrap();
    assert!(revision() > options);

    // 资料的写入在资料线程里（与 `profiles` 的写法相同的 upsert）。
    let profile = |name: &str| {
        h.store
            .conn()
            .execute(
                "INSERT INTO artist_profile (source, user_id, name, name_observed_at)
                 VALUES ('pixiv', '10', ?1, ?2)
                 ON CONFLICT (source, user_id) DO UPDATE SET
                    name = excluded.name, name_observed_at = excluded.name_observed_at",
                rusqlite::params![name, T0],
            )
            .unwrap();
    };
    profile("Name");
    let named = h.read();
    assert!(named.revision > after_page.revision);
    assert_eq!(named.rows[0].name, "Name");
    // 又看到同一个名字：投影没变，版本号不动。
    profile("Name");
    assert_eq!(revision(), named.revision);
    profile("Renamed");
    assert!(revision() > named.revision);
}

#[test]
fn follows_that_could_not_be_forgotten_are_forgotten_later() {
    let h = harness();
    let mut baseline = Script::default()
        .on(&first("public"), Ok(page(&[10], None)))
        .on(&first("private"), Ok(page(&[11], None)));
    assert!(h.sync(DirectoryIntent::Full, T0, &mut baseline));
    let dir = tempfile::tempdir().unwrap();
    let marker = dir.path().join("pixiv-follow.forget");
    // 没有记号时不动。
    h.directory.finish_forgetting(None, &marker).unwrap();
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_member"), 2);

    h.store
        .conn()
        .execute_batch(
            "CREATE TRIGGER keep_follows BEFORE DELETE ON pixiv_follow_member
             BEGIN SELECT RAISE(ABORT, 'busy'); END;",
        )
        .unwrap();
    assert!(h.directory.forget_others(None, &marker).is_err());
    assert!(marker.exists());
    assert_eq!(h.count("SELECT COUNT(*) FROM pixiv_follow_member"), 2);
    h.store
        .conn()
        .execute_batch("DROP TRIGGER keep_follows")
        .unwrap();

    // 下次启动：记号还在，再删一次。
    let restarted = ArtistDirectory::new(h.store.clone(), h.account.clone());
    restarted.finish_forgetting(None, &marker).unwrap();
    assert!(!marker.exists());
    for table in [
        "pixiv_follow_member",
        "pixiv_follow_write",
        "pixiv_follow_sync",
    ] {
        assert_eq!(h.count(&format!("SELECT COUNT(*) FROM {table}")), 0);
    }
}
