//! Voluntary, process-local capture. Producers never wait for readers.
use crate::Key;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::SeqCst};
use std::time::{Duration, Instant};

const LIMIT: usize = 512;
const TIME: Duration = Duration::from_secs(60);
// 10 bits cover all 512 possible starting slots; 36 remain in a 64-bit WPARAM.
const ID_BITS: u32 = 10;
static ACTIVE: AtomicU32 = AtomicU32::new(0);
static NEXT: AtomicU32 = AtomicU32::new(1);
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
// High word identifies the session, so late producers cannot charge its successor.
static BUSY: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Trace(u64);

#[derive(Clone, Copy, Debug)]
pub enum Step {
    Esc {
        menu: bool,
        enabled: bool,
        repeat: bool,
        modified: bool,
    },
    Rotate {
        menu: bool,
        enabled: bool,
        repeat: bool,
        modified: bool,
    },
    MenuClose,
    Posting {
        shift: bool,
        repeat: bool,
    },
    Posted,
    PostFailed(i32),
    Passed,
    Suppressed,
    Up {
        swallowed: bool,
    },
    Received,
    Queued,
    WakeSent,
    WakeRequested,
    WakeMerged,
    WakeFailed,
    PumpEntered,
    PumpFailed,
    Drained,
    MenuBlocked,
    Missing,
    GroupCancelled,
    CloseRequested,
    TurnApplied,
    PlacementWriteback {
        accepted: bool,
    },
    Desk {
        removed: bool,
    },
    Retired,
    CloseMissing,
    ClosePostRejected,
    CloseBusy,
    CloseNoHost,
    CloseStale,
    CloseExiting,
    CloseRetry(u32),
    RetryDispatch,
    RetryDetach,
    RetrySlots,
    CloseExhausted,
    DetachRejected,
    DetachUnconfirmed,
    SlotReceipts([bool; 2]),
    DetachWakeExhausted,
    AlreadyClosing,
    DetachRequested,
    Detached,
    SlotA(Result<(), i32>),
    SlotB(Result<(), i32>),
    AsyncPermission {
        higher: Option<bool>,
        delay_ms: u64,
    },
}

struct Session {
    generation: u32,
    start: Instant,
    rows: Vec<(u64, Trace, Step)>,
    full: u64,
    pending: Option<(Trace, Instant)>,
}

impl Session {
    fn running(&self) -> bool {
        if self.start.elapsed() >= TIME {
            let _ = ACTIVE.compare_exchange(self.generation, 0, SeqCst, SeqCst);
            return false;
        }
        ACTIVE.load(SeqCst) == self.generation
    }

    fn push(&mut self, trace: Trace, step: Step) {
        if self.rows.len() == LIMIT {
            self.full += 1;
            return;
        }
        let elapsed = self.start.elapsed();
        if elapsed < TIME {
            self.rows.push((elapsed.as_micros() as u64, trace, step));
        }
    }
}

fn sample(generation: u32, f: impl FnOnce(&mut Session)) {
    if generation == 0 || ACTIVE.load(SeqCst) != generation {
        return;
    }
    let Ok(mut guard) = SESSION.try_lock() else {
        let _ = BUSY.try_update(SeqCst, SeqCst, |v| {
            (v >> 32 == u64::from(generation) && v as u32 != u32::MAX).then(|| v + 1)
        });
        return;
    };
    if let Some(s) = guard.as_mut()
        && s.generation == generation
        && s.running()
    {
        f(s);
    }
}

impl Trace {
    pub(crate) fn generation() -> u32 {
        ACTIVE.load(SeqCst)
    }

    fn begin(generation: u32, step: Step) -> Self {
        let mut trace = Self::default();
        sample(generation, |s| {
            if s.rows.len() == LIMIT {
                s.full += 1;
                return;
            }
            trace = Self((u64::from(generation) << ID_BITS) | (s.rows.len() as u64 + 1));
            s.push(trace, step);
            if !matches!(step, Step::MenuClose) {
                s.pending = Some((trace, Instant::now()));
            }
        });
        trace
    }

    pub fn menu_close() -> Self {
        Self::begin(Self::generation(), Step::MenuClose)
    }

    pub(crate) fn down(
        generation: u32,
        key: Key,
        over: bool,
        menu: bool,
        enabled: bool,
        repeat: bool,
        modified: bool,
    ) -> Self {
        if !over {
            return Self::default();
        }
        Self::begin(
            generation,
            match key {
                Key::Escape => Step::Esc {
                    menu,
                    enabled,
                    repeat,
                    modified,
                },
                Key::Letter('R') => Step::Rotate {
                    menu,
                    enabled,
                    repeat,
                    modified,
                },
                _ => return Self::default(),
            },
        )
    }

    pub fn mark(self, step: Step) {
        if self.0 != 0 {
            sample((self.0 >> ID_BITS) as u32, |s| s.push(self, step));
        }
    }

    pub(crate) fn pack(self) -> usize {
        (self.0 as usize) << 18
    }
    pub(crate) fn unpack(wp: usize) -> Self {
        Self((wp >> 18) as u64)
    }
}

/// Positive while recording, negative when frozen, zero when discarded.
pub fn control(action: &str, enabled: bool) -> i32 {
    let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if !enabled || action == "discard" {
        ACTIVE.store(0, SeqCst);
        *guard = None;
    } else if action == "start" {
        ACTIVE.store(0, SeqCst);
        let Ok(generation) =
            NEXT.try_update(SeqCst, SeqCst, |v| (v < i32::MAX as u32).then(|| v + 1))
        else {
            *guard = None;
            return 0;
        };
        *guard = Some(Session {
            generation,
            start: Instant::now(),
            rows: Vec::with_capacity(LIMIT),
            full: 0,
            pending: None,
        });
        BUSY.store(u64::from(generation) << 32, SeqCst);
        ACTIVE.store(generation, SeqCst);
        if !cfg!(test)
            && std::thread::Builder::new()
                .name("pin-diagnostics".into())
                .spawn(move || observe(generation))
                .is_err()
        {
            ACTIVE.store(0, SeqCst);
            *guard = None;
        }
    } else if action == "stop" {
        ACTIVE.store(0, SeqCst);
    }
    guard.as_ref().map_or(0, |s| {
        if s.running() {
            s.generation as i32
        } else {
            -(s.generation as i32)
        }
    })
}

fn observe(generation: u32) {
    while ACTIVE.load(SeqCst) == generation {
        std::thread::sleep(Duration::from_millis(100));
        let pending = {
            let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
            let Some(s) = guard.as_mut() else { return };
            if s.generation != generation || !s.running() {
                return;
            }
            s.pending.take()
        };
        if let Some((trace, at)) = pending {
            #[cfg(windows)]
            let higher = crate::windows::foreground::higher_now();
            #[cfg(not(windows))]
            let higher = None;
            trace.mark(Step::AsyncPermission {
                higher,
                delay_ms: at.elapsed().as_millis() as u64,
            });
        }
    }
}

/// Called only after the save dialog returns. Consent names one frozen session.
pub fn attachment(generation: Option<u32>) -> Option<String> {
    let id = generation?;
    let guard = SESSION.lock().ok()?;
    let s = guard.as_ref()?;
    if s.generation != id || s.running() {
        return None;
    }
    use std::fmt::Write;
    let mut text = format!(
        "\nPin shortcuts session={id} busy={} full={}\nus token observation\n",
        BUSY.load(SeqCst) as u32,
        s.full
    );
    for (us, trace, step) in &s.rows {
        let _ = writeln!(text, "{us} {} {step:?}", trace.0);
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_bounded_frozen_and_generation_scoped() {
        let hit =
            |key, over| Trace::down(Trace::generation(), key, over, false, true, false, false);
        assert_eq!(Trace::generation(), 0);
        assert_eq!(hit(Key::Escape, true), Trace::default());
        assert_eq!(control("start", false), 0);
        let id = control("start", true) as u32;
        assert_eq!(hit(Key::Escape, false), Trace::default());
        assert_eq!(hit(Key::Letter('H'), true), Trace::default());
        let old = hit(Key::Escape, true);
        assert!(attachment(Some(id)).is_none());
        {
            let _guard = SESSION.lock().unwrap();
            old.mark(Step::Posted);
        }
        for _ in 0..LIMIT {
            old.mark(Step::Queued);
        }
        control("stop", true);
        assert!(attachment(None).is_none());
        let text = attachment(Some(id)).unwrap();
        assert!(text.contains("busy=1 full=1"));
        assert!(!text.contains("Posted"));
        let next = control("start", true) as u32;
        old.mark(Step::Drained);
        assert_eq!(
            Trace::down(id, Key::Escape, true, false, true, false, false),
            Trace::default()
        );
        hit(Key::Letter('R'), true);
        SESSION.lock().unwrap().as_mut().unwrap().start -= TIME;
        assert_eq!(control("read", true), -(next as i32));
        assert!(attachment(Some(id)).is_none());
        let text = attachment(Some(next)).unwrap();
        assert!(text.contains("Rotate"));
        assert!(!text.contains("Drained"));
        control("discard", true);
        assert!(attachment(Some(next)).is_none());
        let id = control("start", true) as u32;
        let menu = Trace::menu_close();
        menu.mark(Step::ClosePostRejected);
        menu.mark(Step::CloseBusy);
        menu.mark(Step::CloseNoHost);
        menu.mark(Step::DetachRejected);
        menu.mark(Step::DetachUnconfirmed);
        menu.mark(Step::SlotReceipts([true, false]));
        menu.mark(Step::CloseExhausted);
        menu.mark(Step::SlotA(Ok(())));
        menu.mark(Step::SlotB(Err(5)));
        control("stop", true);
        let report = attachment(Some(id)).unwrap();
        for event in [
            "MenuClose",
            "ClosePostRejected",
            "CloseBusy",
            "CloseNoHost",
            "DetachRejected",
            "DetachUnconfirmed",
            "SlotReceipts([true, false])",
            "CloseExhausted",
        ] {
            assert!(report.contains(event));
        }
        assert!(report.contains("SlotB(Err(5))"));
        control("read", false);
        assert!(attachment(Some(id)).is_none());
    }
}
