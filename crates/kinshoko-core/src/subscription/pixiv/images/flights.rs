//! Coalesce before looking up the pack or taking a CDN slot. Never hold the
//! registry lock across disk I/O, the network, or a wait for another request.
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
use std::sync::{Arc, Mutex, mpsc};

use super::{Image, POLL, RequestEpoch, SourceError};

type Key = (Arc<str>, RequestEpoch, u64);
type Reply = Result<Image, SourceError>;
type Shared = (Arc<Reply>, Arc<Mutex<()>>);
type Waiters = Vec<mpsc::Sender<Shared>>;

#[derive(Default)]
pub(super) struct Flights(Mutex<HashMap<Key, Waiters>>);

impl Flights {
    #[cfg(test)]
    pub(super) fn wait_for_readers(&self, count: usize) {
        let start = std::time::Instant::now();
        while self.0.lock().unwrap().values().all(|v| v.len() < count) {
            assert!(start.elapsed() < std::time::Duration::from_secs(5));
            std::thread::yield_now();
        }
    }

    pub(super) fn run(
        &self,
        key: Key,
        cancelled: impl Fn() -> bool,
        read: impl FnOnce() -> Reply,
    ) -> Reply {
        let registry = || self.0.lock().unwrap_or_else(|e| e.into_inner());
        let mut flights = registry();
        let (reply, gate) = if let Some(waiters) = flights.get_mut(&key) {
            let (tx, rx) = mpsc::channel();
            waiters.push(tx);
            drop(flights);
            loop {
                match rx.recv_timeout(POLL) {
                    Ok(shared) => break shared,
                    Err(mpsc::RecvTimeoutError::Timeout) if !cancelled() => continue,
                    Err(_) => return Err(SourceError::Cancelled),
                }
            }
        } else {
            flights.insert(key.clone(), Vec::new());
            drop(flights);
            // Always disconnect readers on unwind, then propagate the original panic.
            let result = catch_unwind(AssertUnwindSafe(read));
            let waiters = registry().remove(&key).unwrap_or_default();
            let reply = result.unwrap_or_else(|panic| resume_unwind(panic));
            if waiters.is_empty() {
                return reply;
            }
            let shared = (Arc::new(reply), Arc::new(Mutex::new(())));
            for waiter in waiters {
                let _ = waiter.send(shared.clone());
            }
            shared
        };
        // Each response owns a Vec. Serialize unwraps only within this flight:
        // simultaneous unwrap_or_clone calls could all copy the same buffer.
        let _copy = gate.lock().unwrap_or_else(|e| e.into_inner());
        if cancelled() {
            drop(reply);
            return Err(SourceError::Cancelled);
        }
        Arc::unwrap_or_clone(reply)
    }
}
