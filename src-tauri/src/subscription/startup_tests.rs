//! 启动入口的 pixiv 凭据迁移：订阅记录打不开也不能把旧明文留在磁盘。

use serde_json::json;
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

use super::*;

fn app_with_data(root: &std::path::Path) -> tauri::App<MockRuntime> {
    mock_builder()
        .manage(crate::data_dirs::AppData::for_test(root))
        .manage(SubscriptionsEnabledForTest)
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
    manage(app.handle());

    assert!(app.try_state::<SubscriptionState>().is_none());
    let text = std::fs::read_to_string(&account).unwrap();
    assert!(!text.contains("legacy-secret"), "{text}");
    let saved: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert!(saved.get("refreshToken").is_none(), "{saved}");
    assert!(saved.get("protectedRefreshToken").is_some(), "{saved}");
    assert!(!tmp.exists());
}
