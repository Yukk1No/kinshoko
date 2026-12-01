use kinshoko_core::CommandError;

// Build scripts get no test harness, so build.rs is compiled here to run its command guard tests;
// that loads command_registry.rs a second time.
#[cfg(test)]
#[allow(
    clippy::duplicate_mod,
    reason = "build.rs is compiled here to unit-test its command guard"
)]
#[path = "../build.rs"]
mod command_guard;

async fn run<T: Send + 'static>(action: impl FnOnce() -> T + Send + 'static) -> tauri::Result<T> {
    tauri::async_runtime::spawn_blocking(action).await
}

/// Run blocking command work off the async executor and report worker failures as command errors.
pub(crate) async fn blocking<T: Send + 'static>(
    action: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    run(action).await.map_err(CommandError::system)?
}

/// Project worker failures at the application shell's command boundary.
pub(crate) async fn command<T: Send + 'static>(
    action: impl FnOnce() -> Result<T, crate::command_error::CommandError> + Send + 'static,
) -> Result<T, crate::command_error::CommandError> {
    run(action)
        .await
        .map_err(crate::command_error::CommandError::system)?
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    fn collect_rs_files(dir: &Path, files: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).expect("read src directory") {
            let path = entry.expect("read src directory entry").path();
            if path.is_dir() {
                collect_rs_files(&path, files);
            } else if path.extension().is_some_and(|extension| extension == "rs") {
                files.push(path);
            }
        }
    }

    fn panicked<E: serde::Serialize + std::fmt::Display>(error: E) {
        let text = error.to_string();
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "code": "system", "detail": text })
        );
    }

    /// A worker that panics is reported as a system error whose detail is its log text (#866).
    #[test]
    fn a_panicking_worker_is_a_system_error() {
        let shared = tauri::async_runtime::block_on(super::blocking(|| -> Result<(), _> {
            panic!("worker failed")
        }));
        panicked(shared.unwrap_err());
        let shell = tauri::async_runtime::block_on(super::command(|| -> Result<(), _> {
            panic!("worker failed")
        }));
        panicked(shell.unwrap_err());
    }

    #[test]
    fn spawn_blocking_stays_out_of_commands() {
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let src = manifest.join("src");
        let mut files = Vec::new();
        collect_rs_files(&src, &mut files);
        files.sort();
        assert!(!files.is_empty());

        let allowed = [
            "src/blocking.rs",
            "src/lib.rs",
            "src/library.rs",
            "src/library/access.rs",
            "src/desktop/mod.rs",
        ];
        let offenders = files
            .into_iter()
            .filter(|path| {
                fs::read_to_string(path)
                    .expect("read Rust source")
                    .contains("spawn_blocking")
            })
            .map(|path| {
                path.strip_prefix(&manifest)
                    .expect("source under manifest directory")
                    .to_string_lossy()
                    .replace('\\', "/")
            })
            .filter(|path| !allowed.contains(&path.as_str()))
            .collect::<Vec<_>>();

        assert!(
            offenders.is_empty(),
            "spawn_blocking may appear only in the non-command allowlist: {allowed:?}; offenders: {offenders:?}"
        );
    }
}
