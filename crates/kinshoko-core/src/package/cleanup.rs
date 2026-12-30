//! Cleanup of owned temporary files and inventoried staging directories.

use std::{
    collections::BTreeSet,
    fs, io,
    path::{Path, PathBuf},
    thread,
    time::Duration,
};

pub(crate) fn plain(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink() && (meta.is_file() || meta.is_dir())
}

/// Only remove inventoried entries, children first. Return false on a type
/// outside the allowed set so the caller can report a loss of ownership.
pub(crate) fn remove_entries(root: &Path, entries: &BTreeSet<PathBuf>) -> io::Result<bool> {
    for relative in entries.iter().rev() {
        let path = root.join(relative);
        let meta = fs::symlink_metadata(&path)?;
        if !plain(&meta) {
            return Ok(false);
        }
        if meta.is_dir() {
            fs::remove_dir(path)?;
        } else {
            fs::remove_file(path)?;
        }
    }
    Ok(true)
}

pub(crate) fn remove_temporary(site: &'static str, remove: impl FnMut() -> io::Result<()>) {
    if let Err(error) = retry_removal(remove, thread::sleep) {
        crate::diagnostics::warn(site, error);
    }
}

fn retry_removal(
    mut remove: impl FnMut() -> io::Result<()>,
    mut wait: impl FnMut(Duration),
) -> io::Result<()> {
    let mut result = remove();
    for delay_ms in [10, 20] {
        // Only Windows ERROR_SHARING_VIOLATION signals an open handle blocking deletion.
        if !cfg!(windows) || !matches!(&result, Err(error) if error.raw_os_error() == Some(32)) {
            break;
        }
        wait(Duration::from_millis(delay_ms));
        result = remove();
    }
    match result {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn a_temporary_sharing_violation_is_retried() {
        use std::fs::{self, OpenOptions};
        use std::os::windows::fs::OpenOptionsExt;

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ours.partial");
        fs::write(&path, b"synthetic").unwrap();
        let mut handle = Some(
            OpenOptions::new()
                .read(true)
                .share_mode(3)
                .open(&path)
                .unwrap(),
        );
        let mut waits = Vec::new();

        retry_removal(
            || fs::remove_file(&path),
            |delay| {
                waits.push(delay);
                drop(handle.take());
            },
        )
        .unwrap();

        assert_eq!(waits, [Duration::from_millis(10)]);
        assert!(!path.exists());
    }

    #[cfg(windows)]
    #[test]
    fn a_persistent_sharing_violation_stops_after_two_retries() {
        let mut attempts = 0;
        let mut waits = Vec::new();
        let error = retry_removal(
            || {
                attempts += 1;
                Err(io::Error::from_raw_os_error(32))
            },
            |delay| waits.push(delay),
        )
        .unwrap_err();

        assert_eq!(attempts, 3);
        assert_eq!(
            waits,
            [Duration::from_millis(10), Duration::from_millis(20)]
        );
        assert_eq!(error.raw_os_error(), Some(32));
    }

    #[test]
    fn missing_and_denied_paths_do_not_retry() {
        let no_wait = |_| panic!("unexpected cleanup delay");
        retry_removal(|| Err(io::ErrorKind::NotFound.into()), no_wait).unwrap();
        let error =
            retry_removal(|| Err(io::ErrorKind::PermissionDenied.into()), no_wait).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
    }
}
