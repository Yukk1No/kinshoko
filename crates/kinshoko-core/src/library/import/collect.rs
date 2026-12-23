//! 导入的第一步：把所选的文件与文件夹展开成要逐项准备的文件。
use super::*;

/// 与 collect 相同的 Eagle 识别边界，预检只读取目录，不提前登记或刷新来源。
pub(in crate::library) fn contains_eagle(source: &ImportSource) -> bool {
    fn contains(path: &Path, ancestry: &mut Vec<PathBuf>) -> bool {
        if eagle::is_library(path) || eagle::is_item(path) {
            return true;
        }
        if !path.is_dir() || !enter(path, ancestry) {
            return false;
        }
        let found = std::fs::read_dir(path).is_ok_and(|entries| {
            entries
                .flatten()
                .any(|entry| contains(&entry.path(), ancestry))
        });
        ancestry.pop();
        found
    }
    source
        .paths
        .iter()
        .any(|path| contains(path, &mut Vec::new()))
}

/// 进入文件夹前查它是否已在正在展开的这条路径上：目录链接（符号链接、Windows 目录联接）
/// 指回上层时不再进入，免得一层层绕回同一批文件。可以进入时记下它，离开时由调用方弹出。
fn enter(dir: &Path, ancestry: &mut Vec<PathBuf>) -> bool {
    let identity = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    if ancestry.contains(&identity) {
        return false;
    }
    ancestry.push(identity);
    true
}

/// 展开文件夹（含子文件夹，按名称排序）。读不了的位置记为读取失败；指回上层文件夹的目录链接跳过。
pub(super) fn collect(
    inner: &Inner,
    path: &Path,
    files: &mut Vec<PathBuf>,
    report: &mut ImportReport,
) {
    walk(inner, path, files, report, &mut Vec::new());
}

fn walk(
    inner: &Inner,
    path: &Path,
    files: &mut Vec<PathBuf>,
    report: &mut ImportReport,
    ancestry: &mut Vec<PathBuf>,
) {
    if let Some(layout) = crate::backup::layout_containing(path) {
        // 备份里的原图按哈希存放，当散图导入会丢掉文件夹、备注与回收站，只能经恢复还原。
        report.items.push(ImportItem {
            path: layout.to_path_buf(),
            outcome: ImportOutcome::read_failed(ImportItemError::BackupFolder),
        });
        return;
    }
    if eagle::is_library(path) {
        match eagle::collect(inner, path) {
            Ok(collected) => {
                report.from_eagle = true;
                files.extend(collected.items);
                report.eagle_missing += collected.missing;
            }
            Err(eagle::CollectError::Relocation(proposal)) => {
                report.eagle_relocations.push(proposal);
            }
            Err(eagle::CollectError::Failed(reason)) => report.items.push(ImportItem {
                path: path.to_path_buf(),
                outcome: ImportOutcome::read_failed(reason),
            }),
        }
        return;
    }
    if eagle::is_item(path) {
        report.from_eagle = true;
        files.push(path.to_path_buf());
        return;
    }
    match std::fs::metadata(path) {
        Err(e) => read_failed(path, report, ImportItemError::source_read(e)),
        Ok(meta) if meta.is_dir() => {
            walk_directory(inner, path, files, report, ancestry);
        }
        Ok(_) => files.push(path.to_path_buf()),
    }
}

fn read_failed(path: &Path, report: &mut ImportReport, reason: ImportItemError) {
    report.items.push(ImportItem {
        path: path.to_path_buf(),
        outcome: ImportOutcome::read_failed(reason),
    });
}

fn walk_directory(
    inner: &Inner,
    path: &Path,
    files: &mut Vec<PathBuf>,
    report: &mut ImportReport,
    ancestry: &mut Vec<PathBuf>,
) {
    if !enter(path, ancestry) {
        return;
    }
    match std::fs::read_dir(path) {
        Err(e) => read_failed(path, report, ImportItemError::source_read(e)),
        Ok(entries) => {
            let mut children: Vec<PathBuf> =
                entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
            children.sort();
            for child in children {
                walk(inner, &child, files, report, ancestry);
            }
        }
    }
    ancestry.pop();
}

#[cfg(test)]
#[test]
fn a_folder_removed_after_metadata_reports_its_missing_source() {
    let dir = tempfile::tempdir().unwrap();
    let library = super::super::Library::create(&dir.path().join("library"), "Library").unwrap();
    let path = dir.path().join("selected");
    std::fs::create_dir(&path).unwrap();
    assert!(std::fs::metadata(&path).unwrap().is_dir());
    std::fs::remove_dir(&path).unwrap();

    let mut report = ImportReport::default();
    walk_directory(
        &library.inner,
        &path,
        &mut Vec::new(),
        &mut report,
        &mut Vec::new(),
    );
    let [item] = report.items.as_slice() else {
        panic!("expected one rejected folder: {report:?}");
    };
    assert_eq!(item.path, path);
    let ImportOutcome::ReadFailed { reason } = &item.outcome else {
        panic!("expected a read failure: {item:?}");
    };
    assert_eq!(
        serde_json::to_value(reason).unwrap(),
        serde_json::json!({ "code": "importSourceMissing" })
    );
}

const BATCH_BYTES: u64 = 32 * 1024 * 1024;
const BATCH_WAIT: Duration = Duration::from_millis(24);
const BATCH_HOLD: Duration = Duration::from_millis(250);

/// When a batch stops waiting for more prepared items.
#[derive(Clone, Copy)]
pub(super) struct BatchTiming {
    /// A pause this long between two prepared items ends the batch.
    pub(super) gap: Duration,
    /// The longest a batch waits after its first item, however steadily items arrive.
    pub(super) hold: Duration,
}

pub(super) const BATCH_TIMING: BatchTiming = BatchTiming {
    gap: BATCH_WAIT,
    hold: BATCH_HOLD,
};

/// Where a batch gets its prepared items, together with the clock its pauses are judged on.
/// The two belong together: a batch ends when nothing arrives within a span of that clock.
pub(super) trait PreparedFeed {
    fn now(&self) -> Instant;

    /// The next prepared item with its position, waiting at most `within`, or for as long as it
    /// takes when there is no limit. `None` means nothing arrived in time, or nothing will.
    fn next(&mut self, within: Option<Duration>) -> Option<(usize, Prepared)>;
}

/// The preparation workers, on the real clock.
impl PreparedFeed for &std::sync::mpsc::Receiver<(usize, Prepared)> {
    fn now(&self) -> Instant {
        Instant::now()
    }

    fn next(&mut self, within: Option<Duration>) -> Option<(usize, Prepared)> {
        match within {
            Some(within) => self.recv_timeout(within).ok(),
            None => self.recv().ok(),
        }
    }
}

/// Collect a contiguous prefix of ready inputs; out-of-order preparations wait for their turn.
/// The batch keeps growing while preparation keeps delivering, so a steady stream of staged
/// originals shares one pair of FULL commits instead of being cut a fixed time after its
/// first item.
pub(super) fn collect_batch(
    mut feed: impl PreparedFeed,
    waiting: &mut std::collections::BTreeMap<usize, Prepared>,
    committed: usize,
    total: usize,
    timing: BatchTiming,
) -> Vec<Prepared> {
    let mut batch = Vec::new();
    let mut bytes = 0_u64;
    let limit = if total <= IMMEDIATE_ITEMS {
        1
    } else {
        BATCH_ITEMS
    };
    let (mut started, mut arrived) = (feed.now(), feed.now());
    while batch.len() < limit && committed + batch.len() < total {
        let index = committed + batch.len();
        if let Some(item) = waiting.remove(&index) {
            let size = match &item {
                Prepared::Done(..) => 0,
                Prepared::Merge { record, .. } | Prepared::Staged { record, .. } => {
                    record.size as u64
                }
            };
            if !batch.is_empty() && bytes.saturating_add(size) > BATCH_BYTES {
                waiting.insert(index, item);
                break;
            }
            if batch.is_empty() {
                started = feed.now();
            }
            bytes = bytes.saturating_add(size);
            batch.push(item);
            if feed.now().duration_since(started) >= timing.hold || bytes >= BATCH_BYTES {
                break;
            }
        } else {
            let next = if batch.is_empty() {
                feed.next(None)
            } else {
                let gap = timing.gap.checked_sub(feed.now().duration_since(arrived));
                let hold = timing.hold.checked_sub(feed.now().duration_since(started));
                let Some(left) = gap.zip(hold).map(|(gap, hold)| gap.min(hold)) else {
                    break;
                };
                feed.next(Some(left))
            };
            let Some((index, item)) = next else {
                break;
            };
            arrived = feed.now();
            waiting.insert(index, item);
        }
    }
    batch
}
