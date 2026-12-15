//! 启动入口的 pixiv 凭据迁移：订阅记录打不开也不能把旧明文留在磁盘。

use serde_json::json;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

use super::*;

fn app_with_data(root: &std::path::Path) -> tauri::App<MockRuntime> {
    mock_builder()
        .manage(crate::data_dirs::AppData::for_test(root))
        .build(mock_context(noop_assets()))
        .unwrap()
}

fn app_with_data_and_legacy(
    root: &std::path::Path,
    legacy: &kinshoko_core::data_dirs::LegacyDirs,
) -> tauri::App<MockRuntime> {
    mock_builder()
        .manage(crate::data_dirs::AppData::for_test_with_legacy(
            root,
            legacy.clone(),
        ))
        .build(mock_context(noop_assets()))
        .unwrap()
}

#[test]
fn startup_migrates_pixiv_credentials_even_when_the_subscription_store_cannot_open() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("data");
    let subscriptions = root.join("subscriptions");
    std::fs::create_dir_all(&subscriptions).unwrap();
    std::fs::write(
        subscriptions.join("subscriptions.db"),
        b"not a sqlite database",
    )
    .unwrap();
    let account = subscriptions.join("pixiv-account.json");
    std::fs::write(
        &account,
        json!({
            "refreshToken": "legacy-secret",
            "account": {
                "userId": "11",
                "name": "Tester",
                "explicitAllowed": false,
                "avatar": "",
            },
            "expired": false,
        })
        .to_string(),
    )
    .unwrap();
    let tmp = subscriptions.join("pixiv-account.json.tmp");
    std::fs::write(&tmp, r#"{"refreshToken":"legacy-secret"}"#).unwrap();

    let app = app_with_data(&root);
    manage(app.handle(), true, None);

    assert!(app.try_state::<SubscriptionState>().is_none());
    let text = std::fs::read_to_string(&account).unwrap();
    assert!(!text.contains("legacy-secret"), "{text}");
    let saved: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert!(saved.get("refreshToken").is_none(), "{saved}");
    assert!(saved.get("protectedRefreshToken").is_some(), "{saved}");
    assert!(!tmp.exists());
}

/// 真正卸载在非活动旧根或迁移暂存目录留下的 cookie 重试标记，重装启动时也要消费。
#[test]
fn startup_retries_marked_login_profile_cleanup_in_inactive_roots() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("data");
    let active_subscriptions = root.join("subscriptions");
    std::fs::create_dir_all(&active_subscriptions).unwrap();
    std::fs::write(
        active_subscriptions.join("subscriptions.db"),
        b"not a sqlite database",
    )
    .unwrap();
    let legacy = kinshoko_core::data_dirs::LegacyDirs {
        roaming: dir.path().join("roaming").join("dev.kinshoko"),
        local: dir.path().join("local").join("dev.kinshoko"),
    };
    let inactive_roots = [
        root.with_file_name("data.migrating"),
        legacy.roaming.clone(),
        legacy.local.clone(),
    ];
    for inactive in &inactive_roots {
        let subscriptions = inactive.join("subscriptions");
        let profile = subscriptions.join("pixiv-webview").join("Default");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("Cookies"), "login cookie").unwrap();
        std::fs::write(subscriptions.join("pixiv-webview.remove"), b"").unwrap();
    }

    let app = app_with_data_and_legacy(&root, &legacy);
    manage(app.handle(), true, None);

    for inactive in &inactive_roots {
        let subscriptions = inactive.join("subscriptions");
        assert!(
            !subscriptions.join("pixiv-webview").exists(),
            "inactive root profile was not retried: {}",
            inactive.display()
        );
        assert!(
            !subscriptions.join("pixiv-webview.remove").exists(),
            "consumed inactive root marker was left behind: {}",
            inactive.display()
        );
    }
}

/// 真正卸载在非活动旧根或迁移暂存目录留下的账号待删标记，重装启动时也要消费。
#[test]
fn startup_retries_marked_pixiv_account_cleanup_in_inactive_roots() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("data");
    let active_subscriptions = root.join("subscriptions");
    std::fs::create_dir_all(&active_subscriptions).unwrap();
    std::fs::write(
        active_subscriptions.join("subscriptions.db"),
        b"not a sqlite database",
    )
    .unwrap();
    let legacy = kinshoko_core::data_dirs::LegacyDirs {
        roaming: dir.path().join("roaming").join("dev.kinshoko"),
        local: dir.path().join("local").join("dev.kinshoko"),
    };
    let inactive_roots = [
        root.with_file_name("data.migrating"),
        legacy.roaming.clone(),
        legacy.local.clone(),
    ];
    for inactive in &inactive_roots {
        let subscriptions = inactive.join("subscriptions");
        std::fs::create_dir_all(&subscriptions).unwrap();
        std::fs::write(
            subscriptions.join("pixiv-account.json"),
            r#"{"refreshToken":"legacy-plaintext-secret"}"#,
        )
        .unwrap();
        std::fs::write(subscriptions.join("pixiv-account.json.remove"), b"").unwrap();
    }

    let app = app_with_data_and_legacy(&root, &legacy);
    manage(app.handle(), true, None);

    for inactive in &inactive_roots {
        let subscriptions = inactive.join("subscriptions");
        assert!(
            !subscriptions.join("pixiv-account.json").exists(),
            "inactive root account was not removed: {}",
            inactive.display()
        );
        assert!(
            !subscriptions.join("pixiv-account.json.remove").exists(),
            "consumed inactive root account marker was left behind: {}",
            inactive.display()
        );
    }
}

#[test]
fn startup_releases_backlog_before_sleep_when_disabled_logged_out_or_unreadable() {
    for (enabled, broken) in [(false, false), (true, false), (true, true)] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        let subscriptions = root.join("subscriptions");
        std::fs::create_dir_all(&subscriptions).unwrap();
        if broken {
            std::fs::write(subscriptions.join("subscriptions.db"), b"bad").unwrap();
        }
        let app = app_with_data(&root);
        app.manage(crate::app_notice::AppNotices::<MockRuntime>::new(vec![]));
        let (t, input) = crate::tagging::startup_fixture(dir.path());
        manage(app.handle(), enabled, Some(input));
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while t.snapshot().feedback.unwrap().last.is_none() {
            assert!(std::time::Instant::now() < deadline, "{:?}", t.snapshot());
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(t.snapshot().feedback.unwrap().last.unwrap().count, 1);
    }
}
