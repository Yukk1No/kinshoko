use super::*;
use crate::PinId;
use crate::keys::KeyHit;

#[test]
fn alt_survives_restart_and_reconciles_a_release_during_backoff() {
    let alt = AltState::default();
    let mut sent = Vec::new();
    let mut post = |down| {
        sent.push(down);
        Ok(())
    };
    alt.update(true, &mut post).unwrap();
    alt.used.store(true, Ordering::Relaxed);
    alt.reconcile(true, &mut post).unwrap();
    alt.update(true, &mut post).unwrap();
    assert!(alt.take_mask());
    alt.update(false, &mut post).unwrap();
    alt.update(true, &mut post).unwrap();
    alt.used.store(true, Ordering::Relaxed);
    alt.reconcile(false, &mut post).unwrap();
    assert!(!alt.take_mask());
    alt.update(false, &mut post).unwrap();
    assert_eq!(sent, [true, false, true, false]);
}

#[test]
fn alt_belongs_to_the_game_in_front() {
    let alt = AltState::default();
    let mut sent = Vec::new();
    let mut event = |down, game| {
        let (posted, mask) = alt.event(down, game, |held| {
            sent.push(held);
            Ok(())
        });
        posted.unwrap();
        mask
    };
    // 游戏里按 Alt：钉图不出边框；在钉图上按过鼠标，也不往游戏里补键。
    event(true, true);
    alt.used.store(true, Ordering::Relaxed);
    assert!(!event(false, true));
    // 按着 Alt 切进游戏：边框收起，松开原样交给游戏。
    event(true, false);
    alt.used.store(true, Ordering::Relaxed);
    event(true, true);
    assert!(!event(false, true));
    // 离开游戏后照旧。
    event(true, false);
    alt.used.store(true, Ordering::Relaxed);
    assert!(event(false, false));
    assert_eq!(sent, [true, false, true, false]);
}

#[test]
fn failed_alt_posts_are_not_acknowledged_or_replayed_into_a_new_host() {
    let alt = AltState::default();
    assert_eq!(alt.update(true, |_| Err(1)), Err(1));
    alt.update(false, |_| unreachable!()).unwrap();
    alt.reconcile(true, |down| {
        assert!(down);
        Ok(())
    })
    .unwrap();
    assert_eq!(alt.reconcile(false, |_| Err(2)), Err(2));
    let next = Arc::new(AltState::default());
    UI_ALT.set(Some(next.clone()));
    assert!(!current_host(alt.generation));
    assert!(current_host(next.generation));
    alt_used();
    assert!(next.take_mask());
    assert!(!alt.take_mask());
    UI_ALT.set(None);
    next.reconcile(false, |_| unreachable!()).unwrap();
    alt.retry(|down| {
        assert!(!down);
        Ok(())
    })
    .unwrap();
    alt.retry(|_| unreachable!()).unwrap();
    next.reconcile(true, |down| {
        assert!(down);
        Ok(())
    })
    .unwrap();
}

#[test]
fn another_host_cannot_spend_a_reused_ticket_number() {
    let old = AltState::default();
    let current = Arc::new(AltState::default());
    let posts = Arc::new(KeyPosts::default());
    UI_ALT.set(Some(current.clone()));
    UI_KEYS.set(Some(posts.clone()));
    let captured = crate::keys::Captured {
        pin: PinId(1),
        key: Key::Escape,
        shift: false,
        repeat: false,
    };
    let stamp = crate::MenuKeyGate::default().stamp(Instant::now() + REPORT_GAP);
    posts
        .send(captured, stamp, Trace::default(), |_| Ok(()))
        .unwrap();
    assert!(take_key(1, old.generation).is_none());
    assert!(take_key(1, current.generation).is_some());
    assert!(take_key(1, current.generation).is_none());
    UI_KEYS.set(None);
    UI_ALT.set(None);
}

#[test]
fn retries_are_bounded_and_stop_invalidates_the_old_host() {
    let mut attempts = 0;
    let mut delays = Vec::new();
    let exhausted = supervise(
        |ms| {
            delays.push(ms);
            false
        },
        || attempts += 1,
    );
    assert!(exhausted);
    assert_eq!(attempts, 5);
    assert_eq!(delays, [0, 250, 1000, 4000, 16000]);

    let mut attempts = 0;
    assert!(!supervise(|ms| ms != 0, || attempts += 1));
    assert_eq!(attempts, 1);
    assert!(!supervise(|_| true, || panic!("retired host")));
}

#[test]
fn spawn_install_and_exit_failures_reach_the_next_attempt() {
    let count = Cell::new(0);
    let exhausted = supervise(
        |_| count.get() == 4,
        || {
            let n = count.get();
            let result = observe(|ready| {
                if n == 0 {
                    return Err(std::io::Error::other("spawn"));
                }
                std::thread::Builder::new().spawn(move || {
                    if n >= 2 {
                        ready.send(()).unwrap();
                    }
                    if n == 2 {
                        panic!("unexpected exit");
                    }
                })
            });
            match n {
                0 => assert!(result.is_err()),
                1 => assert_eq!(result.unwrap(), None),
                2 => assert_eq!(result.unwrap(), Some(1)),
                _ => assert_eq!(result.unwrap(), Some(0)),
            }
            count.set(n + 1);
        },
    );
    assert!(!exhausted);
    assert_eq!(count.get(), 4);
}

#[test]
fn stop_wins_over_queued_work_without_a_quit_post() {
    let stop = Stop::new().unwrap();
    let mut msg = MSG::default();
    // SAFETY: create a queue and enqueue work for this test thread only.
    unsafe {
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        PostThreadMessageW(GetCurrentThreadId(), WM_WORK, WPARAM(0), LPARAM(0)).unwrap();
    }
    stop.signal().unwrap();
    assert!(!stop.wait_for_input(1000).unwrap());
    assert!(stop.cancelled(16000));
    // SAFETY: remove only this test's message.
    unsafe {
        assert!(PeekMessageW(&mut msg, None, WM_WORK, WM_WORK, PM_REMOVE).as_bool());
    }
}

#[test]
fn failed_refresh_keeps_owner_and_overlap_dispatches_only_once() {
    let mut installed = 1;
    ACTIVE.set(false);
    assert_eq!(replace(&mut installed, |_| None), None);
    assert_eq!(installed, 1);
    assert!(!ACTIVE.get());
    let old = replace(&mut installed, |next| {
        assert!(next);
        assert!(!ACTIVE.get());
        Some(2)
    });
    assert_eq!(old, Some(1));
    assert_eq!(installed, 2);
    let mut calls = 0;
    for slot in [true, false] {
        if owns_input(slot) {
            calls += 1;
        }
    }
    assert_eq!(calls, 1);
    ACTIVE.set(false);
}

#[test]
fn busy_then_empty_table_drains_only_the_captured_key() {
    let shared = Arc::new(Shared {
        alt: Arc::default(),
        posts: Arc::default(),
        table: Mutex::new(Arc::new(Snapshot::default())),
        epoch: Instant::now(),
        capture_until_ms: AtomicU64::new(0),
        target: 0,
        messages: Messages { key: 0, alt: 0 },
        report: Box::new(|_| unreachable!()),
    });
    SHARED.with_borrow_mut(|slot| *slot = Some(shared.clone()));
    let hit = KeyHit {
        pin: Some(PinId(1)),
        enabled: true,
        menu_open: false,
    };
    let esc = vk_from_key(Key::Escape);
    let r = vk_from_key(Key::Letter('R'));
    GATE.with_borrow_mut(|gate| {
        gate.dispatch_down(hit, Key::Escape, Mods::default(), |_| Ok::<_, ()>(()))
            .unwrap();
    });
    let mut listener = 1;
    assert_eq!(replace(&mut listener, |_| Some(2)), Some(1));
    let fresh = KeyTime::new(u32::MAX - 100, 98);
    assert_eq!(fresh.late, None);
    let late = KeyTime::new(u32::MAX - 100, 100);
    assert!(late.late.is_some());
    assert!(!decide(r, true, false, late));
    assert!(GATE.with_borrow(|g| g.repeating(Key::Letter('R'))));
    assert!(decide(esc, true, false, late));
    let decide = |vk, down, injected| decide(vk, down, injected, KeyTime::new(1, 1));
    let busy = shared.table.lock().unwrap();
    assert!(decide(esc, true, false));
    assert!(!decide(r, true, false));
    assert!(shared.draining_keys());
    drop(busy);
    assert!(decide(esc, true, false));
    assert!(!decide(r, true, false));
    assert!(decide(esc, false, false));
    assert!(!shared.draining_keys());
    assert!(!decide(r, false, false));
    assert!(!decide(esc, true, false));
    assert!(!decide(esc, false, false));
    SHARED.with_borrow_mut(|slot| *slot = None);
}
