//! Coalesce before looking up the pack or taking a CDN slot. Never hold the
//! registry lock across disk I/O, the network, or a wait for another request.
use std::collections::HashMap;
use std::sync::{Arc, Mutex, mpsc};

use super::{Image, POLL, RequestEpoch, SourceError};

type Key = (String, RequestEpoch, u64);
type Reply = Result<Image, SourceError>;
type Waiters = Vec<mpsc::Sender<Arc<Reply>>>;

#[derive(Default)]
pub(super) struct Flights(Mutex<HashMap<Key, Waiters>>);

struct Leader<'a> {
    flights: &'a Flights,
    key: Key,
    reply: Option<Arc<Reply>>,
}

impl Drop for Leader<'_> {
    fn drop(&mut self) {
        let waiters = self
            .flights
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.key);
        // On unwind, dropping the senders disconnects every waiter.
        if let (Some(waiters), Some(reply)) = (waiters, &self.reply) {
            for waiter in waiters {
                // A cancelled reader no longer needs the result.
                let _ = waiter.send(reply.clone());
            }
        }
    }
}

impl Flights {
    #[cfg(test)]
    pub(super) fn wait_for_reader(&self) {
        let start = std::time::Instant::now();
        while self.0.lock().unwrap().values().all(Vec::is_empty) {
            assert!(start.elapsed() < std::time::Duration::from_secs(5));
            std::thread::yield_now();
        }
    }

    pub(super) fn run(
        &self,
        key: Key,
        cancelled: impl Fn() -> bool,
        read: impl FnOnce(&str) -> Reply,
    ) -> Reply {
        let mut flights = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(waiters) = flights.get_mut(&key) {
            let (tx, rx) = mpsc::channel();
            waiters.push(tx);
            drop(flights);
            while !cancelled() {
                match rx.recv_timeout(POLL) {
                    Ok(reply) => return Arc::unwrap_or_clone(reply),
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            return Err(SourceError::Cancelled);
        }
        flights.insert(key.clone(), Vec::new());
        drop(flights);
        let mut leader = Leader {
            flights: self,
            key,
            reply: None,
        };
        let reply = Arc::new(read(&leader.key.0));
        leader.reply = Some(reply.clone());
        drop(leader);
        Arc::unwrap_or_clone(reply)
    }
}
