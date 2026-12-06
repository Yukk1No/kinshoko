//! Timing samples: one discarded warm-up per operation, then median, P95 and every round.

use std::time::Instant;

use serde_json::{Map, Value, json};

pub(crate) fn ms(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1000.0
}

/// Nearest-rank percentile of an already sorted, non-empty slice.
fn percentile(sorted: &[f64], p: f64) -> f64 {
    let rank = (sorted.len() as f64 * p).ceil() as usize;
    sorted[rank.clamp(1, sorted.len()) - 1]
}

fn summarize(values: &[f64]) -> Value {
    if values.is_empty() {
        return Value::Null;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    json!({
        "n": sorted.len(),
        "medianMs": percentile(&sorted, 0.5),
        "p95Ms": percentile(&sorted, 0.95),
        "minMs": sorted[0],
        "maxMs": sorted[sorted.len() - 1],
    })
}

#[derive(Default)]
pub(crate) struct Sample {
    pub(crate) total_ms: f64,
    pub(crate) phases: Vec<(&'static str, f64)>,
    pub(crate) bytes: usize,
    pub(crate) count: u64,
}

/// One operation: the first recorded sample is the discarded warm-up, the rest are measured.
pub(crate) struct Op {
    name: &'static str,
    note: &'static str,
    warmup: Option<Sample>,
    samples: Vec<Sample>,
}

impl Op {
    pub(crate) fn new(name: &'static str, note: &'static str) -> Op {
        Op {
            name,
            note,
            warmup: None,
            samples: Vec::new(),
        }
    }

    pub(crate) fn record(&mut self, sample: Sample) {
        if self.warmup.is_none() {
            self.warmup = Some(sample);
        } else {
            self.samples.push(sample);
        }
    }

    pub(crate) fn to_json(&self) -> Value {
        let totals: Vec<f64> = self.samples.iter().map(|s| s.total_ms).collect();
        let mut phases = Map::new();
        for sample in &self.samples {
            for (phase, _) in &sample.phases {
                if phases.contains_key(*phase) {
                    continue;
                }
                let values: Vec<f64> = self
                    .samples
                    .iter()
                    .flat_map(|s| s.phases.iter())
                    .filter(|(p, _)| p == phase)
                    .map(|(_, v)| *v)
                    .collect();
                phases.insert((*phase).to_owned(), summarize(&values));
            }
        }
        let last = self.samples.last().or(self.warmup.as_ref());
        json!({
            "op": self.name,
            "note": self.note,
            "warmupMs": self.warmup.as_ref().map(|s| s.total_ms),
            "stats": summarize(&totals),
            "samplesMs": totals,
            "phases": phases,
            "outputBytes": last.map(|s| s.bytes),
            "outputCount": last.map(|s| s.count),
        })
    }
}
