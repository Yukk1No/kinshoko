//! 同一派生 key 的并发 miss 合并：一个线程生成，其余等它写完或失败。

use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use super::CaptureThumb;

#[derive(Default)]
pub(super) struct FlightOutcome {
    done: bool,
    failed: Option<String>,
    thumb: Option<CaptureThumb>,
}

pub(super) struct Flight {
    key: PathBuf,
    outcome: Mutex<FlightOutcome>,
    finished: Condvar,
}

pub(super) enum Lead {
    Leading(Leading),
    Finished(Option<String>, Option<CaptureThumb>),
}

/// 由这个线程派生；放开时（包括失败与 panic）登记撤下并唤醒等待者。
pub(super) struct Leading(Arc<Flight>);

impl Leading {
    pub(super) fn failed(&self, reason: String) {
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .failed = Some(reason);
    }

    pub(super) fn succeeded(&self, thumb: CaptureThumb) {
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .thumb = Some(thumb);
    }
}

fn flights() -> &'static Mutex<Vec<Arc<Flight>>> {
    static FLIGHTS: OnceLock<Mutex<Vec<Arc<Flight>>>> = OnceLock::new();
    FLIGHTS.get_or_init(|| Mutex::new(Vec::new()))
}

impl Flight {
    /// 没有人在派生 `key` 时登记由自己派生；已经有人在派生时等它结束。
    pub(super) fn lead(key: PathBuf) -> Lead {
        let mut flights = flights().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(flight) = flights.iter().find(|f| f.key == key).cloned() {
            drop(flights);
            let mut outcome = flight.outcome.lock().unwrap_or_else(|e| e.into_inner());
            while !outcome.done {
                outcome = flight
                    .finished
                    .wait(outcome)
                    .unwrap_or_else(|e| e.into_inner());
            }
            return Lead::Finished(outcome.failed.clone(), outcome.thumb.clone());
        }
        let flight = Arc::new(Flight {
            key,
            outcome: Mutex::default(),
            finished: Condvar::new(),
        });
        flights.push(flight.clone());
        Lead::Leading(Leading(flight))
    }
}

impl Drop for Leading {
    fn drop(&mut self) {
        flights()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|f| !Arc::ptr_eq(f, &self.0));
        self.0
            .outcome
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .done = true;
        self.0.finished.notify_all();
    }
}
