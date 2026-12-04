use std::collections::HashMap;
use std::sync::{Arc, Mutex, atomic::AtomicBool};

use kinshoko_core::error_projection::{ErrorKind, Failure};
use kinshoko_core::subscription::SourceError;
use kinshoko_core::subscription::pace::Priority;
use kinshoko_core::subscription::pixiv::{
    ArtistDetail, ArtistSummary, PixivSource, ProfileError, ProfileRead, RequestEpoch,
    normalize_user_id,
};
use tauri::async_runtime::{Receiver, Sender, channel};
use tauri::{AppHandle, Manager};

use crate::blocking::command;
use crate::command_error::CommandError;
use crate::sync::lock;

use super::roster::{request_epoch, source_failed};
use super::{SubscriptionState, publish, require};

const MAX_FLIGHTS: usize = 2;
const MAX_WAITERS: usize = 64;

// Both commands are tied to one source, Pixiv. The epoch contains the account and switch epochs.
type Key = (String, RequestEpoch);
type Reply = Result<ArtistDetail, CommandError>;

#[derive(Default)]
pub(super) struct Flights(Mutex<HashMap<Key, Vec<Sender<Reply>>>>);

enum Admission {
    Start(Receiver<Reply>),
    Join(Receiver<Reply>),
    Busy,
}

impl Flights {
    fn acquire(&self, key: &Key) -> Admission {
        let mut flights = lock(&self.0);
        if let Some(waiters) = flights.get_mut(key) {
            waiters.retain(|sender| !sender.is_closed());
            if waiters.len() == MAX_WAITERS {
                return Admission::Busy;
            }
            let (send, recv) = channel(1);
            waiters.push(send);
            return Admission::Join(recv);
        }
        if flights.len() >= MAX_FLIGHTS {
            return Admission::Busy;
        }
        let (send, recv) = channel(1);
        flights.insert(key.clone(), vec![send]);
        Admission::Start(recv)
    }

    fn finish(&self, key: &Key, reply: Reply) {
        let waiters = lock(&self.0).remove(key).unwrap_or_default();
        for sender in waiters {
            let _ = sender.try_send(reply.clone());
        }
    }
}

fn profile_failed(error: ProfileError) -> CommandError {
    let text = error.to_string();
    CommandError::new(error.into(), text)
}

fn project_detail(result: Result<ProfileRead, ProfileError>) -> Reply {
    let ProfileRead {
        followed,
        artist,
        bio,
        fallback,
    } = result.map_err(profile_failed)?;
    Ok(match fallback {
        None => ArtistDetail::Fresh {
            artist,
            bio,
            followed,
        },
        Some(reason) => ArtistDetail::Cached {
            followed,
            artist,
            bio,
            reason: Failure::project(ProfileError::Source(reason)),
        },
    })
}

#[tauri::command]
pub async fn subscription_artist_summaries(
    app: AppHandle,
    user_ids: Vec<String>,
) -> Result<Vec<ArtistSummary>, CommandError> {
    let epoch = request_epoch(&app)?;
    let requests = require(&app)?.requests.clone();
    command(move || requests.summaries(epoch, &user_ids).map_err(source_failed)).await
}

#[tauri::command]
pub async fn subscription_artist_profile(
    app: AppHandle,
    user_id: String,
) -> Result<ArtistDetail, CommandError> {
    let epoch = request_epoch(&app)?;
    let id = normalize_user_id(&user_id).ok_or_else(|| source_failed(SourceError::Unsupported))?;
    let state = require(&app)?;
    let key = (id, epoch);
    let mut receiver = match state.profile_flights.acquire(&key) {
        Admission::Join(receiver) => receiver,
        Admission::Start(receiver) => {
            tauri::async_runtime::spawn(load(app.clone(), key));
            receiver
        }
        Admission::Busy => {
            let requests = state.requests.clone();
            return command(move || project_detail(requests.profile_busy(epoch, &key.0))).await;
        }
    };
    let reply = receiver
        .recv()
        .await
        .ok_or_else(|| source_failed(SourceError::Cancelled))?;
    if reply.is_ok() {
        state.requests.validate(epoch).map_err(source_failed)?;
    }
    reply
}

async fn load(app: AppHandle, key: Key) {
    let state = app.state::<SubscriptionState>();
    let mut source = PixivSource::new(
        state.requests.clone(),
        key.1,
        Arc::new(AtomicBool::new(false)),
        Priority::Background,
    );
    let id = key.0.clone();
    let reply = command(move || project_detail(source.profile(&id))).await;
    let reason = match &reply {
        Ok(ArtistDetail::Cached { reason, .. }) => Some(&reason.kind),
        Err(error) => Some(error.kind()),
        Ok(ArtistDetail::Fresh { .. }) => None,
    };
    if matches!(
        reason,
        Some(ErrorKind::SubscriptionSource {
            reason: SourceError::LoginExpired | SourceError::RateLimited,
        })
    ) {
        state.poke(false);
        publish(&app);
    }
    state.profile_flights.finish(&key, reply);
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use kinshoko_core::subscription::pixiv::PixivAccount;

    #[test]
    fn overlapping_profiles_share_one_reply_and_release_failed_flights() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("pixiv-account.json"),
            json!({
                "refreshToken": "unused", "account": {
                    "userId": "1", "name": "Tester", "explicitAllowed": false, "avatar": ""
                }
            })
            .to_string(),
        )
        .unwrap();
        let account = PixivAccount::open(dir.path(), true);
        let epoch = account.request_epoch().unwrap();
        let key = ("10".into(), epoch);
        let flights = Flights::default();
        let Admission::Start(mut first) = flights.acquire(&key) else {
            panic!("leader")
        };
        let Admission::Join(mut second) = flights.acquire(&key) else {
            panic!("join existing leader")
        };
        assert!(matches!(
            flights.acquire(&("11".into(), epoch)),
            Admission::Start(_)
        ));
        assert!(matches!(
            flights.acquire(&("12".into(), epoch)),
            Admission::Busy
        ));
        flights.finish(&key, Err(source_failed(SourceError::Network)));
        for received in [first.try_recv(), second.try_recv()] {
            let error = received.unwrap().unwrap_err();
            assert_eq!(
                error.kind(),
                &ErrorKind::SubscriptionSource {
                    reason: SourceError::Network
                }
            );
        }
        assert!(matches!(flights.acquire(&key), Admission::Start(_)));
    }

    #[test]
    fn cached_detail_exposes_the_same_error_shape_as_a_rejection() {
        let reply = project_detail(Ok(ProfileRead {
            followed: None,
            artist: ArtistSummary {
                user_id: "1".into(),
                name: Some("Artist".into()),
                avatar: None,
            },
            bio: None,
            fallback: Some(SourceError::RateLimited),
        }))
        .unwrap();
        let actual = serde_json::to_value(reply).unwrap();
        let rejected = serde_json::to_value(source_failed(SourceError::RateLimited)).unwrap();
        assert_eq!(
            actual,
            json!({
                "kind": "cached", "artist": { "userId": "1", "name": "Artist", "avatar": null },
                "bio": null, "reason": rejected,
            })
        );
    }
}
