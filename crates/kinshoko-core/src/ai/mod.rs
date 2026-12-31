//! Hidden BYOK client. No background calls, persistence of queries, or UI commands.
mod bridge;
mod rerank;
pub mod session;
pub use bridge::*;
pub use rerank::*;
mod budget;
mod decisions;
mod intent;
mod providers;
mod transport;
mod vault;
pub use decisions::*;
pub use intent::*;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::{Duration, Instant};
pub use transport::*;
pub use vault::*;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Error {
    Storage,
    Locked,
    Conflict,
    Configuration,
    Endpoint,
    Unsupported,
    NotConfigured,
    Privacy,
    Expired,
    Cancelled,
    Timeout,
    Auth,
    Denied,
    Limited(u64),
    Offline,
    Server,
    Refused,
    InvalidReply,
    TooLarge,
}

// Failure retains Display for logs. Only allow fixed diagnostics and retry seconds.
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Storage => "AI storage unavailable",
            Self::Locked => "AI storage locked",
            Self::Conflict => "AI configuration changed",
            Self::Configuration => "Invalid AI configuration",
            Self::Endpoint => "Invalid AI endpoint",
            Self::Unsupported => "Unsupported AI operation",
            Self::NotConfigured => "AI route not configured",
            Self::Privacy => "AI privacy check failed",
            Self::Expired => "AI request expired",
            Self::Cancelled => "AI request cancelled",
            Self::Timeout => "AI request timed out",
            Self::Auth => "AI authentication failed",
            Self::Denied => "AI access denied",
            Self::Limited(seconds) => return write!(f, "AI rate limit reached ({seconds}s)"),
            Self::Offline => "AI service offline",
            Self::Server => "AI service error",
            Self::Refused => "AI request refused",
            Self::InvalidReply => "Invalid AI response",
            Self::TooLarge => "AI size limit exceeded",
        })
    }
}

impl From<Error> for crate::error_projection::ErrorKind {
    fn from(error: Error) -> Self {
        Self::System {
            detail: error.to_string(),
        }
    }
}

fn ensure(ok: bool) -> Result<(), Error> {
    ok.then_some(()).ok_or(Error::InvalidReply)
}

// serde_json::Value alone silently replaces duplicate members.
struct Unique(Value);
impl<'de> Deserialize<'de> for Unique {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Check;
        impl<'de> serde::de::Visitor<'de> for Check {
            type Value = Unique;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("unique JSON")
            }
            fn visit_unit<E>(self) -> Result<Unique, E> {
                Ok(Unique(Value::Null))
            }
            fn visit_bool<E>(self, v: bool) -> Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_str<E>(self, v: &str) -> Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_i64<E>(self, v: i64) -> Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_u64<E>(self, v: u64) -> Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_f64<E>(self, v: f64) -> Result<Unique, E> {
                Ok(Unique(v.into()))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> Result<Unique, A::Error> {
                let mut a = Vec::new();
                while let Some(Unique(v)) = seq.next_element()? {
                    a.push(v)
                }
                Ok(Unique(Value::Array(a)))
            }
            fn visit_map<M: serde::de::MapAccess<'de>>(self, mut m: M) -> Result<Unique, M::Error> {
                let mut o = serde_json::Map::new();
                while let Some((k, Unique(v))) = m.next_entry()? {
                    if o.insert(k, v).is_some() {
                        return Err(serde::de::Error::custom("duplicate"));
                    }
                }
                Ok(Unique(Value::Object(o)))
            }
        }
        d.deserialize_any(Check)
    }
}
fn unique(raw: &[u8]) -> Result<Value, Error> {
    if raw.len() > 128 * 1024 {
        return Err(Error::TooLarge);
    }
    serde_json::from_slice::<Unique>(raw)
        .map(|u| u.0)
        .map_err(|_| Error::InvalidReply)
}
fn clean(s: &str) -> bool {
    let lower = s.to_lowercase();
    !s.chars().any(char::is_control)
        && ![
            "/",
            "\\",
            "file:",
            "sk-",
            "aiza",
            "bearer",
            "api_key",
            "api-key",
            "apikey",
            "password",
            "token=",
            "authorization:",
        ]
        .iter()
        .any(|x| lower.contains(x))
}
pub struct Request {
    query: String,
    batch: Option<Batch>,
    probe_profile: Option<String>,
}
impl Request {
    /// Pass all registered private names and other local exclusions from the backend.
    pub fn understand(s: &str, private: &[&str]) -> Result<Self, Error> {
        if s.trim().is_empty()
            || s.len() > 2048
            || s.chars().count() > 512
            || !clean(s)
            || private
                .iter()
                .any(|p| !p.is_empty() && s.to_lowercase().contains(&p.to_lowercase()))
        {
            return Err(Error::Privacy);
        }
        Ok(Self {
            query: s.into(),
            batch: None,
            probe_profile: None,
        })
    }
    pub fn decide(
        s: &str,
        private: &[&str],
        task: Task,
        items: &[Candidate],
    ) -> Result<Self, Error> {
        let mut r = Self::understand(s, private)?;
        r.batch = Some(Batch::new(task, items)?);
        Ok(r)
    }
    /// Explicit, potentially billable synthetic test. Never changes saved routes.
    pub fn probe(profile_id: String, channel: Channel) -> Result<Self, Error> {
        let mut request = match channel {
            Channel::Understand => Self::understand("portrait with clouds", &[])?,
            Channel::Decide => {
                let item = |frame| Candidate {
                    visible: true,
                    complete: true,
                    sources: vec![Source::OnlineGeneral],
                    matched_public_tags: vec![],
                    ready_colors: vec![],
                    frame: Some(frame),
                };
                Self::decide(
                    "portrait",
                    &[],
                    Task::Predicate,
                    &[item(Frame::Portrait), item(Frame::Landscape)],
                )?
            }
        };
        request.probe_profile = Some(profile_id);
        Ok(request)
    }
    pub fn preview(&self) -> Value {
        match &self.batch {
            None => json!(self.query),
            Some(b) => json!({"query":self.query,"items":b.items}),
        }
    }
}
pub enum Reply {
    Draft(IntentV1),
    Decisions(Answers),
}
impl Vault {
    /// Consume the exact preview. The caller supplies a one-shot session permit.
    pub fn submit(
        &self,
        revision: u64,
        request: Request,
        transport: &impl Transport,
        gate: &dyn Permit,
    ) -> Result<Reply, Error> {
        let decision = request.batch.is_some();
        let deadline = Instant::now() + Duration::from_secs(if decision { 5 } else { 15 });
        gate.check()?;
        let call = Call::new(gate, deadline, &self.root)?;
        let (id, provider, model, key) = self.route(
            revision,
            request.probe_profile.as_deref(),
            if decision {
                Channel::Decide
            } else {
                Channel::Understand
            },
        )?;
        let wire = providers::encode(&provider, &model, &request, &key)?;
        if wire.body.len() > if decision { 65536 } else { 32768 } {
            return Err(Error::TooLarge);
        }
        call.check()?;
        let lease = budget::Lease::acquire(id)?;
        // Record rate limits even when cancellation wins the race with a transport error.
        let response = lease.finish(transport.post(&wire, &call));
        call.check()?;
        let response = response?;

        let value = unique(&response.body)?;
        ensure(!value.to_string().contains(key.header()?))?;
        let result = providers::decode(&provider, &model, &request, &value)?;
        call.check()?;
        Ok(result)
    }
}

#[cfg(test)]
#[path = "../../tests/ai_exports.rs"]
mod exports;
#[cfg(test)]
#[path = "../../tests/ai_contract.rs"]
mod tests;
