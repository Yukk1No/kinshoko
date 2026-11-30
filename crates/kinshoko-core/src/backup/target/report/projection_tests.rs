//! 原图复制、回退未完成与往返检查分项：错误代码与日志原文。

use super::backup_restore_tests::{CANNOT_RESTORE, incomplete};
use super::*;
use serde_json::json;

#[test]
fn backup_restore_store_reports_each_copy_problem() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source");
    fs::write(&source, b"original").unwrap();

    let blocked = dir.path().join("blocked");
    fs::write(&blocked, b"not a directory").unwrap();
    let err = store(&source, &blocked.join("original"), "hash").unwrap_err();
    let detail = fs::create_dir_all(&blocked).unwrap_err().to_string();
    assert_eq!(
        wire(err),
        (
            json!({ "code": "backupTargetWriteFailed" }),
            format!("写入备份目标失败：{detail}")
        )
    );

    let missing = dir.path().join("missing");
    let detail = fs::File::open(&missing).unwrap_err().to_string();
    let err = store(&missing, &dir.path().join("a").join("original"), "hash").unwrap_err();
    assert_eq!(
        wire(err),
        (
            json!({ "code": "backupOriginalUnreadable", "detail": detail }),
            format!("读不到原图：{detail}")
        )
    );

    let target = dir.path().join("b").join("original");
    let err = store(&source, &target, "hash").unwrap_err();
    assert_eq!(
        wire(err),
        (
            json!({ "code": "backupOriginalChanged" }),
            "原图内容与资料库记录不符（可能被外部改动），这次备份不完整".to_owned()
        )
    );
    assert_eq!(
        fs::read_dir(dir.path().join("b")).unwrap().count(),
        0,
        "不留临时文件"
    );
}

fn wire(error: impl Into<ErrorKind> + std::fmt::Display) -> (serde_json::Value, String) {
    let text = error.to_string();
    (serde_json::to_value(error.into()).unwrap(), text)
}

#[test]
fn backup_restore_reports_a_rollback_that_did_not_finish_with_both_reasons() {
    let error = BackupError::from(RestoreProblem::RollbackIncomplete {
        cause: Box::new(RestoreProblem::RoundTripMismatch.into()),
        rollback: Box::new(BackupError::Io(std::io::Error::other("disk gone"))),
    });
    assert_eq!(
        wire(error),
        (
            incomplete(json!({
                "code": "restoreRollbackIncomplete",
                "cause": incomplete(json!({ "code": "restoreRoundTripMismatch" })),
                "rollback": { "code": "backupIo", "detail": "disk gone" }
            })),
            format!(
                "{CANNOT_RESTORE}{CANNOT_RESTORE}恢复后的往返检查不一致，本批次已撤回，可重试；\
                 本批次回退未完成：读写备份失败：disk gone。重启或重试恢复时会再次回退"
            )
        )
    );
}

#[test]
fn backup_restore_round_trip_problems_keep_their_codes_and_text() {
    let missing = library::OriginalCheckProblem::Missing("a.png".into());
    let missing_text = missing.to_string();
    let unknown = library::Error::UnknownImage.to_string();
    let group = GroupError::UnknownGroup.to_string();
    let name = || "库".to_owned();
    let member = || "m1".to_owned();
    let cases = [
        (
            RoundTripProblem::Original {
                name: name(),
                problem: missing,
            },
            json!({ "code": "checkLibraryProblem", "name": "库", "cause": { "code": "checkOriginalMissing", "file": "a.png" } }),
            format!("库：{missing_text}"),
        ),
        (
            RoundTripProblem::LibraryUnchecked {
                name: name(),
                error: library::Error::UnknownImage,
            },
            json!({ "code": "checkLibraryProblem", "name": "库", "cause": { "code": "unknownImage" } }),
            format!("库：{unknown}"),
        ),
        (
            RoundTripProblem::LibraryUnreadable {
                name: name(),
                error: library::Error::UnknownImage,
            },
            json!({ "code": "checkLibraryUnreadable", "name": "库", "cause": { "code": "unknownImage" } }),
            format!("无法读取恢复出的资料库“库”：{unknown}"),
        ),
        (
            RoundTripProblem::GroupUnreadable {
                name: name(),
                error: GroupError::UnknownGroup,
            },
            json!({ "code": "backupGroupProblem", "name": "库", "cause": { "code": "unknownGroup" } }),
            format!("参考组“库”：{group}"),
        ),
        (
            RoundTripProblem::GroupMismatch { name: name() },
            json!({ "code": "checkGroupMismatch", "name": "库" }),
            "参考组“库”的名称或成员数不一致".to_owned(),
        ),
        (
            RoundTripProblem::MemberMismatch {
                name: name(),
                member: member(),
            },
            json!({ "code": "checkMemberMismatch", "name": "库", "member": "m1" }),
            "参考组“库”的成员 m1 不一致".to_owned(),
        ),
        (
            RoundTripProblem::CaptureMismatch {
                name: name(),
                member: member(),
            },
            json!({ "code": "checkCaptureMismatch", "name": "库", "member": "m1" }),
            "参考组“库”的成员 m1 的截图与快照不一致".to_owned(),
        ),
        (
            RoundTripProblem::MemberSizeMismatch {
                name: name(),
                member: member(),
            },
            json!({ "code": "checkMemberSizeMismatch", "name": "库", "member": "m1" }),
            "参考组“库”的成员 m1 原图尺寸不符".to_owned(),
        ),
        (
            RoundTripProblem::MemberUnreadable {
                name: name(),
                member: member(),
                error: library::Error::UnknownImage,
            },
            json!({ "code": "checkMemberUnreadable", "name": "库", "member": "m1", "cause": { "code": "unknownImage" } }),
            format!("参考组“库”的成员 m1 取不到原图：{unknown}"),
        ),
    ];
    for (problem, code, text) in cases {
        let part = CheckPart {
            checked: 1,
            problems: vec![BackupProblem::from_error(problem)],
        };
        assert_eq!(part.problems[0].to_string(), text);
        assert_eq!(
            serde_json::to_value(part).unwrap(),
            json!({ "checked": 1, "problems": [code] })
        );
    }
}
