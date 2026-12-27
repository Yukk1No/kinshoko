use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, channel};

use super::*;

fn rig(reject: bool) -> (Arc<Inbox>, Arc<AtomicUsize>, Receiver<Job>) {
    let posts = Arc::new(AtomicUsize::new(0));
    let count = posts.clone();
    let (tx, rx) = channel();
    let inbox = Inbox::new(
        move || {
            if count.fetch_add(1, Ordering::Relaxed) == 0 && reject {
                Err("full".into())
            } else {
                Ok(())
            }
        },
        move |job| tx.send(job).unwrap(),
    );
    (inbox, posts, rx)
}

fn input(inbox: &Arc<Inbox>) {
    inbox.push(
        Event::Input(PinInput::DisplaysChanged),
        None,
        Trace::default(),
    );
}

#[test]
fn rejection_and_nested_dispatch_retry_without_more_input() {
    let (inbox, posts, rx) = rig(true);
    input(&inbox);
    for attempt in 1..=2 {
        let Job::PumpFailed(_, _, retry) = rx.try_recv().unwrap() else {
            panic!()
        };
        assert_eq!(posts.load(Ordering::Relaxed), attempt);
        retry.upgrade().unwrap().retry();
        assert_eq!(posts.load(Ordering::Relaxed), attempt + 1);
        if attempt == 1 {
            inbox.busy();
        }
    }
    assert_eq!(inbox.take().len(), 1);
}

#[test]
fn merged_wake_is_not_reported_as_a_second_pump() {
    let (inbox, posts, _rx) = rig(false);
    input(&inbox);
    let generation = pin_shell::trace::control("start", true) as u32;
    inbox.push(
        Event::Input(PinInput::DisplaysChanged),
        None,
        Trace::menu_close(),
    );
    pin_shell::trace::control("stop", true);
    let report = pin_shell::trace::attachment(Some(generation)).unwrap();
    pin_shell::trace::control("discard", true);
    assert!(report.contains("WakeMerged"));
    assert!(!report.contains("PumpEntered"));
    assert_eq!(posts.load(Ordering::Relaxed), 1);
}

#[test]
fn render_during_drain_keeps_fifo_and_gets_another_turn() {
    let (inbox, posts, _rx) = rig(false);
    for _ in 0..=BATCH {
        input(&inbox);
    }
    assert_eq!(posts.load(Ordering::Relaxed), 1);
    assert_eq!(inbox.take().len(), BATCH);
    let writer = inbox.clone();
    std::thread::spawn(move || writer.render(RenderEvent::DeviceLost))
        .join()
        .unwrap();
    input(&inbox);
    assert_eq!(posts.load(Ordering::Relaxed), 2);
    let rest = inbox.take();
    assert!(matches!(rest[0], Event::Input(_)));
    assert!(matches!(rest[1], Event::Render(RenderEvent::DeviceLost)));
    assert!(matches!(rest[2], Event::Input(_)));
    inbox.render(RenderEvent::DeviceLost);
    assert_eq!(posts.load(Ordering::Relaxed), 3);
}

#[test]
fn old_retry_and_timer_cannot_wake_a_replacement() {
    let (old, _, rx) = rig(true);
    input(&old);
    let Job::PumpFailed(_, _, retry) = rx.try_recv().unwrap() else {
        panic!()
    };
    let at = Instant::now();
    old.deadline(Some(at));
    let Job::Deadline(_, timer) = rx.try_recv().unwrap() else {
        panic!()
    };
    drop(old);
    let (_new, posts, _rx) = rig(false);
    assert!(retry.upgrade().is_none());
    assert!(timer.upgrade().is_none());
    assert_eq!(posts.load(Ordering::Relaxed), 0);
}

#[test]
fn cancelled_timer_is_inert_and_due_tick_survives_rejection() {
    let (inbox, posts, rx) = rig(true);
    let at = Instant::now();
    inbox.deadline(Some(at));
    inbox.deadline(None);
    inbox.expire(at);
    assert_eq!(posts.load(Ordering::Relaxed), 0);
    inbox.deadline(Some(at));
    inbox.expire(at);
    assert_eq!(posts.load(Ordering::Relaxed), 1);
    for _ in 0..3 {
        assert!(matches!(rx.try_recv().unwrap(), Job::Deadline(..)));
    }
    assert!(matches!(rx.try_recv().unwrap(), Job::PumpFailed(..)));
    inbox.retry();
    assert!(matches!(inbox.take()[..], [Event::Tick(_)]));
}

#[test]
fn cancellation_after_timer_post_discards_only_the_old_tick() {
    let (inbox, posts, _rx) = rig(false);
    let at = Instant::now();
    inbox.deadline(Some(at));
    inbox.expire(at);
    inbox.deadline(None);
    input(&inbox);
    assert_eq!(posts.load(Ordering::Relaxed), 1);
    assert!(matches!(inbox.take()[..], [Event::Input(_)]));
}

#[test]
fn permanently_rejected_detach_quiets_down_and_new_input_recovers_the_fifo() {
    let (tx, rx) = channel();
    let count = Arc::new(AtomicUsize::new(0));
    let attempts = count.clone();
    let inbox = Inbox::new(
        move || {
            if attempts.fetch_add(1, Ordering::Relaxed) < 7 {
                Err("full".into())
            } else {
                Ok(())
            }
        },
        move |job| tx.send(job).unwrap(),
    );
    inbox.render(RenderEvent::Detached {
        pin: pin_shell::PinId(1),
    });
    for _ in 0..6 {
        let Job::PumpFailed(_, _, retry) = rx.try_recv().unwrap() else {
            panic!()
        };
        retry.upgrade().unwrap().retry();
    }
    assert!(rx.try_recv().is_err());
    inbox.retry();
    assert_eq!(count.load(Ordering::Relaxed), 7);
    input(&inbox);
    assert!(matches!(
        inbox.take()[..],
        [Event::Render(RenderEvent::Detached { .. }), Event::Input(_)]
    ));
}

#[test]
fn exit_takes_the_whole_fifo_even_when_the_wake_was_rejected() {
    let (inbox, posts, _rx) = rig(true);
    for _ in 0..=BATCH {
        input(&inbox);
    }
    assert_eq!(inbox.take_for_exit().len(), BATCH + 1);
    assert!(inbox.take_for_exit().is_empty());
    assert_eq!(posts.load(Ordering::Relaxed), 1);
}
