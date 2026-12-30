use super::*;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
};

#[derive(Default)]
struct Usage {
    active: bool,
    starts: Vec<Instant>,
    cooldown: Option<(Instant, u64)>,
}
static USAGE: LazyLock<Mutex<HashMap<String, Usage>>> = LazyLock::new(Mutex::default);
pub(super) struct Lease(String);
impl Lease {
    pub(super) fn acquire(id: String) -> Result<Self, Error> {
        let now = Instant::now();
        let mut all = USAGE.lock().map_err(|_| Error::Locked)?;
        all.retain(|_, u| {
            u.starts
                .retain(|s| now.duration_since(*s) < Duration::from_secs(60));
            u.cooldown = u
                .cooldown
                .filter(|(start, seconds)| now.duration_since(*start).as_secs() < *seconds);
            u.active || !u.starts.is_empty() || u.cooldown.is_some()
        });
        if all.values().filter(|u| u.active).count() >= 2 {
            return Err(Error::Limited(1));
        }
        let u = all.entry(id.clone()).or_default();
        if let Some((start, seconds)) = u.cooldown {
            return Err(Error::Limited(
                seconds - now.duration_since(start).as_secs(),
            ));
        }
        if u.active {
            return Err(Error::Limited(1));
        }
        if u.starts.len() >= 12 {
            return Err(Error::Limited(
                60 - now.duration_since(u.starts[0]).as_secs(),
            ));
        }
        u.active = true;
        u.starts.push(now);
        Ok(Self(id))
    }
    pub(super) fn finish(&self, response: Result<Response, Error>) -> Result<Response, Error> {
        let result = response.and_then(|r| {
            r.check()?;
            Ok(r)
        });
        if let Err(Error::Limited(seconds)) = result {
            let mut all = USAGE.lock().map_err(|_| Error::Locked)?;
            all.entry(self.0.clone()).or_default().cooldown = Some((Instant::now(), seconds));
        }
        result
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut all) = USAGE.lock()
            && let Some(u) = all.get_mut(&self.0)
        {
            u.active = false
        }
    }
}
