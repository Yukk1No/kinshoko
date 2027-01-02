use std::sync::mpsc;
use std::time::Duration;

use kinshoko_core::application_settings_backup::ApplicationSettingsBackup;
use kinshoko_core::subscription::image_cache::{IMAGE_CACHE_BYTES, ImageCache};
use kinshoko_core::subscription::pixiv::{Artist, PixivPage, PixivWork};
use kinshoko_core::subscription::{Backlog, CollectSelection, NewSubscription, Target, WorkKind};
use kinshoko_core::tag_catalog::TagCatalog;
use serde_json::{Value, json};
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};
use tauri::{Listener, Manager};

use super::*;
use crate::app_notice::AppNotices;
use crate::library::{create_library_for_test, manage_library_state_for_test};
use crate::window_events::on_notice;

const IMAGE_URL: &str = "https://i.pximg.net/img-original/img/7_p0.png";

struct Fixture {
    app: tauri::App<MockRuntime>,
    store: Arc<Store>,
    account: Arc<PixivAccount>,
    directory: Arc<ArtistDirectory>,
    library_id: String,
    _dir: tempfile::TempDir,
}

impl Fixture {
    fn handle(&self) -> AppHandle<MockRuntime> {
        self.app.handle().clone()
    }

    fn set_enabled(&self, on: bool) {
        let mut settings = AppSettings::open(self._dir.path()).unwrap();
        commit_settings(self.app.handle(), &mut settings, |s| {
            s.set_subscriptions(on)
        })
        .unwrap()
        .close(self.app.handle());
    }

    fn revision(&self) -> i64 {
        self.directory
            .change(self.account.request_epoch().unwrap())
            .unwrap()
            .revision
    }
}

fn fixture() -> Fixture {
    fixture_with_expiry(false)
}
fn fixture_with_expiry(expired: bool) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let subscription_dir = dir.path().join("subscriptions");
    std::fs::create_dir_all(&subscription_dir).unwrap();
    let store = Arc::new(Store::open(&subscription_dir).unwrap());
    std::fs::write(
        subscription_dir.join("pixiv-account.json"),
        json!({
            "refreshToken": "unused", "expired":expired,
            "account": {
                "userId": "1",
                "name": "Tester",
                "explicitAllowed": false,
                "avatar": "",
            },
        })
        .to_string(),
    )
    .unwrap();
    let account = Arc::new(PixivAccount::open(&subscription_dir, true));
    let directory = Arc::new(ArtistDirectory::new(store.clone(), account.clone()));
    let pacers = Arc::new(Pacers::default());
    let requests = Arc::new(PixivRequests::new(
        account.clone(),
        pacers.clone(),
        store.clone(),
        now_ms,
        Arc::new(|_| ()),
    ));
    let cache = ImageCache::new(subscription_dir.join("browse-images"), IMAGE_CACHE_BYTES);
    let png = dir.path().join("pixel.png");
    image::RgbaImage::from_pixel(4, 4, image::Rgba([1, 2, 3, 255]))
        .save(&png)
        .unwrap();
    cache.put(IMAGE_URL, &std::fs::read(&png).unwrap()).unwrap();
    let images = PixivImages::new(pacers, cache);
    let app = mock_builder()
        .manage(AppNotices::<MockRuntime>::new(vec![on_notice]))
        .build(mock_context(noop_assets()))
        .unwrap();
    manage_library_state_for_test(app.handle(), dir.path().join("device"));
    let library_id = create_library_for_test(app.handle(), &dir.path().join("library"), "Library");
    app.handle().manage(SubscriptionState {
        store: store.clone(),
        account: account.clone(),
        requests,
        directory: directory.clone(),
        profile_flights: profiles::Flights::default(),
        dir: subscription_dir,
        wake: Mutex::new(Wake::default()),
        signal: Condvar::new(),
        cancel: Arc::new(AtomicBool::new(false)),
        checking: AtomicBool::new(false),
        login: Mutex::new(None),
        images,
    });
    Fixture {
        app,
        store,
        account,
        directory,
        library_id,
        _dir: dir,
    }
}

fn open_login(app: &AppHandle<MockRuntime>) {
    tauri::async_runtime::block_on(login::subscription_login(app.clone(), "Test".into())).unwrap();
}

/// MockRuntime only reports CloseRequested while running. Destroy the remaining mock
/// windows after the action so a missing close fails an assertion instead of hanging.
fn login_close_events(
    f: Fixture,
    action: impl FnOnce(&AppHandle<MockRuntime>) + 'static,
) -> (String, Vec<String>) {
    use tauri::{RunEvent, WindowEvent};

    open_login(f.app.handle());
    let first = f.app.webview_windows().into_keys().next().unwrap();
    let mut action = Some(action);
    let (closed, events) = mpsc::channel();
    f.app.run(move |app, event| match event {
        RunEvent::Ready => {
            action.take().unwrap()(app);
            for window in app.webview_windows().into_values() {
                window.destroy().unwrap();
            }
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { .. },
            ..
        } => closed.send(label).unwrap(),
        _ => {}
    });
    (first, events.try_iter().collect())
}

#[test]
fn restoring_disabled_subscriptions_closes_the_pending_login_window() {
    let f = fixture();
    let mut settings = AppSettings::open(f._dir.path()).unwrap();
    let mut catalog = TagCatalog::open(f._dir.path()).unwrap();
    settings.set_subscriptions(false).unwrap();
    let bytes = ApplicationSettingsBackup::export_bytes(&settings, &catalog).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&bytes)
        .unwrap()
        .fingerprint;
    settings.set_subscriptions(true).unwrap();

    let (first, closed) = login_close_events(f, move |app| {
        let state = require(app).unwrap();
        let old_login = commit_settings(app, &mut settings, |settings| {
            ApplicationSettingsBackup::restore_checked(settings, &mut catalog, &bytes, &fingerprint)
        })
        .unwrap();
        assert!(!state.account.enabled());
        assert!(state.cancel.load(Ordering::SeqCst));
        assert!(!status(app, &state).signing_in);
        assert!(matches!(state.account.state(), LoginState::LoggedIn { .. }));
        old_login.close(app);
    });
    assert_eq!(closed, [first]);
}

#[test]
fn failed_restore_and_failed_switch_keep_the_same_login_open() {
    let f = fixture();
    let mut settings = AppSettings::open(f._dir.path()).unwrap();
    let mut catalog = TagCatalog::open(f._dir.path()).unwrap();
    let mut source = AppSettings::open(&f._dir.path().join("export")).unwrap();
    source.set_subscriptions(false).unwrap();
    let bytes = ApplicationSettingsBackup::export_bytes(&source, &catalog).unwrap();
    let fingerprint = ApplicationSettingsBackup::inspect(&bytes)
        .unwrap()
        .fingerprint;
    // Both writes must fail even though this is the very package the preview approved.
    std::fs::create_dir(f._dir.path().join("settings.json")).unwrap();

    let (_, closed) = login_close_events(f, move |app| {
        let state = require(app).unwrap();
        let first = lock(&state.login).clone().unwrap();
        assert!(
            commit_settings(app, &mut settings, |settings| {
                ApplicationSettingsBackup::restore_checked(
                    settings,
                    &mut catalog,
                    &bytes,
                    &fingerprint,
                )
            })
            .is_err()
        );
        assert!(
            commit_settings(app, &mut settings, |settings| settings
                .set_subscriptions(false))
            .is_err()
        );
        assert!(state.account.enabled());
        assert!(!state.cancel.load(Ordering::SeqCst));
        assert!(Arc::ptr_eq(lock(&state.login).as_ref().unwrap(), &first));
    });
    assert!(closed.is_empty());
}

#[test]
fn late_close_and_destroyed_callback_belong_only_to_the_old_login() {
    let f = fixture();
    let mut settings = AppSettings::open(f._dir.path()).unwrap();
    let (first, closed) = login_close_events(f, move |app| {
        let state = require(app).unwrap();
        let original = lock(&state.login).clone().unwrap();
        let old_login =
            commit_settings(app, &mut settings, |s| s.set_subscriptions(false)).unwrap();
        commit_settings(app, &mut settings, |s| s.set_subscriptions(true))
            .unwrap()
            .close(app);
        open_login(app);
        open_login(app);
        assert_eq!(app.webview_windows().len(), 2);
        old_login.close(app);
        assert!(!original.clear_if_current(&state));
        assert!(status(app, &state).signing_in);
    });
    assert_eq!(closed, [first]);
}

#[test]
fn cancelling_login_keeps_the_account_and_does_not_stop_checks() {
    let f = fixture();
    open_login(f.app.handle());
    let status =
        tauri::async_runtime::block_on(login::subscription_cancel_login(f.handle())).unwrap();
    assert!(!status.signing_in);
    assert!(matches!(status.login, LoginState::LoggedIn { .. }));
    assert!(
        !require(f.app.handle())
            .unwrap()
            .cancel
            .load(Ordering::SeqCst)
    );
}

/// 换号清理没删完留下 `keep:1`，退出登录时又写不下记号：退出不能先生效。
/// 故障解除后重新退出，记号里的严格清理意图才允许继续。
#[test]
fn logout_does_not_commit_when_the_forget_everyone_marker_cannot_be_written() {
    let fixture = fixture();
    let subscription_dir = fixture._dir.path().join("subscriptions");
    let marker = login::follow_marker(&subscription_dir);
    open_login(fixture.app.handle());
    let kept = b"keep:1";
    std::fs::write(&marker, kept).unwrap();

    // 记号路径变成目录时写不下；原来的 `keep:1` 先保存在测试手里，解除故障后原样放回。
    std::fs::remove_file(&marker).unwrap();
    std::fs::create_dir(&marker).unwrap();
    let failed = tauri::async_runtime::block_on(login::logout(&fixture.handle()));
    assert!(failed.is_err());
    let state = require(fixture.app.handle()).unwrap();
    assert!(status(fixture.app.handle(), &state).signing_in);
    assert!(
        matches!(fixture.account.state(), LoginState::LoggedIn { .. }),
        "logout must not take effect before the forget-everyone intent is durable"
    );

    std::fs::remove_dir(&marker).unwrap();
    std::fs::write(&marker, kept).unwrap();
    tauri::async_runtime::block_on(login::logout(&fixture.handle())).unwrap();
    assert_eq!(fixture.account.state(), LoginState::LoggedOut);
    assert!(!status(fixture.app.handle(), &state).signing_in);
    assert!(!marker.exists());
    // 退出登录与关掉开关走同一个 `stop_network`：正在进行的检查被叫停。
    assert!(
        require(&fixture.handle())
            .unwrap()
            .cancel
            .load(Ordering::SeqCst)
    );
    assert_blocking_action("subscription::login::logout");
}

/// 退出时旧明文临时文件被占住：账号文件与 cookie 仍要各自尝试删除；解除占用后下次打开再试。
#[cfg(windows)]
#[test]
fn logout_cleans_the_login_profile_even_when_the_plaintext_tmp_file_cannot_be_deleted() {
    use std::os::windows::fs::OpenOptionsExt as _;

    let fixture = fixture();
    let subscription_dir = fixture._dir.path().join("subscriptions");
    let account_file = subscription_dir.join("pixiv-account.json");
    let tmp = subscription_dir.join("pixiv-account.json.tmp");
    std::fs::write(&tmp, r#"{"refreshToken":"legacy-secret"}"#).unwrap();
    let profile = subscription_dir.join("pixiv-webview");
    std::fs::create_dir_all(profile.join("Default")).unwrap();
    std::fs::write(profile.join("Default").join("Cookies"), "login cookie").unwrap();
    let hold = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(&tmp)
        .unwrap();

    let failed = tauri::async_runtime::block_on(login::logout(&fixture.handle()));

    assert!(failed.is_err());
    assert_eq!(fixture.account.state(), LoginState::LoggedOut);
    assert!(!account_file.exists());
    assert!(tmp.exists());
    assert!(
        !profile.exists(),
        "temporary account cleanup failure must not skip cookie cleanup"
    );

    let reopened = PixivAccount::open_with_report(&subscription_dir, true);
    assert!(reopened.temporary_cleanup_error.is_some());
    assert!(
        tmp.exists(),
        "a locked plaintext temporary file cannot be removed yet"
    );
    drop(reopened);
    drop(hold);
    let _retried = PixivAccount::open(&subscription_dir, true);
    assert!(!tmp.exists(), "the next startup retries temporary cleanup");
}

fn assert_blocking_action(fragment: &str) {
    let actions = crate::blocking::blocking_actions_for_test();
    assert!(
        actions.iter().any(|name| name.contains(fragment)),
        "{fragment} should run through blocking::command; actions: {actions:?}"
    );
}

fn directory_events(app: &AppHandle<MockRuntime>) -> mpsc::Receiver<Value> {
    let (sender, events) = mpsc::channel();
    app.listen("artist-directory", move |event| {
        sender
            .send(serde_json::from_str::<Value>(event.payload()).unwrap())
            .unwrap();
    });
    events
}

fn assert_directory_event(events: &mpsc::Receiver<Value>, before: i64) {
    let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(event["ownerUserId"], "1");
    let revision = event["revision"].as_i64().unwrap();
    assert!(
        revision > before,
        "revision {revision} should follow {before}"
    );
}

fn pixiv_work() -> PixivWork {
    PixivWork {
        id: "7".into(),
        kind: WorkKind::Illustration,
        title: "Work".into(),
        artist: Artist {
            user_id: "10".into(),
            name: "Artist".into(),
        },
        display_tags: None,
        tags: vec![],
        explicit: false,
        width: 4,
        height: 4,
        pages: vec![PixivPage {
            source_page: 0,
            preview: String::new(),
            large: String::new(),
            original: Some(IMAGE_URL.into()),
        }],
        page_count: 1,
        pages_complete: true,
        posted_at: 1,
        bookmarked: false,
        followed: false,
        page_url: "https://www.pixiv.net/artworks/7".into(),
    }
}

fn subscription_status_events(app: &AppHandle<MockRuntime>) -> mpsc::Receiver<Value> {
    let (sender, events) = mpsc::channel();
    app.listen("subscription-status", move |event| {
        sender
            .send(serde_json::from_str::<Value>(event.payload()).unwrap())
            .unwrap();
    });
    events
}

#[test]
fn pixiv_writes_reject_missing_or_wrong_owner() {
    let f = fixture();
    let before = f.revision();
    for owner in [None, Some("2".to_owned())] {
        let bookmark =
            browse::subscription_set_bookmark(f.handle(), "7".into(), true, false, owner.clone());
        let follow = browse::subscription_set_follow(f.handle(), "10".into(), true, false, owner);
        for result in [
            tauri::async_runtime::block_on(bookmark),
            tauri::async_runtime::block_on(follow),
        ] {
            assert_eq!(
                serde_json::to_value(result.unwrap_err()).unwrap()["reason"]["code"],
                "cancelled"
            );
        }
    }
    assert_eq!(before, f.revision());
}

/// 手动收图补页的命令返回前，目录读者收到 `artist-directory`；漏掉 `publish` 里的目录推送时这条失败。
#[test]
fn the_collect_command_publishes_the_artist_directory_revision() {
    let fixture = fixture();
    let events = directory_events(&fixture.handle());
    let before = fixture.revision();
    let work = pixiv_work();
    let report = tauri::async_runtime::block_on(browse::subscription_collect(
        fixture.handle(),
        work,
        CollectSelection::All { again: false },
        SaveDestination {
            library_id: fixture.library_id.clone(),
            folder_id: None,
        },
        Some("1".into()),
    ))
    .unwrap();
    assert_eq!(report.collected, 1);
    assert_directory_event(&events, before);
}

/// 未登录让收图在联网前失败时，命令仍在返回 `loginRequired` 前推一次订阅状态。
#[test]
fn a_logged_out_collect_returns_login_required_after_publishing_subscription_status() {
    let fixture = fixture();
    fixture.account.log_out().unwrap();
    let events = subscription_status_events(&fixture.handle());
    let error = tauri::async_runtime::block_on(browse::subscription_collect(
        fixture.handle(),
        pixiv_work(),
        CollectSelection::All { again: false },
        SaveDestination {
            library_id: fixture.library_id.clone(),
            folder_id: None,
        },
        Some("1".into()),
    ))
    .unwrap_err();
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        json!({ "code": "subscriptionSource", "reason": { "code": "loginRequired" } })
    );
    let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(event["login"]["state"], "loggedOut");
}

/// 旧订阅入口改设置也推进目录版本号并通知界面；漏掉 `publish` 里的目录推送时这条失败。
#[test]
fn the_roster_options_command_publishes_the_artist_directory_revision() {
    let fixture = fixture();
    let events = directory_events(&fixture.handle());
    let subscription = fixture
        .store
        .add_all(
            vec![NewSubscription {
                target: Target::PixivArtist {
                    user_id: "10".into(),
                },
                name: "Artist".into(),
                library_id: fixture.library_id.clone(),
                include_explicit: true,
                include_manga: false,
                backlog: Backlog::NewOnly,
                private_backlog: None,
            }],
            now_ms(),
        )
        .unwrap()
        .remove(0);
    let before = fixture.revision();
    let changed = tauri::async_runtime::block_on(roster::subscription_set_options(
        fixture.handle(),
        subscription.id,
        false,
        true,
        None,
    ))
    .unwrap();
    assert!(!changed.include_explicit);
    assert!(changed.include_manga);
    assert_blocking_action("subscription::roster::subscription_set_options");
    assert_directory_event(&events, before);
}

/// 订阅开关只认账号上的那一个：经 `commit_settings` 关掉后，收图命令报已关、不收图，
/// 状态与图片请求的取消标记都跟着它，正在进行的检查被叫停；再打开就照常收图。
#[test]
fn the_subscription_switch_on_the_account_gates_commands_and_status() {
    let fixture = fixture();
    let handle = fixture.handle();
    let collect = || {
        tauri::async_runtime::block_on(browse::subscription_collect(
            fixture.handle(),
            pixiv_work(),
            CollectSelection::All { again: false },
            SaveDestination {
                library_id: fixture.library_id.clone(),
                folder_id: None,
            },
            Some("1".into()),
        ))
    };

    fixture.set_enabled(false);
    let state = require(&handle).unwrap();
    assert!(!status(&handle, &state).enabled);
    assert!(state.account.off_flag().load(Ordering::SeqCst));
    assert!(state.cancel.load(Ordering::SeqCst));
    assert_eq!(
        serde_json::to_value(collect().unwrap_err()).unwrap(),
        json!({ "code": "subscriptionsOff" })
    );

    fixture.set_enabled(true);
    assert!(status(&handle, &state).enabled);
    assert!(!state.account.off_flag().load(Ordering::SeqCst));
    assert_eq!(collect().unwrap().collected, 1);
}

#[test]
fn image_artist_requires_current_login_and_enabled_subscription() {
    let run = |f: &Fixture, owner: &str| {
        tauri::async_runtime::block_on(browse::subscription_resolve_image_artist(
            f.handle(),
            f.library_id.clone(),
            "missing".into(),
            "7".into(),
            owner.into(),
            true,
        ))
    };
    let f = fixture();
    let before = f.revision();
    assert!(run(&f, "2").is_err());
    assert_eq!(run(&f, "1").unwrap(), None);
    assert_eq!(before, f.revision());
    f.set_enabled(false);
    assert_eq!(
        serde_json::to_value(run(&f, "1").unwrap_err()).unwrap()["code"],
        "subscriptionsOff"
    );
    f.set_enabled(true);
    f.account.log_out().unwrap();
    for (fixture, code) in [
        (f, "loginRequired"),
        (fixture_with_expiry(true), "loginExpired"),
    ] {
        assert_eq!(
            serde_json::to_value(run(&fixture, "1").unwrap_err()).unwrap()["reason"]["code"],
            code
        );
    }
}

#[test]
fn image_artist_reads_a_local_receipt_without_changing_the_directory() {
    use kinshoko_core::subscription::{Source, Work};
    struct Offline(Vec<u8>);
    impl Source for Offline {
        fn id(&self) -> SourceId {
            SourceId::Pixiv
        }
        fn works(
            &mut self,
            _: &Subscription,
            _: &mut dyn FnMut(&Work) -> bool,
        ) -> Result<Vec<Work>, SourceError> {
            Ok(vec![pixiv_work().to_work()])
        }
        fn download(&mut self, _: &str) -> Result<Vec<u8>, SourceError> {
            Ok(self.0.clone())
        }
    }
    let f = fixture();
    let subscription = f
        .store
        .add(
            NewSubscription {
                target: Target::PixivArtist {
                    user_id: "10".into(),
                },
                name: "Artist".into(),
                library_id: f.library_id.clone(),
                include_explicit: true,
                include_manga: false,
                backlog: Backlog::Recent { count: 1 },
                private_backlog: None,
            },
            now_ms(),
        )
        .unwrap();
    let mut source = Offline(std::fs::read(f._dir.path().join("pixel.png")).unwrap());
    check(
        &f.store,
        &subscription,
        &mut source,
        &Libraries(f.handle()),
        &now_ms,
        &AtomicBool::new(false),
    )
    .unwrap();
    let image = f.store.recent(1).unwrap().remove(0).image_id;
    let before = f.revision();
    let events = directory_events(&f.handle());
    let safe = crate::library::workspace_session(&f.handle()).grant().on();
    let artist = tauri::async_runtime::block_on(browse::subscription_resolve_image_artist(
        f.handle(),
        f.library_id.clone(),
        image,
        "7".into(),
        "1".into(),
        safe,
    ))
    .unwrap();
    assert_eq!(artist, Some(pixiv_work().artist));
    assert_eq!(before, f.revision());
    assert!(events.try_recv().is_err());
    assert_eq!(f.store.list().unwrap().len(), 1);
}

#[test]
fn tray_mode_matches_the_status_read_before_and_after_library_setup() {
    let f = fixture();
    let app = f.handle();
    let state = app.state::<SubscriptionState>();
    let cold = mock_builder().build(mock_context(noop_assets())).unwrap();
    let (_, before) = status_with_mode(cold.handle(), &state);
    assert!(before);
    let (expected, after) = status_with_mode(&app, &state);
    assert!(!after);
    let events = subscription_status_events(&app);
    publish(&app);
    assert_eq!(
        events.recv_timeout(Duration::from_secs(5)).unwrap(),
        serde_json::to_value(expected).unwrap()
    );
}
