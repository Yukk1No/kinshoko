//! 经真正的 pixiv 来源读关注名单：与检查线程共用节拍与退避，读到的名字与头像也写进画师资料。

use std::sync::atomic::AtomicBool;

use super::*;
use crate::subscription::SourceId;
use crate::subscription::pace::{Pacer, Pacers, Slots};
use crate::subscription::pixiv::{PixivRequests, PixivSource};

#[test]
fn reading_through_pixiv_shares_backoff_and_records_profiles() {
    let h = harness();
    // 资料线程落盘后的通知：应用外壳在这里推目录的新版本号。
    let (committed, profiles_committed) = channel();
    let requests = Arc::new(PixivRequests::new(
        h.account.clone(),
        Arc::new(Pacers {
            api: Pacer::new(Duration::ZERO),
            download: Pacer::new(Duration::ZERO),
            thumbnails: Slots::new(1),
        }),
        h.store.clone(),
        || T0,
        Arc::new(move |epoch| {
            let _ = committed.send(epoch);
        }),
    ));
    let (_, run) = h
        .directory
        .start(h.epoch(), DirectoryIntent::EnsureFresh, T0)
        .unwrap();
    let run = run.unwrap();
    let asked = Arc::new(Mutex::new(Vec::new()));
    let log = asked.clone();
    let mut source = PixivSource::new(
        requests.clone(),
        run.epoch(),
        run.cancel_flag(),
        Priority::Background,
    )
    .with_test_api(Box::new(move |url| {
        log.lock().unwrap().push(url.to_owned());
        if url.ends_with("restrict=public") {
            let mut first = page(&[10], None);
            first["user_previews"][0]["user"]["name"] = json!("Real name");
            Ok(first)
        } else {
            Err(SourceError::RateLimited)
        }
    }));
    h.directory.synchronize(run, &mut source, || T0, || ());

    assert_eq!(
        *asked.lock().unwrap(),
        [
            format!("https://app-api.pixiv.net{}", first("public")),
            format!("https://app-api.pixiv.net{}", first("private")),
        ]
    );
    // 限流记成整个来源的退避，检查线程与浏览同样停下。
    assert!(h.store.backoff(SourceId::Pixiv).unwrap().is_some());
    let snapshot = h.read();
    assert!(!snapshot.sync.complete);
    assert!(snapshot.rows.is_empty());
    assert_eq!(
        snapshot.sync.error.map(|f| f.kind),
        Some(crate::error_projection::ErrorKind::SubscriptionSource {
            reason: SourceError::RateLimited
        })
    );
    let profile = requests.summaries(h.epoch(), &["10".into()]).unwrap();
    assert_eq!(profile[0].name.as_deref(), Some("Real name"));
    // 资料线程把名字写进库、目录版本号变了之后通知这次登录；那时读到的目录已经是新名字。
    let notified = profiles_committed
        .recv_timeout(Duration::from_secs(10))
        .unwrap();
    assert_eq!(notified, h.epoch());
    let change = h.directory.change(notified).unwrap();
    assert_eq!(change.revision, h.read().revision);
    assert_eq!(
        h.count("SELECT COUNT(*) FROM artist_profile WHERE user_id = '10' AND name = 'Real name'"),
        1
    );
    // 退避期间再打开：不发请求，直接以限流结束。
    let (_, again) = h
        .directory
        .start(h.epoch(), DirectoryIntent::EnsureFresh, T0)
        .unwrap();
    let mut source = PixivSource::new(
        requests,
        h.epoch(),
        Arc::new(AtomicBool::new(false)),
        Priority::Background,
    )
    .with_test_api(Box::new(|_| panic!("backoff must hold the request")));
    h.directory
        .synchronize(again.unwrap(), &mut source, || T0, || ());
}
