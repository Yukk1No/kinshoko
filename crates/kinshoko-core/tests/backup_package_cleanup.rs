//! The cleanup and lock timing regressions each install a process-wide sink.

use super::{Device, VolumeLimits, completed_temporary_package, export_with};
use kinshoko_core::backup::BackupError;
use kinshoko_core::package::PackageError;
use std::path::PathBuf;

const CHILD: &str = "KINSHOKO_BACKUP_CLEANUP_CHILD";

pub(super) fn with_isolated_sink() {
    if std::env::var_os(CHILD).is_none() {
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "backup_package::late_cancellation_reports_cleanup_blocked_for_both_backup_temporary_paths",
                "--exact",
                "--nocapture",
            ])
            .env(CHILD, "1")
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        assert!(
            output.status.success() && stdout.contains("1 passed"),
            "isolated cleanup test: {}\n{stdout}\n{}",
            output.status,
            String::from_utf8_lossy(&output.stderr),
        );
        return;
    }
    use kinshoko_core::diagnostics::{Level, LogEvent, set_timing_sink};
    use std::cell::RefCell;
    use std::fs::{File, OpenOptions};
    use std::os::windows::fs::OpenOptionsExt;

    thread_local! {
        static WARNINGS: RefCell<Vec<&'static str>> = const { RefCell::new(Vec::new()) };
    }
    set_timing_sink(|event| {
        if let LogEvent::Problem {
            level: Level::Warn,
            site,
            ..
        } = event
        {
            WARNINGS.with_borrow_mut(|warnings| warnings.push(site));
        }
    });
    let device = Device::new();
    device.curate();
    let out = tempfile::tempdir().unwrap();
    let target = out.path().join("backup.ksk");
    let unrelated = out.path().join("someone-else.partial");
    std::fs::write(&target, b"previous backup").unwrap();
    std::fs::write(&unrelated, b"unrelated file").unwrap();
    let locks = RefCell::new(Vec::<(PathBuf, File)>::new());

    let result = export_with(&device, &target, VolumeLimits::default(), &|| {
        let Some(temp) = completed_temporary_package(out.path()) else {
            return false;
        };
        let work = std::fs::read_dir(out.path())
            .unwrap()
            .map(|entry| entry.unwrap())
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".kinshoko-export-")
            })
            .unwrap()
            .path();
        for path in [temp, work.join("manifest.json")] {
            // FILE_SHARE_READ | FILE_SHARE_WRITE, with no FILE_SHARE_DELETE.
            let handle = OpenOptions::new()
                .read(true)
                .share_mode(3)
                .open(&path)
                .unwrap();
            locks.borrow_mut().push((path, handle));
        }
        true
    });

    assert!(matches!(
        result,
        Err(BackupError::Package(PackageError::Cancelled))
    ));
    assert_eq!(std::fs::read(&target).unwrap(), b"previous backup");
    assert_eq!(std::fs::read(&unrelated).unwrap(), b"unrelated file");
    let locked_paths = locks.into_inner();
    assert_eq!(locked_paths.len(), 2);
    for (path, _handle) in &locked_paths {
        assert_eq!(
            std::fs::remove_file(path).unwrap_err().raw_os_error(),
            Some(32)
        );
    }
    drop(locked_paths);
    let mut warnings = WARNINGS.with_borrow_mut(std::mem::take);
    warnings.sort_unstable();
    assert_eq!(
        warnings,
        [
            "Backup snapshot directory cleanup failed",
            "Package temporary file cleanup failed"
        ]
    );
}
