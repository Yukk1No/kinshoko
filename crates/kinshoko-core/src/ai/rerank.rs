use super::*;
use crate::error_projection::Failure;

/// Frozen local relevance order. Only a single approved window can move.
pub struct Rerank {
    revision: u64,
    request: Request,
    len: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum RankStatus {
    Ranked,
    Partial,
    Insufficient,
    Local(Failure),
}

pub struct Ranking {
    /// Destination -> original slot, including every unsent and refused row.
    pub order: Vec<usize>,
    pub status: RankStatus,
    /// Local reasons and confidence keyed by original slot. Confidence in a
    /// negative answer is not evidence of a match and cannot break ties.
    pub answers: Option<Box<Answers>>,
}

impl Ranking {
    fn local(len: usize, error: Error) -> Self {
        Self {
            order: (0..len).collect(),
            status: RankStatus::Local(Failure::project(error)),
            answers: None,
        }
    }
}

impl Rerank {
    /// Candidates must already be in stable local relevance order.
    /// No network access until the exact preview has been approved.
    pub fn prepare(
        revision: u64,
        query: &str,
        private: &[&str],
        task: Task,
        candidates: &[Candidate],
    ) -> Result<Self, Ranking> {
        let len = candidates.len();
        if task == Task::Choice {
            return Err(Ranking::local(len, Error::Unsupported));
        }
        let request = Request::decide(query, private, task, candidates)
            .map_err(|e| Ranking::local(len, e))?;
        Ok(Self {
            revision,
            request,
            len,
        })
    }

    pub fn preview(&self) -> Value {
        self.request.preview()
    }

    pub fn submit(self, vault: &Vault, transport: &impl Transport, permit: &dyn Permit) -> Ranking {
        let answers = match vault.submit(self.revision, self.request, transport, permit) {
            Ok(Reply::Decisions(a)) => a,
            Ok(Reply::Draft(_)) => return Ranking::local(self.len, Error::InvalidReply),
            Err(e) => return Ranking::local(self.len, e),
        };
        let moves = answers.moves();
        let status = if moves.is_empty() {
            RankStatus::Insufficient
        } else if moves.len() < answers.decisions().len() {
            RankStatus::Partial
        } else {
            RankStatus::Ranked
        };
        let mut order: Vec<_> = (0..self.len).collect();
        for (to, from) in moves {
            order[to] = from
        }
        if let Err(e) = permit.check() {
            return Ranking::local(self.len, e);
        }
        Ranking {
            order,
            status,
            answers: Some(Box::new(answers)),
        }
    }
}
