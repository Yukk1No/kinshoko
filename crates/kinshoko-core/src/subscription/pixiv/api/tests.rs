use super::*;

#[test]
fn sources_made_one_after_another_share_their_connection() {
    use crate::subscription::Store;
    use crate::subscription::pace::{Pacer, Pacers, Slots};
    use crate::subscription::pixiv::{Account, PixivAccount, Session};
    use std::sync::atomic::Ordering;
    use std::time::SystemTime;

    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let account = Arc::new(PixivAccount::open(dir.path(), true));
    account
        .logged_in(Session {
            access_token: "a".into(),
            refresh_token: "r".into(),
            expires_at: SystemTime::now() + Duration::from_secs(600),
            account: Account {
                user_id: "1".into(),
                name: "Signed in".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        })
        .unwrap();
    let epoch = account.request_epoch().unwrap();
    let requests = Arc::new(PixivRequests::new(
        account,
        Arc::new(Pacers {
            api: Pacer::new(Duration::ZERO),
            download: Pacer::new(Duration::ZERO),
            thumbnails: Slots::new(1),
        }),
        store,
        || 0,
        Arc::new(|_| ()),
    ));
    let (address, connections) = super::super::test_server::keep_alive(b"\xFF\xD8\xFF", 1);
    // 界面每点一下都新建一个来源（`ask_pixiv`）；它们要接着用上一次留下的连接，不再重新握手。
    for i in 0..3 {
        let mut source = PixivSource::new(
            requests.clone(),
            epoch,
            Arc::new(AtomicBool::new(false)),
            Priority::Foreground,
        );
        source.download(&format!("{address}{i}.jpg")).unwrap();
    }
    assert_eq!(connections.load(Ordering::SeqCst), 1);
}

#[test]
fn rate_limits_and_expired_tokens_are_recognised() {
    let classify = |status, message: &str| super::classify(status, message).map(SourceError::from);
    assert_eq!(classify(429, ""), Some(SourceError::RateLimited));
    assert_eq!(classify(403, "Rate Limit"), Some(SourceError::RateLimited));
    assert_eq!(
        classify(400, "Error occurred at the OAuth process."),
        Some(SourceError::LoginExpired)
    );
    assert_eq!(classify(404, ""), None);
    assert_eq!(classify(403, "Forbidden"), None);
}

#[test]
fn browsing_populates_local_summaries_and_only_valid_detail_advances_the_ttl() {
    use crate::subscription::Store;
    use crate::subscription::pace::{Pacer, Pacers, Slots};
    use crate::subscription::pixiv::{Account, PixivAccount, Session};
    use serde_json::json;
    use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
    use std::time::SystemTime;

    const WEEK: i64 = 7 * 24 * 60 * 60 * 1_000;
    static NOW: AtomicI64 = AtomicI64::new(1_000);
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(dir.path()).unwrap());
    let account = Arc::new(PixivAccount::open(dir.path(), true));
    account
        .logged_in(Session {
            access_token: "a".into(),
            refresh_token: "r".into(),
            expires_at: SystemTime::now() + Duration::from_secs(600),
            account: Account {
                user_id: "1".into(),
                name: "Signed in".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        })
        .unwrap();
    let epoch = account.request_epoch().unwrap();
    let requests = Arc::new(PixivRequests::new(
        account,
        Arc::new(Pacers {
            api: Pacer::new(Duration::ZERO),
            download: Pacer::new(Duration::ZERO),
            thumbnails: Slots::new(1),
        }),
        store,
        || NOW.load(Ordering::Relaxed),
        Arc::new(|_| ()),
    ));
    let mut source = PixivSource::new(
        requests.clone(),
        epoch,
        Arc::new(AtomicBool::new(false)),
        Priority::Foreground,
    );
    let detail_calls = Arc::new(AtomicUsize::new(0));
    let calls = detail_calls.clone();
    source.test_api = Some(Box::new(move |url| {
        if url.contains("/v1/user/detail?") {
            return Ok(match calls.fetch_add(1, Ordering::Relaxed) {
                0 => json!({ "user": { "id": 9, "comment": " " } }),
                1 => json!({ "user": { "id": 9 } }),
                _ => json!({ "user": { "id": 9, "comment": "New bio", "is_followed": true } }),
            });
        }
        assert!(url.contains("/v2/illust/follow?"));
        Ok(json!({ "illusts": [
            { "user": { "id": 9, "name": "Real name",
              "profile_image_urls": { "medium": "https://i.pximg.net/user-profile/a.jpg" } } },
            { "user": { "id": 9 } },
        ] }))
    }));

    source.browse(&Feed::Following, None).unwrap();
    let summary = requests.summaries(epoch, &["9".into()]).unwrap().remove(0);
    assert_eq!(summary.name.as_deref(), Some("Real name"));
    assert_eq!(detail_calls.load(Ordering::Relaxed), 0);
    assert!(source.profile("9").unwrap().bio.is_none());
    NOW.store(1_000 + WEEK - 1, Ordering::Relaxed);
    source.browse(&Feed::Following, None).unwrap();
    assert!(source.profile("9").unwrap().fallback.is_none());
    assert_eq!(detail_calls.load(Ordering::Relaxed), 1);
    NOW.store(1_000 + WEEK, Ordering::Relaxed);
    assert_eq!(
        source.profile("9").unwrap().fallback,
        Some(SourceError::Unreadable)
    );
    let fresh = source.profile("9").unwrap();
    assert_eq!(fresh.bio.as_deref(), Some("New bio"));
    assert_eq!(fresh.followed, Some(true));
    assert_eq!(detail_calls.load(Ordering::Relaxed), 3);
}

#[test]
fn incomplete_payload_never_becomes_json() {
    let partial = ureq::Response::new(206, "Partial Content", "{}").unwrap();
    assert!(json(partial).is_none());
}

#[test]
fn incomplete_payload_at_json_limit_is_not_eof() {
    let body = format!("{}{{}}x", " ".repeat(16 * 1024 * 1024 - 2));
    assert!(json(ureq::Response::new(200, "OK", &body).unwrap()).is_none());
}
