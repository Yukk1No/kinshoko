//! 订阅命令交给界面的失败（#864）：每种失败的错误代码 JSON 与日志原文固定不变。
//! 名单类命令（roster）把订阅记录的失败报成系统错误，其余命令报订阅记录的错误代码，两边不统一。

use crate::command_error::CommandError;
use kinshoko_core::SettingsError;
use kinshoko_core::library;
use kinshoko_core::subscription::relocate::RelocateError;
use kinshoko_core::subscription::{SourceError, StoreError};
use serde_json::{Value, json};

use super::roster::source_failed;
use super::{settings_not_saved, switched_off, unavailable};

fn shape(error: CommandError) -> (Value, String) {
    (serde_json::to_value(&error).unwrap(), error.to_string())
}

fn disk_gone() -> std::io::Error {
    std::io::Error::other("disk gone")
}

#[test]
fn refusals_keep_their_codes_and_log_text() {
    assert_eq!(
        shape(unavailable()),
        (
            json!({ "code": "subscriptionsUnavailable" }),
            "subscription records could not be opened".to_owned()
        )
    );
    assert_eq!(
        shape(switched_off()),
        (
            json!({ "code": "subscriptionsOff" }),
            "subscriptions are switched off".to_owned()
        )
    );
}

#[test]
fn source_failures_keep_their_reason_and_log_text() {
    let cases = [
        (
            SourceError::RateLimited,
            json!({ "code": "rateLimited" }),
            "RateLimited",
        ),
        (
            SourceError::LoginRequired,
            json!({ "code": "loginRequired" }),
            "LoginRequired",
        ),
        (
            SourceError::LoginExpired,
            json!({ "code": "loginExpired" }),
            "LoginExpired",
        ),
        (
            SourceError::Network,
            json!({ "code": "network" }),
            "Network",
        ),
        (
            SourceError::Status { status: 503 },
            json!({ "code": "status", "status": 503 }),
            "Status { status: 503 }",
        ),
        (
            SourceError::Unreadable,
            json!({ "code": "unreadable" }),
            "Unreadable",
        ),
        (
            SourceError::Unsupported,
            json!({ "code": "unsupported" }),
            "Unsupported",
        ),
        (SourceError::Store, json!({ "code": "store" }), "Store"),
        (
            SourceError::Cancelled,
            json!({ "code": "cancelled" }),
            "Cancelled",
        ),
    ];
    for (reason, json, debug) in cases {
        assert_eq!(
            shape(source_failed(reason)),
            (
                json!({ "code": "subscriptionSource", "reason": json }),
                format!("pixiv request failed: {debug}")
            )
        );
    }
}

/// 订阅列表、画师卡片、已看、已收标记与移图：订阅记录的错误代码。
#[test]
fn store_failures_keep_their_codes_outside_the_roster() {
    let cases = [
        (
            StoreError::Io(disk_gone()),
            json!({ "code": "subscriptionStore", "detail": "disk gone" }),
            "订阅记录读写失败：disk gone",
        ),
        (
            StoreError::UnknownSubscription,
            json!({ "code": "subscriptionUnknown" }),
            "没有这条订阅",
        ),
        (
            StoreError::AlreadyReceived,
            json!({ "code": "subscriptionWorkTaken" }),
            "新库里已经收过这个作品",
        ),
        (
            StoreError::MovedElsewhere,
            json!({ "code": "subscriptionRecordsChanged" }),
            "这个作品的记录已经移到别处",
        ),
    ];
    for (error, json, text) in cases {
        assert_eq!(shape(CommandError::from(error)), (json, text.to_owned()));
    }
}

/// 名单类命令（添加、改设置、改资料库、退订）：订阅记录的失败报成系统错误，原文放进 `detail`。
#[test]
fn roster_reports_store_failures_as_system_errors() {
    for (error, text) in [
        (StoreError::Io(disk_gone()), "订阅记录读写失败：disk gone"),
        (StoreError::UnknownSubscription, "没有这条订阅"),
    ] {
        assert_eq!(
            shape(CommandError::system(error)),
            (json!({ "code": "system", "detail": text }), text.to_owned())
        );
    }
}

/// 设置里开关订阅时保存设置没成。
#[test]
fn settings_failures_keep_their_codes() {
    assert_eq!(
        shape(settings_not_saved(SettingsError::Io(disk_gone()))),
        (
            json!({ "code": "settingsIo", "detail": "disk gone" }),
            "读写设置文件失败：disk gone".to_owned()
        )
    );
}

/// 移图与撤销：订阅记录的失败照订阅记录的代码；打开资料库没成的原因连同原文原样交出。
#[test]
fn relocate_failures_keep_their_codes_and_log_text() {
    let store: RelocateError<CommandError> = StoreError::MovedElsewhere.into();
    assert_eq!(
        shape(store.into()),
        (
            json!({ "code": "subscriptionRecordsChanged" }),
            "这个作品的记录已经移到别处".to_owned()
        )
    );
    let opened = kinshoko_core::CommandError::from(library::Error::DestinationRevoked);
    let library = RelocateError::Library(CommandError::from(opened));
    assert_eq!(
        shape(library.into()),
        (
            json!({ "code": "destinationRevoked" }),
            "资料库已取消登记，保存目标不可用".to_owned()
        )
    );
}
