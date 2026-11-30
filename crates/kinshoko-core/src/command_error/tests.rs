use super::*;
use crate::UpdateStatus;
use crate::library_batch::{LibraryBatchFailure, LibraryDeletePreview};
use serde_json::Value;

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/command-errors.json")).unwrap()
}

#[test]
fn errors_reach_the_interface_as_a_code_with_parameters() {
    let fixtures = fixtures();
    let json = |e: CommandError| serde_json::to_value(e).unwrap();
    let text = |e: CommandError| e.to_string();
    assert_eq!(
        json(library::Error::CursorExpired.into()),
        fixtures["cursorExpired"]
    );
    assert_eq!(
        json(library::Error::AmbiguousTag("猫".into()).into()),
        serde_json::json!({ "code": "ambiguousTag", "name": "猫" })
    );
    assert_eq!(
        json(DeviceLibraryError::Library(library::Error::UnknownImage).into()),
        serde_json::json!({ "code": "unknownImage" })
    );
    assert_eq!(
        json(CatalogError::Library(library::Error::LensChanged).into()),
        fixtures["lensChanged"]
    );
    assert_eq!(
        json(
            DeviceLibraryError::Unavailable {
                root: "E:\\库".into(),
                reason: library::Error::OutdatedLibrary
            }
            .into()
        ),
        serde_json::json!({ "code": "libraryUnavailable", "root": "E:\\库", "reason": { "code": "outdatedLibrary" } })
    );
    assert_eq!(
        text(library::Error::UnknownImage.into()),
        "资料库中没有这张参考图"
    );
    assert_eq!(
        json(CommandError::system("disk full")),
        serde_json::json!({ "code": "system", "detail": "disk full" })
    );
    let caused = CommandError::caused_by(
        CommandError::system("拒绝访问"),
        |cause| ErrorKind::AutostartFailed { cause },
        |e| format!("无法更改开机自启：{e}"),
    );
    assert_eq!(text(caused.clone()), "无法更改开机自启：拒绝访问");
    assert_eq!(json(caused), fixtures["autostartFailed"]);
    let root = fixtures["libraryUnavailable"]["root"].as_str().unwrap();
    assert_eq!(
        json(
            DeviceLibraryError::Unavailable {
                root: root.into(),
                reason: library::Error::NotALibrary(root.into()),
            }
            .into()
        ),
        fixtures["libraryUnavailable"],
    );
}

#[test]
fn error_projections_preserve_nested_payloads_and_old_backup_reasons() {
    let fixtures = fixtures();
    let cursor = || CommandError::from(library::Error::CursorExpired);
    let rollback = ErrorKind::RestoreRollbackIncomplete {
        cause: Box::new(ErrorKind::BackupIo {
            detail: "restore failed".into(),
        }),
        rollback: Box::new(ErrorKind::System {
            detail: "rollback failed".into(),
        }),
    };
    assert_eq!(
        serde_json::to_value(rollback).unwrap(),
        fixtures["rollbackIncomplete"]
    );
    let problems = ErrorKind::BackupProblems {
        problems: vec![
            ErrorKind::BackupLibraryNotRegistered,
            ErrorKind::BackupIo {
                detail: "disk full".into(),
            },
        ],
    };
    let batch = [
        LibraryBatchFailure {
            library_id: "first".into(),
            error: cursor(),
        },
        LibraryBatchFailure {
            library_id: "second".into(),
            error: DeviceLibraryError::UnknownLibrary.into(),
        },
    ];
    assert_eq!(
        serde_json::to_value(batch).unwrap(),
        fixtures["libraryBatch"]
    );
    let preview = LibraryDeletePreview {
        library_id: "first".into(),
        preview: None,
        error: Some(cursor()),
    };
    assert_eq!(
        serde_json::to_value(preview).unwrap(),
        fixtures["deletePreview"]
    );
    let update = UpdateStatus::Failed {
        message: ErrorKind::System {
            detail: "offline".into(),
        },
    };
    assert_eq!(
        serde_json::to_value(update).unwrap(),
        fixtures["updateFailed"]
    );

    let code = StoredReason::Code(problems);
    let text = StoredReason::Text("备份位置不在：E盘".into());
    for (reason, saved) in [
        (code, &fixtures["backupProblems"]),
        (text, &fixtures["legacyReason"]),
    ] {
        assert_eq!(&serde_json::to_value(&reason).unwrap(), saved);
        assert_eq!(
            serde_json::from_value::<StoredReason>(saved.clone()).unwrap(),
            reason
        );
    }
}
