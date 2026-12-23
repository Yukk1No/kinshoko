//! 同一份东西只生成一次：几个线程同时要同一个 `key` 时，一个去做，其余等它的结果。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, PoisonError};

/// 正在做的几件事，各按 `key` 区分；`T` 是做的一方交给等待者的结果。
pub(crate) struct SingleFlight<T>(Mutex<Vec<Arc<Flight<T>>>>);

struct Flight<T> {
    key: PathBuf,
    outcome: Mutex<Outcome<T>>,
    finished: Condvar,
}

struct Outcome<T> {
    done: bool,
    value: Option<T>,
}

pub(crate) enum Lead<'a, T> {
    /// 由这个线程来做。
    Leading(Leading<'a, T>),
    /// 别人刚做完：它交出的结果；没有交时为空，要自己再看一次。
    Finished(Option<T>),
}

/// 由这个线程来做。放开时（包括失败与 panic）撤下登记并唤醒等待者。
pub(crate) struct Leading<'a, T> {
    flights: &'a SingleFlight<T>,
    flight: Arc<Flight<T>>,
}

impl<T: Clone> SingleFlight<T> {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(Vec::new()))
    }

    /// 没有人在做 `key` 时登记由自己来做；已经有人在做时等它结束。
    pub(crate) fn lead(&self, key: &Path) -> Lead<'_, T> {
        let mut flights = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(flight) = flights.iter().find(|f| f.key == key).cloned() {
            drop(flights);
            let outcome = flight
                .outcome
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            let outcome = flight
                .finished
                .wait_while(outcome, |o| !o.done)
                .unwrap_or_else(PoisonError::into_inner);
            return Lead::Finished(outcome.value.clone());
        }
        let flight = Arc::new(Flight {
            key: key.to_path_buf(),
            outcome: Mutex::new(Outcome {
                done: false,
                value: None,
            }),
            finished: Condvar::new(),
        });
        flights.push(flight.clone());
        Lead::Leading(Leading {
            flights: self,
            flight,
        })
    }
}

impl<T> Leading<'_, T> {
    /// 做完了，把结果交给等待者。
    pub(crate) fn finish(self, value: T) {
        self.outcome().value = Some(value);
    }

    fn outcome(&self) -> std::sync::MutexGuard<'_, Outcome<T>> {
        self.flight
            .outcome
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }
}

impl<T> Drop for Leading<'_, T> {
    fn drop(&mut self) {
        self.flights
            .0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|f| !Arc::ptr_eq(f, &self.flight));
        self.outcome().done = true;
        self.flight.finished.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn leading<'a>(flights: &'a SingleFlight<u8>, key: &str) -> Leading<'a, u8> {
        match flights.lead(Path::new(key)) {
            Lead::Leading(leading) => leading,
            Lead::Finished(_) => panic!("没有人在做 {key}"),
        }
    }

    /// 等另一个线程拿着 `leading` 那件事等在上面，再让 `end` 结束它；返回等到的结果。
    fn waiter_sees(end: impl FnOnce(Leading<'_, u8>)) -> Option<u8> {
        let flights = SingleFlight::new();
        let mine = leading(&flights, "a");
        // 别的 key 不受影响。
        drop(leading(&flights, "b"));
        std::thread::scope(|scope| {
            let waiter = scope.spawn(|| match flights.lead(Path::new("a")) {
                Lead::Finished(value) => value,
                Lead::Leading(_) => panic!("同一件事有两个线程在做"),
            });
            // 登记表、自己与等待者各拿着一份。
            while Arc::strong_count(&mine.flight) < 3 && !waiter.is_finished() {
                std::thread::yield_now();
            }
            end(mine);
            waiter.join().unwrap()
        })
    }

    #[test]
    fn a_waiter_gets_what_the_leader_made() {
        assert_eq!(waiter_sees(|leading| leading.finish(7)), Some(7));
    }

    #[test]
    fn a_leader_that_gives_up_or_panics_still_releases_its_waiters() {
        assert_eq!(waiter_sees(|leading| drop(leading)), None);
        let panicked = waiter_sees(|leading| {
            let caught = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
                let _leading = leading;
                panic!("生成时出错");
            }));
            assert!(caught.is_err());
        });
        assert_eq!(panicked, None);
    }

    #[test]
    fn a_finished_key_is_made_again_when_asked_later() {
        let flights = SingleFlight::new();
        leading(&flights, "a").finish(1);
        drop(leading(&flights, "a"));
    }
}
