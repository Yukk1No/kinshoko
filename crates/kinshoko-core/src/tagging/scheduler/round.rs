use super::*;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export)]
pub struct TaggingSnapshot {
    #[serde(flatten)]
    pub status: TaggingStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub feedback: Option<TaggingFeedback>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaggingFeedback {
    #[ts(type = "number")]
    pub revision: u64,
    pub wave: Option<TaggingWave>,
    pub last: Option<TaggingCompletion>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaggingWave {
    pub id: String,
    pub input_open: bool,
    #[ts(type = "number")]
    pub tagged: u64,
    /// 这一轮的比例。`input_open` 时按最近一次数到的张数算，新图进来会变小；收图结束后重新数过才再给出。
    pub progress: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaggingCompletion {
    pub id: String,
    #[ts(type = "number")]
    pub count: u64,
    pub partial: bool,
    #[ts(type = "number")]
    pub finished_at_ms: u64,
}

#[must_use]
pub struct TaggingInput(Arc<Shared>);

impl TaggingInput {
    pub(super) fn new(shared: &Arc<Shared>) -> Self {
        shared.update_control(|c| c.round.input(true));
        Self(shared.clone())
    }
}

impl Drop for TaggingInput {
    fn drop(&mut self) {
        self.0.wake(|c| c.round.input(false));
    }
}

struct ActiveWave {
    id: String,
    start: u32,
    tagged: u32,
    /// 最近一次数到的、还没打的张数。
    remaining: u32,
    /// `remaining` 是最近一次收图或控制变化之后数的。
    counted: bool,
}

// A scan that began before the deadline cannot certify silence, even if it finishes late.
pub(super) struct Scan {
    generation: u64,
    started: Instant,
}

#[derive(Default)]
pub(super) struct Round {
    active_inputs: usize,
    input_generation: u64,
    candidate: Option<Instant>,
    wave: Option<ActiveWave>,
    last: Option<TaggingCompletion>,
    revision: u64,
}

const JS_MAX: u64 = (1 << 53) - 1;

impl Round {
    fn feedback(&self) -> TaggingFeedback {
        let input_open = self.active_inputs != 0;
        let wave = self.wave.as_ref().map(|w| {
            let tagged = u64::from(w.tagged - w.start);
            // 收图期间总数本来就会变，用已知的；收完之后不能把旧的总数当作最终的。
            let progress = (w.remaining > 0 && (input_open || w.counted))
                .then(|| tagged as f64 / (tagged + u64::from(w.remaining)) as f64);
            TaggingWave {
                id: w.id.clone(),
                input_open,
                tagged,
                progress,
            }
        });
        TaggingFeedback {
            revision: self.revision,
            wave,
            last: self.last.clone(),
        }
    }

    pub(super) fn revision(&self) -> u64 {
        self.revision
    }

    /// Returns the maximum wait before the next scan when a wave is still open:
    /// - `Some(remaining)` when waiting for the quiet-period deadline (`since + quiet`),
    /// - `Some(poll_interval)` when a wave is open without a candidate yet,
    /// - `None` when no wave is active and the worker is truly idle.
    pub(super) fn certification_wait(
        &self,
        now: Instant,
        quiet: Duration,
        poll_interval: Duration,
    ) -> Option<Duration> {
        self.wave.as_ref()?;
        Some(match self.candidate {
            Some(since) if poll_interval <= quiet => {
                since.checked_add(quiet).map_or(Duration::ZERO, |deadline| {
                    deadline.saturating_duration_since(now)
                })
            }
            _ => poll_interval,
        })
    }

    pub(super) fn snapshot(&self, status: TaggingStatus) -> TaggingSnapshot {
        TaggingSnapshot {
            status,
            feedback: (self.revision != 0).then(|| self.feedback()),
        }
    }

    pub(super) fn status_changed(&mut self) {
        if self.revision > 0 {
            self.changed();
        }
    }

    fn changed(&mut self) {
        self.revision = (self.revision + 1).min(JS_MAX);
    }

    fn update(&mut self, f: impl FnOnce(&mut Self)) {
        let old = self.feedback();
        f(self);
        if self.revision == 0 || self.feedback() != old {
            self.changed();
        }
    }

    fn input(&mut self, begin: bool) {
        self.update(|r| {
            if begin {
                r.active_inputs += 1;
            } else {
                r.active_inputs -= 1;
            }
            r.reset_scan();
        });
    }

    // Control changes also invalidate scans that straddle a pause/resume or a retry.
    pub(super) fn invalidate(&mut self) {
        if self.wave.is_some() {
            self.update(Self::reset_scan);
        } else {
            self.reset_scan();
        }
    }

    fn reset_scan(&mut self) {
        self.input_generation += 1;
        self.candidate = None;
        if let Some(w) = &mut self.wave {
            w.counted = false;
        }
    }

    pub(super) fn current(&self, scan: &Scan) -> bool {
        scan.generation == self.input_generation
    }

    pub(super) fn scan(&self, started: Instant) -> Scan {
        Scan {
            generation: self.input_generation,
            started,
        }
    }

    pub(super) fn work(&mut self, tagged: u32, remaining: u32, counted: bool) {
        self.update(|r| {
            r.candidate = None;
            let w = r.wave.get_or_insert_with(|| ActiveWave {
                id: uuid::Uuid::new_v4().to_string(),
                start: tagged,
                tagged,
                remaining,
                counted,
            });
            w.remaining = remaining;
            w.counted = counted;
        });
    }

    pub(super) fn committed(&mut self, tagged: u32) {
        self.update(|r| {
            if let Some(w) = &mut r.wave {
                w.tagged = tagged;
                w.remaining = w.remaining.saturating_sub(1);
            }
        });
    }

    pub(super) fn empty(&mut self, scan: Scan, now: Instant, quiet: Duration, partial: bool) {
        if self.wave.is_none() || self.active_inputs != 0 || !self.current(&scan) {
            return;
        }
        let Some(since) = self.candidate else {
            self.candidate = Some(now);
            self.update(|r| r.wave.as_mut().unwrap().remaining = 0);
            return;
        };
        if scan.started.duration_since(since) < quiet {
            return;
        }
        self.candidate = None;
        let w = self.wave.take().unwrap();
        let count = u64::from(w.tagged - w.start);
        if count > 0 {
            self.last = Some(TaggingCompletion {
                id: w.id,
                count,
                partial,
                finished_at_ms: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis()
                    .min(JS_MAX.into()) as u64,
            });
        }
        self.changed();
    }
}

/// 自动标签的当前状态，所有资料库合计，供界面显示。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum TaggingStatus {
    Starting {
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        device: Option<Device>,
    },
    /// 本机条件不满足任何模型。
    #[serde(rename_all = "camelCase")]
    NoDevice {
        #[ts(as = "Vec<crate::error_projection::ErrorKind>")]
        reasons: Vec<TaggingProblem>,
    },
    /// 首次使用：模型还没下载，等画师确认（显示大小；`downloaded` 是上次中断时已下的部分）。
    /// `fallback` 是自动档退到这个模型的原因（例如没有独立显卡）；没有退让时为空。
    /// `cancelled`：画师刚取消了下载（#213），界面不再催下载。
    #[serde(rename_all = "camelCase")]
    NeedsDownload {
        model: String,
        #[ts(type = "number")]
        size: u64,
        #[ts(type = "number")]
        downloaded: u64,
        #[ts(as = "Option<Vec<crate::error_projection::ErrorKind>>")]
        fallback: Option<Vec<TaggingProblem>>,
        cancelled: bool,
    },
    #[serde(rename_all = "camelCase")]
    Downloading {
        model: String,
        #[ts(type = "number")]
        downloaded: u64,
        #[ts(type = "number")]
        total: u64,
    },
    /// 校验哈希、改写为分块注意力。
    #[serde(rename_all = "camelCase")]
    Preparing { model: String },
    /// 正在打标；`tagged` 是本次运行打过的张数，`gpu` 是在用的显卡（CPU 档为空）。
    /// 这一轮（从上次没有待打标的图算起）的进度是 `done / (done + remaining)`：`done` 是这一轮处理过的张数
    /// （含无法读取的图），`remaining` 是各库还没处理的张数合计（含正在打的这张）。
    #[serde(rename_all = "camelCase")]
    Running {
        model: String,
        device: Device,
        gpu: Option<String>,
        tagged: u32,
        done: u32,
        remaining: u32,
    },
    /// 能打开的资料库都没有待打标的图；会话已结束，不占显存。`tagged` 同 `Running`，含刚打完的最后一张。
    /// `unknown` 是暂时打不开、数不出未打标张数的资料库个数，`failed` 是各库打不上标的图按两类合计（#475，
    /// 不含回收站中的）：两者不为 0 时都不算已全部打完。
    #[serde(rename_all = "camelCase")]
    Idle {
        model: String,
        device: Device,
        gpu: Option<String>,
        tagged: u32,
        unknown: u32,
        failed: FailedTagging,
    },
    /// 画师暂停了打标；会话已结束，显存已归还。
    Paused,
    /// 有全屏程序或演示模式，自动让出（#212）；会话已结束，显存已归还，恢复后自己继续。
    YieldedToFullScreen,
    /// 出错，稍后自动重试。
    #[serde(rename_all = "camelCase")]
    Failed {
        #[ts(as = "crate::error_projection::ErrorKind")]
        reason: TaggingProblem,
    },
}

impl Default for TaggingStatus {
    fn default() -> Self {
        Self::Starting { device: None }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_uses_the_known_total_during_input_and_a_fresh_count_after_it() {
        let mut r = Round::default();
        let progress = |r: &Round| r.feedback().wave.unwrap().progress;
        r.work(7, 4, true);
        r.committed(8);
        assert_eq!(progress(&r), Some(0.25));
        r.input(true);
        assert_eq!(progress(&r), Some(0.25));
        let rev = r.feedback().revision;
        r.input(true);
        r.input(false);
        assert_eq!(r.feedback().revision, rev);
        r.input(false);
        assert_eq!(progress(&r), None);
        r.work(8, 3, false);
        assert_eq!(progress(&r), None);
        r.work(8, 1, true);
        assert_eq!(progress(&r), Some(0.5));
        r.committed(9);
        assert_eq!(progress(&r), None);
    }

    #[test]
    fn only_a_fresh_scan_after_three_seconds_closes_the_wave() {
        let mut r = Round::default();
        let now = Instant::now();
        r.input(true);
        assert!(r.feedback().wave.is_none());
        r.work(10, 3, true);
        let id = r.feedback().wave.unwrap().id;
        r.input(true);
        r.input(false);
        for i in 1..=3 {
            r.committed(10 + i);
            r.empty(r.scan(now), now, Duration::ZERO, false);
            assert_eq!(r.feedback().wave.unwrap().id, id);
            assert!(r.feedback().last.is_none());
        }
        let end = now + Duration::from_secs(90);
        r.empty(r.scan(end), end, Duration::ZERO, false);
        assert!(r.feedback().wave.unwrap().input_open);
        r.input(false);
        let quiet = Duration::from_secs(3);
        r.empty(r.scan(end), end, quiet, false);
        let stale = r.scan(end + quiet);
        r.input(true);
        r.input(false);
        r.empty(stale, end + quiet, quiet, false);
        assert!(r.feedback().last.is_none());
        r.work(13, 1, true);
        r.committed(14);
        let start = end + quiet;
        r.empty(r.scan(start), start, quiet, false);
        let late = start + quiet;
        r.empty(
            r.scan(start + Duration::from_millis(2999)),
            late,
            quiet,
            false,
        );
        assert!(r.feedback().last.is_none());
        r.empty(r.scan(late), late, quiet, true);
        let last = r.feedback().last.unwrap();
        assert_eq!((last.id.clone(), last.count, last.partial), (id, 4, true));
        r.work(14, 1, false);
        assert!(r.feedback().wave.unwrap().progress.is_none());
        r.empty(r.scan(late), late, quiet, false);
        r.empty(r.scan(late + quiet), late + quiet, quiet, false);
        assert!(r.feedback().wave.is_none());
        assert_eq!(r.feedback().last, Some(last));
    }
}
