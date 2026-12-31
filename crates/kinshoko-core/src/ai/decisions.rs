use super::*;
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PublicTag {
    Backlighting,
    BackToBack,
    Landscape,
    Clouds,
}
#[derive(PartialEq)]
pub enum Source {
    OnlineGeneral,
    Sensitive,
    Questionable,
    Explicit,
    Unknown,
    Offline,
    Deleted,
}
/// Backend snapshot only. No free text, stable identifiers or pixels.
pub struct Candidate {
    pub visible: bool,
    pub complete: bool,
    pub sources: Vec<Source>,
    pub matched_public_tags: Vec<PublicTag>,
    pub ready_colors: Vec<[u8; 3]>,
    pub frame: Option<Frame>,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Task {
    Predicate,
    Choice,
    Rubric,
}
const CHOICES: [&str; 3] = ["composition", "color", "abstain"];
const LEVELS: [&str; 3] = ["no match", "partial match", "strong match"];
pub(super) struct Batch {
    task: Task,
    pub(super) items: Vec<Value>,
    slots: BTreeMap<String, usize>,
}
impl Batch {
    pub(super) fn new(task: Task, candidates: &[Candidate]) -> Result<Self, Error> {
        let mut items = vec![];
        let mut slots = BTreeMap::new();
        for (i, c) in candidates.iter().take(24).enumerate() {
            if !c.visible
                || !c.complete
                || c.sources.is_empty()
                || c.sources.iter().any(|s| *s != Source::OnlineGeneral)
            {
                continue;
            }
            let mut item = json!({});
            if let Some(frame) = c.frame {
                item["frame"] = json!(frame)
            }
            if !c.matched_public_tags.is_empty() {
                item["tags"] = json!(&c.matched_public_tags[..c.matched_public_tags.len().min(8)])
            }
            if !c.ready_colors.is_empty() {
                item["palette"] = json!(
                    c.ready_colors
                        .iter()
                        .take(3)
                        .map(|rgb| {
                            let [r, g, b] = rgb.map(|v| (v >> 4) * 17);
                            format!("#{r:02x}{g:02x}{b:02x}")
                        })
                        .collect::<Vec<_>>()
                )
            }
            if item == json!({}) {
                continue;
            }
            let id = format!("q{}", uuid::Uuid::new_v4().simple());
            item["ref"] = json!(id);
            slots.insert(id, i);
            items.push(item);
        }
        if items.len() < 2 {
            return Err(Error::Privacy);
        }
        Ok(Self { items, slots, task })
    }
    pub(super) fn encode(&self, p: &Provider, model: &str, input: String) -> Value {
        let open = p == &Provider::OpenAi;
        let mut qs = if open { json!([]) } else { json!({}) };
        for id in self.slots.keys() {
            let mut q = match (self.task, open) {
                (Task::Predicate, true) => json!({"type":"predicate"}),
                (Task::Predicate, false) => json!({"type":"noul"}),
                (Task::Choice, true) => {
                    json!({"type":"choice","choices":CHOICES.map(|v|json!({"value":v}))})
                }
                (Task::Choice, false) => {
                    json!({"type":"choice","criteria":CHOICES.map(|v|(v,v)).into_iter().collect::<BTreeMap<_,_>>()})
                }
                (Task::Rubric, true) => {
                    json!({"type":"score","levels":LEVELS.map(|v|json!({"label":v}))})
                }
                (Task::Rubric, false) => json!({"type":"score","criteria":LEVELS}),
            };
            let prompt = match self.task {
                Task::Predicate => {
                    "Does this item match the query based only on supplied evidence?"
                }
                Task::Choice => "Which aspect best matches the query? Abstain if unclear.",
                Task::Rubric => "Rate the match to the query using only supplied evidence.",
            };
            q["instructions"] = json!(format!("Item {id}: {prompt}"));
            if open {
                q["name"] = json!(id);
                qs.as_array_mut().unwrap().push(q)
            } else {
                qs[id] = q
            }
        }
        let mut body = json!({"model":model,"questions":qs});
        body[if p == &Provider::Jev {
            "state"
        } else {
            "input"
        }] = json!(input);
        body
    }
    pub(super) fn decode(
        &self,
        p: &Provider,
        model: &str,
        value: &Value,
    ) -> Result<Answers, Error> {
        if value
            .pointer("/promptFeedback/blockReason")
            .or_else(|| value.pointer("/prompt_feedback/block_reason"))
            .is_some()
        {
            return Err(Error::Refused);
        }
        let open = p == &Provider::OpenAi;
        let mut by_slot = BTreeMap::new();
        let mut insert = |id: &str, a: &Value| -> Result<(), Error> {
            let slot = *self.slots.get(id).ok_or(Error::InvalidReply)?;
            ensure(by_slot.insert(slot, self.task.decode(open, a)?).is_none())
        };
        if open {
            for a in value["answers"].as_array().ok_or(Error::InvalidReply)? {
                insert(a["name"].as_str().ok_or(Error::InvalidReply)?, a)?
            }
        } else {
            for (id, a) in value["answers"].as_object().ok_or(Error::InvalidReply)? {
                insert(id, a)?
            }
        }
        ensure(by_slot.len() == self.slots.len())?;
        Ok(Answers {
            requested_model: model.into(),
            actual_model: value["model"].as_str().map(String::from),
            by_slot,
        })
    }
}

#[derive(Debug, PartialEq)]
pub enum Reason {
    EvidenceMatch,
    AspectSelection,
    Rubric,
    Refusal,
}
#[derive(Debug, PartialEq)]
pub enum Outcome {
    Binary(f64),
    Chosen(&'static str, [f64; 3]),
    Scored(f64, [f64; 3]),
    Refused,
}
#[derive(Debug, PartialEq)]
pub struct StructuredDecision {
    pub outcome: Outcome,
    pub confidence: Option<f64>,
    pub reason: Reason,
}
/// Uncalibrated. Only compare slots within this one response.
pub struct Answers {
    pub requested_model: String,
    pub actual_model: Option<String>,
    by_slot: BTreeMap<usize, StructuredDecision>,
}
impl Answers {
    pub fn decisions(&self) -> &BTreeMap<usize, StructuredDecision> {
        &self.by_slot
    }
    /// Destination -> original slot. Omitted slots retain their local positions.
    pub fn moves(&self) -> Vec<(usize, usize)> {
        let mut scored: Vec<_> = self
            .by_slot
            .iter()
            .filter_map(|(&i, d)| match d.outcome {
                Outcome::Binary(p) | Outcome::Scored(p, _) => Some((i, p)),
                _ => None,
            })
            .collect();
        if scored.len() < 2 {
            return vec![];
        }
        let destinations: Vec<_> = scored.iter().map(|s| s.0).collect();
        // Numeric ties include both signs of zero. Preserve the local slot order.
        scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        destinations
            .into_iter()
            .zip(scored.into_iter().map(|s| s.0))
            .collect()
    }
}
fn probability(v: &Value) -> Result<f64, Error> {
    v.as_f64()
        .filter(|x| (0.0..=1.0).contains(x))
        .ok_or(Error::InvalidReply)
}
impl Task {
    fn decode(self, open: bool, a: &Value) -> Result<StructuredDecision, Error> {
        let confidence = a.get("confidence").map(probability).transpose()?;
        let kind = a["type"].as_str().ok_or(Error::InvalidReply)?;
        let (outcome, reason) = if kind == "refusal" {
            (Outcome::Refused, Reason::Refusal)
        } else if self == Self::Predicate {
            ensure(kind == if open { "predicate" } else { "noul" })?;
            (
                Outcome::Binary(probability(&a[if open { "probability" } else { "noul" }])?),
                Reason::EvidenceMatch,
            )
        } else {
            let choice = self == Self::Choice;
            ensure(kind == if choice { "choice" } else { "score" })?;
            let mut ps = [0.; 3];
            let probs = &a["probabilities"];
            for (i, val) in ps.iter_mut().enumerate() {
                let key = if choice {
                    CHOICES[i].to_string()
                } else {
                    i.to_string()
                };
                *val = if open {
                    let arr = probs.as_array().ok_or(Error::InvalidReply)?;
                    ensure(arr.len() == 3)?;
                    let expected = if choice { json!(key) } else { json!(i) };
                    let entry = arr
                        .iter()
                        .find(|x| x["value"] == expected)
                        .ok_or(Error::InvalidReply)?;
                    ensure(choice || entry["label"] == LEVELS[i])?;
                    probability(&entry["probability"])?
                } else {
                    ensure(probs.as_object().is_some_and(|m| m.len() == 3))?;
                    probability(&probs[key])?
                };
            }
            ensure((ps.iter().sum::<f64>() - 1.).abs() <= 0.001)?;
            if choice {
                let selected = CHOICES
                    .into_iter()
                    .find(|&s| a["choice"] == s)
                    .ok_or(Error::InvalidReply)?;
                (Outcome::Chosen(selected, ps), Reason::AspectSelection)
            } else {
                let mean = ps[1] + 2. * ps[2];
                let score = a["score"].as_f64().ok_or(Error::InvalidReply)?;
                ensure((0.0..=2.).contains(&score) && (mean - score).abs() <= 0.001)?;
                (Outcome::Scored(score / 2., ps), Reason::Rubric)
            }
        };
        Ok(StructuredDecision {
            outcome,
            confidence,
            reason,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_zero_probabilities_keep_local_order() {
        let mut by_slot = BTreeMap::new();
        for (slot, p) in [(0, -0.0), (2, 0.0), (3, 1.0)] {
            let answer = json!({"type":"predicate","probability":p});
            by_slot.insert(slot, Task::Predicate.decode(true, &answer).unwrap());
        }
        let answers = Answers {
            requested_model: "test".into(),
            actual_model: None,
            by_slot,
        };
        assert_eq!(answers.moves(), [(0, 3), (2, 0), (3, 2)]);
    }
}
