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
    let profiles = Profiles::new(store.clone(), account.clone(), Arc::new(|_| ()));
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
    flush(&store, &account, &profiles.queue, &|_| ());
    drop(profiles);

    let reopened = Arc::new(Store::open(dir.path()).unwrap());
    let new_account = login(dir.path(), "2");
    let epoch = new_account.request_epoch().unwrap();
    let profiles = Profiles::new(reopened, new_account.clone(), Arc::new(|_| ()));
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

/// 资料落盘后，画师目录的版本号变了才通知（应用外壳据此把新版本号推给界面）；同样的名字再写一次、
/// 或换过号没提交时不通知。
#[test]
fn a_committed_profile_change_reports_the_moved_directory_revision() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let account = login(dir.path(), "1");
    let epoch = account.request_epoch().unwrap();
    // 不起资料线程：只由这里的 `flush` 落盘，通知的次数才确定。
    let (profiles, _signal) = Profiles::unstarted(store.clone(), account.clone());
    let revision = || -> i64 {
        store
            .conn()
            .query_row(
                "SELECT revision FROM artist_directory_revision WHERE id = 1",
                [],
                |row| row.get(0),
            )
            .unwrap()
    };
    let calls = Mutex::new(Vec::new());
    let committed = |epoch: RequestEpoch| calls.lock().unwrap().push((epoch, revision()));
    let observe = |name: &str, at: i64| {
        let (id, row) =
            Row::observe(&json!({ "id": 9, "name": name }), profiles.stamp(at)).unwrap();
        profiles.observe(epoch, [(id, row)]).unwrap();
    };

    let before = revision();
    observe("First", 1_000);
    flush(&store, &account, &profiles.queue, &committed);
    assert_eq!(*calls.lock().unwrap(), [(epoch, before + 1)]);

    // 同一个名字再看到一次：目录投影没变，不通知。
    observe("First", 2_000);
    flush(&store, &account, &profiles.queue, &committed);
    assert_eq!(calls.lock().unwrap().len(), 1);

    // 退出了登录：这次的资料不提交，也不通知。
    observe("Renamed", 3_000);
    account.log_out().unwrap();
    flush(&store, &account, &profiles.queue, &committed);
    assert_eq!(calls.lock().unwrap().len(), 1);
    assert_eq!(revision(), before + 1);
}
