//! 桌面上的参考组命令交给界面的错误代码与运行日志原文（#877）。

use kinshoko_core::reference_groups::GroupError;
use serde_json::json;

use super::*;

/// 界面传来的日期读不懂：系统错误，原文进运行日志。
#[test]
fn a_day_that_cannot_be_read_is_a_system_error() {
    let error = local_day("2026-13-01").unwrap_err();
    let text = error.to_string();
    assert!(text.starts_with("日期读不懂："), "{text}");
    assert_eq!(
        serde_json::to_value(&error).unwrap(),
        json!({ "code": "system", "detail": text })
    );
}

/// 移出已关闭的结果：张数与撤销凭据；什么都没做时凭据为 `null`。
#[test]
fn a_prune_receipt_carries_the_count_and_the_undo_token() {
    let done = PruneReceipt {
        count: 3,
        token: Some("7".into()),
    };
    assert_eq!(
        serde_json::to_value(&done).unwrap(),
        json!({ "count": 3, "token": "7" })
    );
    let none = PruneReceipt {
        count: 0,
        token: None,
    };
    assert_eq!(
        serde_json::to_value(&none).unwrap(),
        json!({ "count": 0, "token": null })
    );
}

/// 全部钉上的结果：钉出几张、几张钉不出来。
#[test]
fn a_repin_all_reports_opened_and_failed() {
    let done = RepinAll {
        opened: 2,
        failed: 1,
    };
    assert_eq!(
        serde_json::to_value(&done).unwrap(),
        json!({ "opened": 2, "failed": 1 })
    );
}

/// 旧提示上的凭据撤不到、也放不掉新的那次。
#[test]
fn an_unknown_token_takes_nothing() {
    assert!(take_pruned("never-issued").is_none());
}

/// 移到新参考组的结果：没能摆上桌面时换桌的错误随结果交回，代码与迁移前相同；摆上了为 `null`。
#[test]
fn a_split_carries_the_switch_error_or_null() {
    let split = SplitOff {
        to: "g9".into(),
        switch_error: Some(GroupError::UnknownGroup.into()),
    };
    assert_eq!(
        serde_json::to_value(&split).unwrap(),
        json!({ "to": "g9", "switchError": { "code": "unknownGroup" } })
    );
    let shown = SplitOff {
        to: "g9".into(),
        switch_error: None,
    };
    assert_eq!(
        serde_json::to_value(&shown).unwrap(),
        json!({ "to": "g9", "switchError": null })
    );
}
