//! 放慢请求（#366）：同一个订阅来源的相邻两次请求至少隔开一段时间，等待期间可以取消。
//!
//! 画师在界面里亲手发的请求（应用内浏览、查找画师，#461）排在后台检查前面：有手动请求在等时，
//! 后台检查让出下一个空档。缩略图走 CDN，不排这个队，只限同时进行的数量（[`Slots`]）。

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// 相邻两次请求的间隔。原型每次隔 1–1.5 秒没有遇到限流（#367），批量检查再放慢一些。
pub const API_GAP: Duration = Duration::from_secs(3);
pub const DOWNLOAD_GAP: Duration = Duration::from_secs(2);
/// 画师在界面里点出来的接口请求（翻页、切页、打开画师）只隔这么久：一次请求本身只要 0.2–0.4 秒，
/// 等满后台的间隔就是翻页切页时最慢的一环（订阅页提速，见 `docs/validation/subscriptions-speed.md`）。
/// 人手点的速度本来就像正常用 pixiv；pixiv 一喊限流，照样全部停下。
pub const FOREGROUND_GAP: Duration = Duration::from_millis(500);
/// 同时下载的缩略图最多几张。一页 30 张在画师的网络上实测：同时 4 张约 870 ms，8 张约 500 ms。
pub const THUMBNAIL_SLOTS: usize = 8;

/// 等待时每隔多久看一次取消与排队情况。
pub(super) const POLL: Duration = Duration::from_millis(50);

/// 谁发的请求。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    /// 后台检查。
    Background,
    /// Detail refreshes yield to browsing and give up when its queue stays busy.
    Profile,
    /// 画师在界面里亲手发的请求，排在后台检查前面。
    Foreground,
}

#[derive(Debug, Default)]
struct Queue {
    last: Option<Instant>,
    /// 正在等的手动请求有几个。
    foreground_waiting: usize,
}

/// 一个请求节拍器。
#[derive(Debug)]
pub struct Pacer {
    gap: Duration,
    /// 手动请求离上一个请求（不论谁发的）至少隔多久；不大于 `gap`。
    foreground_gap: Duration,
    queue: Mutex<Queue>,
}

/// 问一次轮不轮得到的回答。
#[derive(Debug, PartialEq, Eq)]
enum Turn {
    /// 可以发，已记作最近一次请求。
    Go,
    /// 还不行：离间隔满还差这么久；为零时是在让着手动请求。
    Later(Duration),
}

/// 手动请求离开等待（发出或取消）时减掉排队数。
struct Waiting<'a>(&'a Mutex<Queue>);

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut queue = self.0.lock().unwrap_or_else(|e| e.into_inner());
        queue.foreground_waiting -= 1;
    }
}

impl Pacer {
    /// 所有请求都隔 `gap`。
    pub fn new(gap: Duration) -> Pacer {
        Pacer {
            gap,
            foreground_gap: gap,
            queue: Mutex::new(Queue::default()),
        }
    }

    /// 手动请求只隔 `gap`（不超过后台的间隔）。
    pub fn foreground_gap(mut self, gap: Duration) -> Pacer {
        self.foreground_gap = gap.min(self.gap);
        self
    }

    /// 等到可以发下一个请求。`cancel` 置位时立即返回 `false`，不发请求。
    /// 后台请求在有手动请求排队时一直让着。
    pub fn wait(&self, priority: Priority, cancel: &AtomicBool) -> bool {
        let deadline =
            (priority == Priority::Profile).then(|| Instant::now() + Duration::from_secs(12));
        let _waiting = (priority == Priority::Foreground).then(|| self.queue_up());
        loop {
            if cancel.load(Ordering::SeqCst) || deadline.is_some_and(|at| Instant::now() >= at) {
                return false;
            }
            match self.turn(priority, Instant::now) {
                Turn::Go => return true,
                Turn::Later(left) => {
                    std::thread::sleep(left.clamp(Duration::from_millis(1), POLL));
                }
            }
        }
    }

    /// 手动请求开始排队，放下返回值即离开。
    fn queue_up(&self) -> Waiting<'_> {
        self.lock().foreground_waiting += 1;
        Waiting(&self.queue)
    }

    /// 看一眼现在轮不轮得到；轮到时记下这次请求。`now` 在拿到队列之后才读：等锁的工夫也算进间隔。
    fn turn(&self, priority: Priority, now: impl FnOnce() -> Instant) -> Turn {
        let mut queue = self.lock();
        let now = now();
        let gap = if priority == Priority::Foreground {
            self.foreground_gap
        } else {
            self.gap
        };
        let ready = queue.last.map_or(now, |last| last + gap);
        let yielding = priority != Priority::Foreground && queue.foreground_waiting > 0;
        if now >= ready && !yielding {
            queue.last = Some(now);
            return Turn::Go;
        }
        Turn::Later(ready.saturating_duration_since(now))
    }

    /// 有几个手动请求在等。
    #[cfg(test)]
    pub(crate) fn foreground_waiting(&self) -> usize {
        self.lock().foreground_waiting
    }

    /// 当作离上一个请求已经够久：测试不必真的等满间隔。
    #[cfg(test)]
    pub(crate) fn pass_gap(&self) {
        self.lock().last = None;
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Queue> {
        self.queue.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// 限制同时进行的请求数。
#[derive(Debug)]
pub struct Slots {
    max: usize,
    queue: Mutex<SlotQueue>,
}

#[derive(Debug, Default)]
struct SlotQueue {
    used: usize,
    waiting: VecDeque<Arc<Condvar>>,
}

impl SlotQueue {
    fn wake_next(&self) {
        if let Some(next) = self.waiting.front() {
            next.notify_one();
        }
    }
}

/// 占着的一个名额，放下时还回去。
pub struct Slot<'a>(&'a Slots);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        let mut queue = self.0.queue.lock().unwrap_or_else(|e| e.into_inner());
        queue.used -= 1;
        queue.wake_next();
    }
}

impl Slots {
    pub fn new(max: usize) -> Slots {
        Slots {
            max,
            queue: Mutex::default(),
        }
    }

    /// 等到有空名额。`cancel` 置位时为空。
    pub fn take(&self, cancel: &AtomicBool) -> Option<Slot<'_>> {
        self.take_until(|| cancel.load(Ordering::SeqCst))
    }

    // Only the head can take a slot. Polling checks cancellation, never a queue deadline.
    pub(crate) fn take_until(&self, cancelled: impl Fn() -> bool) -> Option<Slot<'_>> {
        let mut queue = self.queue.lock().unwrap_or_else(|e| e.into_inner());
        let turn = Arc::new(Condvar::new());
        queue.waiting.push_back(turn.clone());
        loop {
            if cancelled() {
                queue.waiting.retain(|item| !Arc::ptr_eq(item, &turn));
                queue.wake_next();
                return None;
            }
            if queue.used < self.max
                && queue
                    .waiting
                    .front()
                    .is_some_and(|head| Arc::ptr_eq(head, &turn))
            {
                queue.waiting.pop_front();
                queue.used += 1;
                if queue.used < self.max {
                    queue.wake_next();
                }
                return Some(Slot(self));
            }
            queue = turn
                .wait_timeout(queue, POLL)
                .unwrap_or_else(|e| e.into_inner())
                .0;
        }
    }
}

/// 一个订阅来源共用的节拍：检查线程与界面里的浏览、查找画师、读关注排同一个队，不会叠在一起加快。
#[derive(Debug)]
pub struct Pacers {
    pub(crate) api: Pacer,
    pub(crate) download: Pacer,
    /// 应用内浏览的缩略图（#461）。
    pub thumbnails: Slots,
}

impl Default for Pacers {
    fn default() -> Self {
        Pacers {
            api: Pacer::new(API_GAP).foreground_gap(FOREGROUND_GAP),
            download: Pacer::new(DOWNLOAD_GAP),
            thumbnails: Slots::new(THUMBNAIL_SLOTS),
        }
    }
}

impl Pacers {
    /// 等到可以发下一个接口请求；见 [`Pacer::wait`]。
    pub(crate) fn api(&self, priority: Priority, cancel: &AtomicBool) -> bool {
        self.api.wait(priority, cancel)
    }

    /// 等到可以下载下一张原图；见 [`Pacer::wait`]。
    pub fn download(&self, priority: Priority, cancel: &AtomicBool) -> bool {
        self.download.wait(priority, cancel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn ms(ms: u64) -> Duration {
        Duration::from_millis(ms)
    }

    /// 间隔按给定的时刻算，不真的等；只有 [`Pacer::wait`] 自己的循环用真实时间，且只查下限。
    #[test]
    fn requests_are_spaced_by_the_gap() {
        let pacer = Pacer::new(ms(80));
        let start = Instant::now();
        let turn = |at| pacer.turn(Priority::Background, || start + at);
        assert_eq!(turn(ms(0)), Turn::Go, "第一个不用等");
        assert_eq!(turn(ms(0)), Turn::Later(ms(80)));
        assert_eq!(turn(ms(79)), Turn::Later(ms(1)));
        assert_eq!(turn(ms(80)), Turn::Go);
        assert_eq!(turn(ms(100)), Turn::Later(ms(60)), "从上一个请求起算");
    }

    #[test]
    fn waiting_lasts_at_least_the_gap() {
        let pacer = Pacer::new(ms(20));
        let cancel = AtomicBool::new(false);
        let start = Instant::now();
        assert!(pacer.wait(Priority::Background, &cancel));
        assert!(pacer.wait(Priority::Background, &cancel));
        assert!(start.elapsed() >= ms(20));
    }

    #[test]
    fn requests_the_artist_makes_only_wait_the_short_gap() {
        let pacer = Pacer::new(ms(400)).foreground_gap(ms(80));
        let start = Instant::now();
        let turn = |priority, at| pacer.turn(priority, || start + at);
        assert_eq!(turn(Priority::Background, ms(0)), Turn::Go);
        // 画师点的请求只隔短的一段，不论上一个是谁发的。
        assert_eq!(turn(Priority::Foreground, ms(79)), Turn::Later(ms(1)));
        assert_eq!(turn(Priority::Foreground, ms(80)), Turn::Go);
        assert_eq!(turn(Priority::Foreground, ms(160)), Turn::Go);
        // 后台检查仍从上一个请求起隔满长的一段，后台读画师资料也一样。
        for (priority, last) in [(Priority::Background, 160), (Priority::Profile, 560)] {
            assert_eq!(turn(priority, ms(last + 399)), Turn::Later(ms(1)));
            assert_eq!(turn(priority, ms(last + 400)), Turn::Go);
        }
    }

    #[test]
    fn cancel_stops_the_wait_without_a_request() {
        let pacer = Pacer::new(Duration::from_secs(60));
        let cancel = AtomicBool::new(false);
        assert!(pacer.wait(Priority::Foreground, &cancel));
        cancel.store(true, Ordering::SeqCst);
        assert!(!pacer.wait(Priority::Foreground, &cancel));
        // 取消的手动请求不再占着队，后台请求不会一直让下去。
        assert_eq!(pacer.lock().foreground_waiting, 0);
    }

    #[test]
    fn foreground_requests_go_before_waiting_background_ones() {
        let pacer = Pacer::new(ms(150));
        let start = Instant::now();
        let turn = |priority, at| pacer.turn(priority, || start + at);
        assert_eq!(turn(Priority::Background, ms(0)), Turn::Go);
        // 后台请求先开始等，手动请求晚一点来，仍然先发。
        assert_eq!(turn(Priority::Background, ms(10)), Turn::Later(ms(140)));
        let waiting = pacer.queue_up();
        for background in [Priority::Background, Priority::Profile] {
            assert_eq!(turn(background, ms(150)), Turn::Later(ms(0)), "让着");
        }
        assert_eq!(turn(Priority::Foreground, ms(150)), Turn::Go);
        drop(waiting);
        assert_eq!(turn(Priority::Background, ms(299)), Turn::Later(ms(1)));
        assert_eq!(turn(Priority::Background, ms(300)), Turn::Go);
    }

    #[test]
    fn a_newcomer_cannot_take_a_released_slot_before_the_waiter() {
        let slots = Slots::new(1);
        let cancel = AtomicBool::new(false);
        let held = slots.take(&cancel).unwrap();
        let order = Mutex::new(Vec::new());
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _slot = slots.take(&cancel).unwrap();
                order.lock().unwrap().push(1);
            });
            while slots.queue.lock().unwrap().waiting.is_empty() {
                std::thread::yield_now();
            }
            drop(held);
            let _slot = slots.take(&cancel).unwrap();
            order.lock().unwrap().push(2);
        });
        assert_eq!(order.into_inner().unwrap(), [1, 2]);
    }

    #[test]
    fn a_cancelled_waiter_leaves_without_waiting_for_a_release() {
        let slots = Slots::new(1);
        let cancel = AtomicBool::new(false);
        let held = slots.take(&cancel).unwrap();
        std::thread::scope(|scope| {
            let waiting = scope.spawn(|| slots.take(&cancel).is_none());
            while slots.queue.lock().unwrap().waiting.is_empty() {
                std::thread::yield_now();
            }
            cancel.store(true, Ordering::SeqCst);
            assert!(waiting.join().unwrap());
        });
        drop(held);
        assert!(slots.queue.lock().unwrap().waiting.is_empty());
    }

    #[test]
    fn slots_limit_concurrent_requests() {
        let slots = Slots::new(2);
        let cancel = AtomicBool::new(false);
        let a = slots.take(&cancel).unwrap();
        let _b = slots.take(&cancel).unwrap();
        cancel.store(true, Ordering::SeqCst);
        assert!(slots.take(&cancel).is_none());
        cancel.store(false, Ordering::SeqCst);
        drop(a);
        assert!(slots.take(&cancel).is_some());
    }
}
