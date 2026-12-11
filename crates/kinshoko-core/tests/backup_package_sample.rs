//! 用真实样本量一次备份包的往返：包多大、导出与恢复各用多久、导出时临时空间最多占多少。
//! 默认不跑；把样本（备份文件夹或手动压成 ZIP 的备份文件夹）的位置放进环境变量后手动运行：
//!
//! ```text
//! KINSHOKO_BACKUP_SAMPLE=D:\Downloads\03_kinshoko-backup.zip \
//!   cargo nextest run -p kinshoko-core --test integration --run-ignored only backup_package_sample
//! ```
//!
//! 工作目录在系统临时目录下，结束时整个删掉；样本只读。

#[path = "support/restore.rs"]
mod restore_support;
use restore_support::fresh_catalog;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

use kinshoko_core::RegisteredLibrary;
use kinshoko_core::backup::{
    BackupSource, BackupSources, PackageExport, RestoreRequest, ScopeSelection, Stamp,
    compute_scope, export_backup_package,
};
use kinshoko_core::package::VolumeLimits;
use kinshoko_core::reference_groups::ReferenceGroups;

fn dir_bytes(path: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_bytes(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

/// 在 `work` 运行期间每 200 ms 量一次 `dir` 的大小，返回最大值。
fn peak_while<T>(dir: &Path, work: impl FnOnce() -> T) -> (T, u64) {
    let stop = Arc::new(AtomicBool::new(false));
    let peak = Arc::new(AtomicU64::new(0));
    let watcher = {
        let (stop, peak, dir) = (stop.clone(), peak.clone(), dir.to_path_buf());
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                peak.fetch_max(dir_bytes(&dir), Ordering::Relaxed);
                std::thread::sleep(Duration::from_millis(200));
            }
        })
    };
    let out = work();
    stop.store(true, Ordering::Relaxed);
    watcher.join().unwrap();
    peak.fetch_max(dir_bytes(dir), Ordering::Relaxed);
    (out, peak.load(Ordering::Relaxed))
}

fn mib(bytes: u64) -> String {
    format!("{:.1} MiB", bytes as f64 / 1024.0 / 1024.0)
}

fn now() -> Stamp {
    Stamp::new(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64,
        480,
    )
}

#[test]
#[ignore = "needs KINSHOKO_BACKUP_SAMPLE; measures a real-sized round trip"]
fn backup_package_sample_round_trip() {
    let sample =
        PathBuf::from(std::env::var("KINSHOKO_BACKUP_SAMPLE").expect("KINSHOKO_BACKUP_SAMPLE"));
    let work = tempfile::Builder::new()
        .prefix("kinshoko-package-sample-")
        .tempdir()
        .unwrap();

    // 1. 先把样本恢复成本机图库，当作导出的来源。
    let source = BackupSource::open(&sample).unwrap();
    let snapshot = source.snapshots().unwrap().remove(0);
    let libraries_dir = work.path().join("libraries");
    std::fs::create_dir_all(&libraries_dir).unwrap();
    let groups = ReferenceGroups::open(&work.path().join("groups")).unwrap();
    let started = Instant::now();
    let seeded = source
        .restore(RestoreRequest::new(
            &snapshot.id,
            &libraries_dir,
            &groups,
            now(),
            &fresh_catalog(),
        ))
        .unwrap();
    eprintln!(
        "seed: {} libraries, {} groups, {} originals, {} on disk, {:?}",
        seeded.libraries.len(),
        seeded.groups.len(),
        seeded.check.originals.checked,
        mib(dir_bytes(&libraries_dir)),
        started.elapsed()
    );
    let registry: Vec<RegisteredLibrary> = seeded
        .libraries
        .iter()
        .map(|l| RegisteredLibrary {
            id: l.library.id.clone(),
            name: l.library.name.clone(),
            root: l.library.root.clone(),
        })
        .collect();

    // 2. 导出备份包；临时空间按输出目录里除成品外的大小量。
    let out_dir = work.path().join("out");
    std::fs::create_dir_all(&out_dir).unwrap();
    let package = out_dir.join("sample.ksk");
    let scope = compute_scope(&registry, &groups.list().unwrap(), &ScopeSelection::All);
    let sources = BackupSources {
        libraries: &registry,
        groups: &groups,
    };
    let started = Instant::now();
    let (report, export_peak) = peak_while(&out_dir, || {
        export_backup_package(
            &PackageExport {
                scope: &scope,
                sources: &sources,
                catalog: None,
                settings: None,
                at: now(),
                volume: VolumeLimits {
                    free_bytes: None,
                    max_file_size: None,
                },
            },
            &package,
            &|| false,
            &mut |_| {},
        )
        .unwrap()
    });
    let export_time = started.elapsed();
    eprintln!(
        "export: package {}, {} originals, {:?}, peak in output dir {}",
        mib(report.bytes),
        report.originals,
        export_time,
        mib(export_peak)
    );

    // 3. 从备份包恢复成独立副本。
    let restored_dir = work.path().join("restored");
    std::fs::create_dir_all(&restored_dir).unwrap();
    let restored_groups = ReferenceGroups::open(&work.path().join("restored-groups")).unwrap();
    let package_source = BackupSource::open(&package).unwrap();
    let started = Instant::now();
    let (restored, restore_peak) = peak_while(&restored_dir, || {
        package_source
            .restore(RestoreRequest::new(
                &report.snapshot_id,
                &restored_dir,
                &restored_groups,
                now(),
                &fresh_catalog(),
            ))
            .unwrap()
    });
    eprintln!(
        "restore: {} libraries, {} groups, {} originals checked, {:?}, peak in target dir {}",
        restored.libraries.len(),
        restored.groups.len(),
        restored.check.originals.checked,
        started.elapsed(),
        mib(restore_peak)
    );
    assert_eq!(restored.libraries.len(), seeded.libraries.len());
    assert_eq!(restored.groups.len(), seeded.groups.len());
    assert!(restored.check.originals.problems.is_empty());
    assert!(restored.check.curation.problems.is_empty());
    assert!(restored.check.groups.problems.is_empty());
}
