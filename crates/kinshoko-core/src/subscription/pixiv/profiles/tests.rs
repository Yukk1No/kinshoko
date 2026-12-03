use std::time::{Duration, SystemTime};

use serde_json::json;

use super::*;
use crate::subscription::pixiv::{Account, Session};

fn login(dir: &std::path::Path, id: &str) -> Arc<PixivAccount> {
    let account = Arc::new(PixivAccount::open(dir, true));
    account
        .logged_in(Session {
            access_token: "token".into(),
            refresh_token: "refresh".into(),
            expires_at: SystemTime::now() + Duration::from_secs(600),
            account: Account {
                user_id: id.into(),
                name: "Name".into(),
                avatar: String::new(),
                explicit_allowed: false,
            },
        })
        .unwrap();
    account
}

#[test]
fn explicit_empty_bio_keeps_its_own_clock_and_public_fields_survive_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let account = login(dir.path(), "1");
    let epoch = account.request_epoch().unwrap();
    let profiles = Profiles::new(store.clone(), account.clone());
    let start = 7_000;
    let (id, mut row) = Row::observe(
        &json!({
            "id": "0009",
            "name": "  Original  ",
            "profile_image_urls": {"medium": "https://i.pximg.net/user-profile/img/a.jpg"}
        }),
        profiles.stamp(start),
    )
    .unwrap();
    row.set_detail(" \n ", profiles.stamp(start), start);
    profiles.observe(epoch, [(id.clone(), row)]).unwrap();
    let (_, late) = Row::observe(
        &json!({ "id": 9, "name": "Old reply" }),
        profiles.stamp(start) - 5,
    )
    .unwrap();
    let (_, new) = Row::observe(&json!({
        "id": 9, "name": "New name", "profile_image_urls": {"medium": "https://i.pximg.net/../bad.jpg"}
    }), profiles.stamp(start + TTL - 10)).unwrap();
    profiles
        .observe(epoch, [(id.clone(), new), (id.clone(), late)])
        .unwrap();
    let read = || {
        profiles
            .read(epoch, std::slice::from_ref(&id))
            .unwrap()
            .remove(0)
    };
    assert!(!read().fresh_at(start - 1));
    assert!(read().fresh_at(start + TTL - 1));
    assert!(!read().fresh_at(start + TTL));
    assert_eq!(read().into_read(None).unwrap().bio, None);
    let cached = read().into_read(Some(SourceError::RateLimited)).unwrap();
    assert_eq!(cached.artist.name.as_deref(), Some("New name"));
    assert_eq!(
        cached.artist.avatar.as_deref(),
        Some("https://i.pximg.net/user-profile/img/a.jpg")
    );
    assert_eq!(cached.fallback, Some(SourceError::RateLimited));
    flush(&store, &account, &profiles.queue);
    drop(profiles);

    let reopened = Arc::new(Store::open(dir.path()).unwrap());
    let new_account = login(dir.path(), "2");
    let epoch = new_account.request_epoch().unwrap();
    let profiles = Profiles::new(reopened, new_account.clone());
    let items = profiles
        .summaries(epoch, &["9".into(), "10".into()])
        .unwrap();
    assert_eq!(items[0].name.as_deref(), Some("New name"));
    assert_eq!(
        items[1],
        ArtistSummary {
            user_id: "10".into(),
            name: None,
            avatar: None
        }
    );
    let read = || profiles.read(epoch, &["9".into()]).unwrap().remove(0);
    let (_, mut refreshed) = Row::observe(&json!({ "id": 9 }), profiles.stamp(start - 1)).unwrap();
    refreshed.set_detail(
        "Text after clock rollback",
        profiles.stamp(start - 1),
        start - 1,
    );
    profiles.observe(epoch, [("9".into(), refreshed)]).unwrap();
    assert_eq!(
        read().into_read(None).unwrap().bio.as_deref(),
        Some("Text after clock rollback")
    );
    new_account.set_enabled(false);
    assert!(matches!(
        profiles.summaries(epoch, &["9".into()]),
        Err(SourceError::Cancelled)
    ));
}
