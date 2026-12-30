use super::*;
use crate::library;
use crate::library_batch::{LibraryBatchFailure, LibraryDeletePreview};
use crate::tag_catalog::CatalogError;
use crate::{DeviceLibraryError, UpdateStatus};
use serde_json::Value;

// The bindings job deletes the entire output directory and runs export_bindings_*
// tests. These domain clients accompany ts-rs's DTOs in that same clean export.
#[test]
fn export_bindings_command_contract() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let status = std::process::Command::new("node")
        .arg(root.join("src-tauri/build_support/export_commands.mjs"))
        .arg(std::env::var_os("TS_RS_EXPORT_DIR").expect("bindings output directory"))
        .status()
        .expect("run the IPC binding exporter");
    assert!(status.success(), "IPC binding export failed: {status}");
}

#[test]
fn stored_error_codes_keep_their_wire_shape() {
    let old = serde_json::json!({"code": "subscriptionSource", "reason": {"code": "status", "status": 429}});
    let kind: ErrorKind = serde_json::from_value(old.clone()).unwrap();
    assert_eq!(serde_json::to_value(kind).unwrap(), old);
}

fn fixtures() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/command-errors.json")).unwrap()
}

#[test]
fn errors_reach_the_interface_as_a_code_with_parameters() {
    for (error, code) in [
        (
            library::Error::SmartFolderScopeCycle,
            "smartFolderScopeCycle",
        ),
        (library::Error::SmartFolderChanged, "smartFolderChanged"),
    ] {
        assert_eq!(
            serde_json::to_value(Failure::project(error)).unwrap(),
            serde_json::json!({"code":code})
        );
    }
    let fixtures = fixtures();
    let json = |e: Failure| serde_json::to_value(e).unwrap();
    let text = |e: Failure| e.to_string();
    assert_eq!(
        json(Failure::project(library::Error::CursorExpired)),
        fixtures["cursorExpired"]
    );
    assert_eq!(
        json(Failure::project(library::Error::AmbiguousTag("猫".into()))),
        serde_json::json!({ "code": "ambiguousTag", "name": "猫" })
    );
    assert_eq!(
        json(Failure::project(DeviceLibraryError::Library(
            library::Error::UnknownImage
        ))),
        serde_json::json!({ "code": "unknownImage" })
    );
    assert_eq!(
        json(Failure::project(CatalogError::Library(
            library::Error::LensChanged
        ))),
        fixtures["lensChanged"]
    );
    assert_eq!(
        json(Failure::project(DeviceLibraryError::Unavailable {
            root: "E:\\库".into(),
            reason: library::Error::OutdatedLibrary
        })),
        serde_json::json!({ "code": "libraryUnavailable", "root": "E:\\库", "reason": { "code": "outdatedLibrary" } })
    );
    assert_eq!(
        text(Failure::project(library::Error::UnknownImage)),
        "资料库中没有这张参考图"
    );
    assert_eq!(
        json(Failure::system("disk full")),
        serde_json::json!({ "code": "system", "detail": "disk full" })
    );
    let caused = Failure::caused_by(
        Failure::system("拒绝访问"),
        |cause| ErrorKind::AutostartFailed { cause },
        |e| format!("无法更改开机自启：{e}"),
    );
    assert_eq!(text(caused.clone()), "无法更改开机自启：拒绝访问");
    assert_eq!(json(caused), fixtures["autostartFailed"]);
    let root = fixtures["libraryUnavailable"]["root"].as_str().unwrap();
    assert_eq!(
        json(Failure::project(DeviceLibraryError::Unavailable {
            root: root.into(),
            reason: library::Error::NotALibrary(root.into()),
        })),
        fixtures["libraryUnavailable"],
    );
}

#[test]
fn error_projections_preserve_nested_payloads_and_old_backup_reasons() {
    let fixtures = fixtures();
    let cursor = || Failure::project(library::Error::CursorExpired);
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
            error: Failure::project(DeviceLibraryError::UnknownLibrary),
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

#[test]
fn backup_check_keeps_the_projected_failure_and_only_serializes_its_code() {
    use crate::backup::{BackupError, CheckPart};
    let error = BackupError::TargetWrite(std::io::ErrorKind::StorageFull.into());
    let diagnostic = error.to_string();
    let check = CheckPart {
        checked: 1,
        problems: vec![Failure::project(error)],
    };
    assert_eq!(check.problems[0].to_string(), diagnostic);
    assert_eq!(
        serde_json::to_value(check).unwrap(),
        serde_json::json!({"checked": 1, "problems": [{"code": "backupTargetDiskFull"}]})
    );
}

#[test]
fn share_and_backup_forward_container_codes_but_keep_their_own_failures() {
    use crate::backup::BackupError;
    use crate::library::SharePackageError;
    use crate::package::PackageError;
    use serde_json::json;
    use std::io::{Error, ErrorKind::StorageFull};

    for (error, expected) in [
        (
            PackageError::Damaged("crc".into()),
            json!({"code":"fileDamaged","detail":"crc"}),
        ),
        (
            PackageError::Io(Error::other("disk")),
            json!({"code":"backupIo","detail":"disk"}),
        ),
        (
            PackageError::Write(StorageFull.into()),
            json!({"code":"backupTargetDiskFull"}),
        ),
        (
            PackageError::Write(Error::other("disk")),
            json!({"code":"fileWriteFailed","detail":"disk"}),
        ),
        (
            PackageError::NoSpace {
                needed: 12,
                free: 5,
            },
            json!({"code":"fileNoSpace","missing":7}),
        ),
        (
            PackageError::Cancelled,
            json!({"code":"fileExportCancelled"}),
        ),
    ] {
        let failure = Failure::project(SharePackageError::Package(error));
        assert_eq!(serde_json::to_value(failure).unwrap(), expected);
    }
    for (error, expected) in [
        (
            SharePackageError::Damaged("entry".into()),
            json!({"code":"sharePackageDamaged","detail":"entry"}),
        ),
        (
            SharePackageError::Io(Error::other("disk")),
            json!({"code":"io","detail":"disk"}),
        ),
    ] {
        assert_eq!(
            serde_json::to_value(Failure::project(error)).unwrap(),
            expected
        );
    }
    assert_eq!(
        Failure::project(BackupError::Package(PackageError::Cancelled)).kind,
        ErrorKind::FileExportCancelled
    );
    assert_eq!(
        Failure::project(BackupError::Cancelled).kind,
        ErrorKind::RestoreCancelled
    );
}
