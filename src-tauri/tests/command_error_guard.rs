#[path = "../build_support/command_errors.rs"]
mod command_errors;

#[test]
fn accepts_command_errors_and_infallible_returns() {
    for source in [
        "fn command() {}",
        "fn command() -> Option<String> { None }",
        "async fn command<R: Runtime>() -> Result<Vec<String>, CommandError> { Ok(vec![]) }",
        "fn command() -> std::result::Result<(), crate::command_error::CommandError> { Ok(()) }",
    ] {
        let function = syn::parse_str(source).unwrap();
        assert!(command_errors::check(&function).is_ok(), "{source}");
    }
}

#[test]
fn rejects_unstructured_command_errors() {
    for source in [
        "fn command() -> Result<(), String> { Err(String::new()) }",
        "fn command() -> core::result::Result<(), &'static str> { Err(\"oops\") }",
        "fn command() -> tauri::Result<()> { todo!() }",
        "fn command() -> Result<(), InvokeError> { todo!() }",
        "fn command() -> Result<(), elsewhere::CommandError> { todo!() }",
        "fn command() -> InvokeError { todo!() }",
        "fn command() -> Result<(), CommandError> { let _ = tauri::ipc::InvokeError::from(\"oops\"); Ok(()) }",
    ] {
        let function = syn::parse_str(source).unwrap();
        assert!(command_errors::check(&function).is_err(), "{source}");
    }
}

#[test]
fn migrated_domain_code_cannot_use_command_rejections_or_error_codes() {
    for source in [
        include_str!("../../crates/kinshoko-core/src/session.rs"),
        include_str!("../../crates/kinshoko-core/src/session/lens.rs"),
        include_str!("../../crates/kinshoko-core/src/session/permit.rs"),
        include_str!("../../crates/kinshoko-core/src/session/image_read.rs"),
        include_str!("../../crates/kinshoko-core/src/workspace/gate.rs"),
        include_str!("../../crates/kinshoko-core/src/library/backup.rs"),
        include_str!("../../crates/kinshoko-core/src/backup/target/files.rs"),
        include_str!("../../crates/kinshoko-core/src/backup/target/group_captures.rs"),
        include_str!("../../crates/kinshoko-core/src/backup/target/restoring.rs"),
        include_str!("../../crates/kinshoko-core/src/backup/restore.rs"),
        include_str!("../../crates/kinshoko-core/src/library/import/mod.rs"),
        include_str!("../../crates/kinshoko-core/src/library/import/commit.rs"),
        include_str!("../../crates/kinshoko-core/src/library/import/prepare.rs"),
        include_str!("../../crates/kinshoko-core/src/library/import/collect.rs"),
        include_str!("../../crates/kinshoko-core/src/library/permanent_delete.rs"),
        include_str!("../../crates/kinshoko-core/src/library/tag_api.rs"),
        include_str!("../../crates/kinshoko-core/src/library/tag_definitions.rs"),
        include_str!("../../crates/kinshoko-core/src/library/eagle.rs"),
        include_str!("../../crates/kinshoko-core/src/library/eagle/folders.rs"),
        include_str!("../../crates/kinshoko-core/src/library/eagle/location.rs"),
        include_str!("../../crates/kinshoko-core/src/library/eagle_tags/vocabulary.rs"),
        include_str!("../../crates/kinshoko-core/src/subscription/relocate.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/port.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/libraries.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/scheduler/worker.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/patch.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/models/mod.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/models/download.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/models/package.rs"),
        include_str!("../../crates/kinshoko-core/src/tagging/models/error.rs"),
        include_str!("../../crates/kinshoko-core/src/desktop/history.rs"),
        include_str!("../../crates/kinshoko-core/src/desktop/history/batch.rs"),
        include_str!("../../crates/kinshoko-core/src/device_libraries/capture_destination.rs"),
        include_str!("../../crates/kinshoko-core/src/library/placement.rs"),
        include_str!("../../crates/kinshoko-core/src/library/import/receiving.rs"),
        include_str!("../../crates/kinshoko-core/src/library/dropped_image.rs"),
        include_str!("../../crates/kinshoko-core/src/library/clipboard.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/prepare.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/forward.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/journal.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/barrier.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/moving.rs"),
        include_str!("../../crates/kinshoko-core/src/reference_groups/moved.rs"),
        include_str!("../../crates/kinshoko-core/src/capture_move/credentials.rs"),
        include_str!("../../crates/kinshoko-core/src/library/capture_move/mod.rs"),
        include_str!("../../crates/kinshoko-core/src/library/capture_move/local.rs"),
        include_str!("../../crates/kinshoko-core/src/library/capture_move/source.rs"),
        include_str!("../../crates/kinshoko-core/src/library/capture_move/target.rs"),
        include_str!("../../crates/kinshoko-core/src/desktop/history/moved.rs"),
        include_str!("../../crates/kinshoko-core/src/reference_groups/desk/moved.rs"),
    ] {
        command_errors::check_domain(source).unwrap();
    }
    for source in [
        "use crate::CommandError as Error;",
        "fn reason() { let _ = crate::error_projection::ErrorKind::LensChanged; }",
        "fn reason() -> StoredReason { todo!() }",
    ] {
        assert!(command_errors::check_domain(source).is_err(), "{source}");
    }
}

fn rust_files(dir: &std::path::Path, files: &mut Vec<std::path::PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            rust_files(&path, files);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            files.push(path);
        }
    }
}

/// Final guard of #836 (#881): no core source or test names a command wrapper again.
#[test]
fn the_core_crate_has_no_command_wrapper() {
    let core = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../crates/kinshoko-core");
    let mut files = Vec::new();
    rust_files(&core.join("src"), &mut files);
    rust_files(&core.join("tests"), &mut files);
    assert!(files.len() > 100, "found only {} core sources", files.len());
    let offenders = files
        .iter()
        .filter(|path| {
            let source = std::fs::read_to_string(path).unwrap();
            command_errors::check_core(&source).is_err()
        })
        .collect::<Vec<_>>();
    assert!(offenders.is_empty(), "{offenders:?}");

    command_errors::check_core("#[ts(export, rename = \"CommandError\")] pub enum ErrorKind {}")
        .unwrap();
    for source in [
        "pub struct CommandError;",
        "use crate::command_error::ErrorKind;",
        "fn f() -> Result<(), crate::CommandError> { todo!() }",
    ] {
        assert!(command_errors::check_core(source).is_err(), "{source}");
    }
}

#[test]
fn migrated_domain_code_may_name_the_standard_io_error_kind_only() {
    for source in [
        "fn missing(e: &std::io::Error) -> bool { e.kind() == std::io::ErrorKind::NotFound }",
        "fn taken(e: std::io::Error) -> bool { e.kind() == io::ErrorKind::AlreadyExists }",
    ] {
        command_errors::check_domain(source).unwrap();
    }
    for source in [
        "fn missing(e: &std::io::Error) -> bool { e.kind() == ErrorKind::NotFound }",
        "use crate::ErrorKind;",
        "use std::io::ErrorKind;",
        "fn reason() { let _ = crate::ErrorKind::LensChanged; }",
        "fn reason() { let _ = crate::error_projection::ErrorKind::LensChanged; }",
        "fn reason() { let _ = kinshoko_core::error_projection::ErrorKind::LensChanged; }",
        "fn reason() -> Vec<io::Error<ErrorKind>> { todo!() }",
    ] {
        assert!(command_errors::check_domain(source).is_err(), "{source}");
    }
}
