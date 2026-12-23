//! 应用内的发布读屏障（#149 换位置）：从第一个看得见的写入到所有投影都改完，受影响资料库的读取
//! 等它做完再读；已经在途的读取按世代作废重读。这样应用里的读取只看到完整的前态或后态，
//! 不会同时看到 A 与 B 各有一张，也不会看到参考组已改指 B、B 却还没有那张图。
//!
//! 屏障只在进程内：操作系统直接查看文件不在承诺范围内（规格 §2.3）。移动线程自己的读取不等。
//! 等待有上限（[`WAIT_LIMIT`]）：持着别的锁读的调用方即使与移动线程互等，也只多等这么久。

use std::collections::HashMap;
use std::sync::{Condvar, LazyLock, Mutex};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

/// 读取最多等这么久；之后照读（并在日志里留一笔），不让界面卡住。
pub const WAIT_LIMIT: Duration = Duration::from_secs(3);

#[derive(Default)]
struct State {
    /// 正在发布的资料库：每个持有者线程立了几层。两笔移动可以同时涉及同一个库。
    active: HashMap<String, HashMap<ThreadId, usize>>,
    /// 每个资料库的世代：屏障每开、关一次前进。
    generation: HashMap<String, u64>,
}

static STATE: LazyLock<(Mutex<State>, Condvar)> = LazyLock::new(Default::default);

fn lock() -> std::sync::MutexGuard<'static, State> {
    STATE.0.lock().unwrap_or_else(|e| e.into_inner())
}

/// 屏障：持有期间这些资料库的读取等待。放下时前进世代并叫醒等待者。
#[must_use]
pub struct BarrierHold {
    libraries: Vec<String>,
    /// 立起它的线程。放下时按它记账，即使在别的线程上放下（启动时立起、恢复线程放下）。
    owner: ThreadId,
}

/// 为这些资料库立起屏障（重复的只算一次）。
pub fn hold<'a>(libraries: impl IntoIterator<Item = &'a str>) -> BarrierHold {
    let me = std::thread::current().id();
    let mut state = lock();
    let mut held = Vec::new();
    for library in libraries {
        if held.iter().any(|l| l == library) {
            continue;
        }
        held.push(library.to_owned());
        *state
            .active
            .entry(library.to_owned())
            .or_default()
            .entry(me)
            .or_default() += 1;
        *state.generation.entry(library.to_owned()).or_default() += 1;
    }
    BarrierHold {
        libraries: held,
        owner: me,
    }
}

impl Drop for BarrierHold {
    fn drop(&mut self) {
        let mut state = lock();
        for library in &self.libraries {
            if let Some(owners) = state.active.get_mut(library) {
                if let Some(n) = owners.get_mut(&self.owner) {
                    *n -= 1;
                    if *n == 0 {
                        owners.remove(&self.owner);
                    }
                }
                if owners.is_empty() {
                    state.active.remove(library);
                }
            }
            *state.generation.entry(library.clone()).or_default() += 1;
        }
        STATE.1.notify_all();
    }
}

/// 等这个资料库没有别的线程正在发布的移动（本线程自己持有的不等），返回此刻的世代。
fn settle_generation(library_id: &str) -> u64 {
    let me = std::thread::current().id();
    let deadline = Instant::now() + WAIT_LIMIT;
    let mut state = lock();
    loop {
        match state.active.get(library_id) {
            Some(owners) if owners.keys().any(|owner| *owner != me) => {
                let now = Instant::now();
                if now >= deadline {
                    crate::diagnostics::took(
                        "换位置：读屏障等待超时，照常读取",
                        now - WAIT_LIMIT,
                        None,
                    );
                    break;
                }
                state = STATE
                    .1
                    .wait_timeout(state, deadline - now)
                    .unwrap_or_else(|e| e.into_inner())
                    .0;
            }
            _ => break,
        }
    }
    state.generation.get(library_id).copied().unwrap_or(0)
}

/// 等这个资料库没有正在发布的移动（备份快照开始前用）。
pub fn settle(library_id: &str) {
    settle_generation(library_id);
}

/// 在屏障下读：先等发布做完，读完世代变了（读的途中有移动开始或结束）就作废重读。
pub fn read<T>(library_id: &str, mut f: impl FnMut() -> T) -> T {
    let mut last = None;
    for _ in 0..3 {
        let before = settle_generation(library_id);
        let value = f();
        let after = lock().generation.get(library_id).copied().unwrap_or(0);
        if after == before {
            return value;
        }
        last = Some(value);
    }
    last.unwrap_or_else(f)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn a_read_waits_for_the_publication_and_sees_the_after_state() {
        let published = Arc::new(AtomicBool::new(false));
        let hold = hold(["barrier-test-a"]);
        let reader = {
            let published = published.clone();
            std::thread::spawn(move || read("barrier-test-a", || published.load(Ordering::SeqCst)))
        };
        std::thread::sleep(Duration::from_millis(50));
        published.store(true, Ordering::SeqCst);
        drop(hold);
        assert!(reader.join().unwrap());
    }

    #[test]
    fn the_owner_thread_reads_through_its_own_barrier() {
        let _hold = hold(["barrier-test-b"]);
        assert_eq!(read("barrier-test-b", || 7), 7);
    }

    #[test]
    fn a_mover_waits_for_another_movers_publication_on_the_same_library() {
        let published = Arc::new(AtomicBool::new(false));
        let (standing, stood) = std::sync::mpsc::channel();
        let other = {
            let published = published.clone();
            std::thread::spawn(move || {
                let hold = hold(["barrier-test-d"]);
                standing.send(()).unwrap();
                // 睡多久都不影响对错：读的一方没等的话，多半会在这期间读到旧状态。
                std::thread::sleep(Duration::from_millis(50));
                published.store(true, Ordering::SeqCst);
                drop(hold);
            })
        };
        stood.recv().unwrap();
        let _mine = hold(["barrier-test-d"]);
        // 自己立着屏障，别的线程的那层还在：照样等它放下。
        assert!(read("barrier-test-d", || published.load(Ordering::SeqCst)));
        other.join().unwrap();
    }

    #[test]
    fn a_read_overlapping_a_publication_is_read_again() {
        let mut calls = 0;
        let value = read("barrier-test-c", || {
            calls += 1;
            if calls == 1 {
                drop(hold(["barrier-test-c"]));
            }
            calls
        });
        assert_eq!(value, 2);
    }
}
