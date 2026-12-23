use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

#[cfg(test)]
use super::ArtistSummary;
use super::profiles::{Profiles, ProfilesCommitted};
use super::{PixivAccount, ProfileError, ProfileRead, RequestEpoch};
use crate::subscription::pace::{Pacers, Priority};
use crate::subscription::{SourceError, SourceId, Store};

type Backoff = Option<(i64, u32)>;

/// Shared admission for Pixiv API, OAuth refresh and CDN cache misses.
pub struct PixivRequests {
    pub(super) account: Arc<PixivAccount>,
    pub(super) pacers: Arc<Pacers>,
    store: Arc<Store>,
    gate: Mutex<()>,
    pub(super) profiles: Profiles,
    pub(super) now: fn() -> i64,
    /// 客户端接口共用的连接：界面每点一下都新建一个来源，共用它才能接着用上次的连接，省下一次握手
    /// （实测每个请求约 360 ms → 160 ms）。
    pub(super) agent: ureq::Agent,
}

impl PixivRequests {
    /// `profiles_committed`：读到的画师资料写进库、画师目录的版本号跟着变了之后调（见 [`ProfilesCommitted`]）。
    pub fn new(
        account: Arc<PixivAccount>,
        pacers: Arc<Pacers>,
        store: Arc<Store>,
        now: fn() -> i64,
        profiles_committed: ProfilesCommitted,
    ) -> Self {
        let profiles = Profiles::new(store.clone(), account.clone(), profiles_committed);
        Self {
            account,
            pacers,
            store,
            gate: Mutex::default(),
            profiles,
            now,
            agent: super::api::agent(),
        }
    }

    pub fn validate(&self, epoch: RequestEpoch) -> Result<(), SourceError> {
        self.account.while_active(epoch, || ())
    }

    #[cfg(test)]
    pub fn summaries(
        &self,
        epoch: RequestEpoch,
        ids: &[String],
    ) -> Result<Vec<ArtistSummary>, SourceError> {
        self.profiles.summaries(epoch, ids)
    }

    pub fn profile_busy(&self, epoch: RequestEpoch, id: &str) -> Result<ProfileRead, ProfileError> {
        let mut entries = self.profiles.read(epoch, &[id.to_owned()])?;
        let profile = entries.remove(0);
        let reason = (!profile.fresh_at((self.now)())).then_some(SourceError::Busy);
        profile.into_read(reason)
    }

    fn admit(&self, epoch: RequestEpoch, cancel: &AtomicBool) -> Result<Backoff, SourceError> {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        let observed = self.store.backoff(SourceId::Pixiv)?;
        self.account.while_active(epoch, || {
            if cancel.load(Ordering::SeqCst) {
                return Err(SourceError::Cancelled);
            }
            if observed.is_some_and(|(until, _)| until > (self.now)()) {
                return Err(SourceError::RateLimited);
            }
            Ok(observed)
        })?
    }

    pub(super) fn api<T>(
        &self,
        epoch: RequestEpoch,
        priority: Priority,
        cancel: &AtomicBool,
        send: impl FnOnce() -> Result<T, SourceError>,
    ) -> Result<T, SourceError> {
        self.admit(epoch, cancel)?;
        if !self.pacers.api(priority, cancel) {
            self.validate(epoch)?;
            return Err(
                if priority == Priority::Profile && !cancel.load(Ordering::SeqCst) {
                    SourceError::Busy
                } else {
                    SourceError::Cancelled
                },
            );
        }
        self.send(epoch, cancel, send)
    }

    // The caller has already acquired the CDN's pace or thumbnail slot.
    pub(super) fn send<T>(
        &self,
        epoch: RequestEpoch,
        cancel: &AtomicBool,
        send: impl FnOnce() -> Result<T, SourceError>,
    ) -> Result<T, SourceError> {
        let observed = self.admit(epoch, cancel)?;
        let result = send();
        if matches!(result, Err(SourceError::RateLimited)) {
            let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
            self.store.rate_limited(SourceId::Pixiv, (self.now)())?;
        }
        if result.is_ok() {
            self.validate(epoch)?;
            if let Some(observed) = observed {
                self.store
                    .clear_observed_backoff(SourceId::Pixiv, observed)?;
            }
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::time::{Duration, SystemTime};

    use super::*;
    use crate::subscription::pace::{Pacer, Slots};
    use crate::subscription::pixiv::{Account, Session};

    #[test]
    fn late_success_cannot_clear_a_new_429_and_paced_requests_recheck_before_sending() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open(dir.path()).unwrap());
        let account = Arc::new(PixivAccount::open(dir.path(), true));
        account
            .logged_in(Session {
                access_token: "token".into(),
                refresh_token: "refresh".into(),
                expires_at: SystemTime::now() + Duration::from_secs(600),
                account: Account {
                    user_id: "1".into(),
                    name: "Name".into(),
                    avatar: String::new(),
                    explicit_allowed: false,
                },
            })
            .unwrap();
        let epoch = account.request_epoch().unwrap();
        let pacers = Arc::new(Pacers {
            // 间隔不会自己过去，由下面的 `pass_gap` 放行。
            api: Pacer::new(Duration::from_secs(3600)),
            download: Pacer::new(Duration::ZERO),
            thumbnails: Slots::new(1),
        });
        let requests = PixivRequests::new(
            account,
            pacers.clone(),
            store.clone(),
            || 100,
            Arc::new(|_| ()),
        );
        store.set_backoff(SourceId::Pixiv, 99, 3).unwrap();
        let (entered, wait) = channel();
        let (resume, released) = channel();
        let (limiting, wait_for_limit) = channel();
        let (respond, response) = channel();
        let requests = &requests;
        std::thread::scope(|scope| {
            let first = scope.spawn(move || {
                requests.api(epoch, Priority::Background, &AtomicBool::new(false), || {
                    entered.send(()).unwrap();
                    released.recv().unwrap();
                    Ok(1)
                })
            });
            wait.recv().unwrap();
            let fourth = scope.spawn(move || {
                requests.send(epoch, &AtomicBool::new(false), || {
                    limiting.send(()).unwrap();
                    response.recv().unwrap();
                    Err::<(), _>(SourceError::RateLimited)
                })
            });
            wait_for_limit.recv().unwrap();
            let second = scope.spawn(move || {
                requests.api(epoch, Priority::Foreground, &AtomicBool::new(false), || {
                    panic!("the paced request must recheck backoff before sending")
                })
            });
            // The second request passed its first check and now waits for its turn.
            while pacers.api.foreground_waiting() == 0 && !second.is_finished() {
                std::thread::yield_now();
            }
            assert_eq!(
                requests.send(epoch, &AtomicBool::new(false), || Err::<(), _>(
                    SourceError::RateLimited
                )),
                Err(SourceError::RateLimited)
            );
            respond.send(()).unwrap();
            assert_eq!(fourth.join().unwrap(), Err(SourceError::RateLimited));
            pacers.api.pass_gap();
            resume.send(()).unwrap();
            assert_eq!(first.join().unwrap(), Ok(1));
            assert_eq!(
                second.join().unwrap(),
                Err::<(), _>(SourceError::RateLimited)
            );
        });
        assert_eq!(
            store.backoff(SourceId::Pixiv).unwrap(),
            Some((100 + crate::subscription::schedule::backoff_ms(3), 4))
        );
    }
}
