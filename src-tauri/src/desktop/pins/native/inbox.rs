//! One FIFO per shell. Only the posted window message can start a UI turn.
//! Never hold the queue lock while posting, calling the courier or running orchestration.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use pin_shell::trace::{Step, Trace};
use pin_shell::{Key, PinInput};

use super::courier::Job;
use super::port::RenderEvent;
use crate::sync::lock;

#[cfg(test)]
mod tests;

const BATCH: usize = 64;

pub(super) enum Event {
    Input(PinInput),
    Render(RenderEvent),
    Tick(Instant),
}

#[derive(Default)]
enum Wake {
    #[default]
    Idle,
    Posted,
    Backoff,
}

#[derive(Default)]
struct Queue {
    events: VecDeque<Event>,
    receipt_retries: u8,
    wake: Wake,
    key: Option<Key>,
    trace: Trace,
    deadline: Option<Instant>,
}

pub(super) struct Inbox {
    queue: Mutex<Queue>,
    post: Box<dyn Fn() -> Result<(), String> + Send + Sync>,
    send: Box<dyn Fn(Job) + Send + Sync>,
}

impl Inbox {
    pub fn new(
        post: impl Fn() -> Result<(), String> + Send + Sync + 'static,
        send: impl Fn(Job) + Send + Sync + 'static,
    ) -> Arc<Self> {
        Arc::new(Self {
            queue: Mutex::default(),
            post: Box::new(post),
            send: Box::new(send),
        })
    }

    pub fn render(self: &Arc<Self>, event: RenderEvent) {
        self.push(Event::Render(event), None, Trace::default());
    }

    pub fn push(self: &Arc<Self>, event: Event, key: Option<Key>, trace: Trace) {
        let mut q = lock(&self.queue);
        q.events.push_back(event);
        if !matches!(q.wake, Wake::Idle) {
            trace.mark(Step::WakeMerged);
            return;
        }
        q.key = key;
        q.trace = trace;
        q.wake = Wake::Posted;
        drop(q);
        self.request(trace);
    }

    fn request(self: &Arc<Self>, trace: Trace) {
        trace.mark(Step::WakeRequested);
        if let Err(reason) = (self.post)() {
            trace.mark(Step::WakeFailed);
            self.defer(reason);
        }
    }

    fn defer(self: &Arc<Self>, reason: String) {
        let mut q = lock(&self.queue);
        if !matches!(q.wake, Wake::Posted) {
            return;
        }
        // Stop retrying stuck teardown queues after six retries. Keep normal input
        // wake ownership unchanged until a detach receipt actually joins the queue.
        // Keep the FIFO intact. A new event can restart it, including a retried detach.
        let has_receipt = q
            .events
            .iter()
            .any(|e| matches!(e, Event::Render(RenderEvent::Detached { .. })));
        if has_receipt {
            if q.receipt_retries == 6 {
                q.trace.mark(Step::DetachWakeExhausted);
                q.wake = Wake::Idle;
                q.receipt_retries = 0;
                return;
            }
            q.receipt_retries += 1;
        }
        q.wake = Wake::Backoff;
        let key = q.key;
        drop(q);
        (self.send)(Job::PumpFailed(key, reason, Arc::downgrade(self)));
    }

    pub fn busy(self: &Arc<Self>) {
        lock(&self.queue).trace.mark(Step::PumpFailed);
        self.defer("nested pin drain".into());
    }

    pub fn retry(self: &Arc<Self>) {
        let mut q = lock(&self.queue);
        if matches!(q.wake, Wake::Backoff) {
            q.wake = Wake::Posted;
            let trace = q.trace;
            drop(q);
            self.request(trace);
        }
    }

    // No more message turns at exit. Take one snapshot, including a rejected wake.
    pub fn take_for_exit(&self) -> Vec<Event> {
        let mut q = lock(&self.queue);
        let deadline = q.deadline;
        q.events
            .drain(..)
            .filter(|event| !matches!(event, Event::Tick(at) if Some(*at) != deadline))
            .collect()
    }

    pub fn take(self: &Arc<Self>) -> Vec<Event> {
        let mut q = lock(&self.queue);
        if !matches!(q.wake, Wake::Posted) {
            return Vec::new();
        }
        q.wake = Wake::Idle;
        q.receipt_retries = 0;
        q.trace.mark(Step::PumpEntered);
        let count = BATCH.min(q.events.len());
        let mut batch: Vec<_> = q.events.drain(..count).collect();
        batch.retain(|event| {
            if let Event::Tick(at) = event {
                if q.deadline != Some(*at) {
                    return false;
                }
                q.deadline = None;
            }
            true
        });
        if !q.events.is_empty() {
            q.wake = Wake::Posted;
            q.key = None;
            q.trace = Trace::default();
            drop(q);
            self.request(Trace::default());
        }
        batch
    }

    pub fn deadline(self: &Arc<Self>, at: Option<Instant>) {
        let mut q = lock(&self.queue);
        if q.deadline != at {
            q.deadline = at;
            drop(q);
            (self.send)(Job::Deadline(at, Arc::downgrade(self)));
        }
    }

    pub fn expire(self: &Arc<Self>, at: Instant) {
        // Keep the deadline armed until taken so a busy FIFO cannot enqueue it twice.
        if lock(&self.queue).deadline == Some(at) {
            self.push(Event::Tick(at), None, Trace::default());
        }
    }
}
