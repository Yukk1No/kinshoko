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

#[cfg(test)]
static BLOCKING_ACTIONS: std::sync::Mutex<Vec<&'static str>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn record_blocking_action(name: &'static str) {
    BLOCKING_ACTIONS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .push(name);
}

#[cfg(test)]
pub(crate) fn blocking_actions_for_test() -> Vec<&'static str> {
    BLOCKING_ACTIONS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

/// Run blocking command work off the async executor; a worker failure is a system error.
pub(crate) async fn command<T: Send + 'static>(
    action: impl FnOnce() -> Result<T, crate::command_error::CommandError> + Send + 'static,
) -> Result<T, crate::command_error::CommandError> {
    run(move || {
        #[cfg(test)]
        record_blocking_action(std::any::type_name_of_val(&action));
        action()
    })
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

    #[test]
    fn command_runs_on_a_blocking_worker() {
        let caller = std::thread::current().id();
        let worker = tauri::async_runtime::block_on(super::command(|| {
            Ok::<_, crate::command_error::CommandError>(std::thread::current().id())
        }))
        .unwrap();
        assert_ne!(caller, worker);
    }

    /// A worker that panics is reported as a system error whose detail is its log text (#866).
    #[test]
    fn a_panicking_worker_is_a_system_error() {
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
