use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

pub static WORKERS: AtomicUsize = AtomicUsize::new(1);
pub static BATCH: AtomicUsize = AtomicUsize::new(16);
pub static FAST: AtomicUsize = AtomicUsize::new(0);

const NAMES: [&str; 16] = [
    "input",
    "hash1",
    "hash2",
    "codec",
    "linear",
    "sample",
    "kernel",
    "write",
    "original",
    "publish",
    "cache_lock",
    "session_lock",
    "permit",
    "budget",
    "pixels",
    "accent",
];
static NS: [AtomicU64; NAMES.len()] = [const { AtomicU64::new(0) }; NAMES.len()];

pub fn timed<T>(index: usize, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let value = f();
    add(index, start);
    value
}

pub fn add(index: usize, start: Instant) {
    NS[index].fetch_add(start.elapsed().as_nanos() as u64, Relaxed);
}

pub fn reset() -> String {
    NAMES
        .iter()
        .zip(&NS)
        .map(|(name, v)| format!("{name}={:.4}", v.swap(0, Relaxed) as f64 / 1e6))
        .collect::<Vec<_>>()
        .join(" ")
}
