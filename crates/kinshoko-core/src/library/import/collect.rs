//! 导入的第一步：把所选的文件与文件夹展开成要逐项准备的文件。
use super::*;

/// Probe and collection always walk independently, including after confirmation.
pub(in crate::library) fn contains_eagle(source: &ImportSource) -> bool {
    source
        .paths
        .iter()
        .any(|path| Scan::Probe.walk(path, &mut Vec::new()))
}

pub(super) fn collect(
    inner: &Inner,
    destination: &SaveDestination,
    paths: &[PathBuf],
    files: &mut Vec<PathBuf>,
    report: &mut ImportReport,
) {
    let mut scan = Scan::Collect(inner, destination, files, report);
    let mut validated = false;
    for path in paths {
        // Ordinary inputs only stage private files. Check the on-disk identity once
        // here, before every Eagle registration below, and again at publication.
        let check = if validated {
            save::validate_prepared
        } else {
            save::validate
        };
        if let Err(error) = check(inner, destination) {
            scan.reject(
                path,
                ImportOutcome::read_failed(ImportItemError::TargetUnavailable(error)),
            );
            continue;
        }
        validated = true;
        scan.walk(path, &mut Vec::new());
    }
}

enum Scan<'a> {
    Probe,
    Collect(
        &'a Inner,
        &'a SaveDestination,
        &'a mut Vec<PathBuf>,
        &'a mut ImportReport,
    ),
}

impl Scan<'_> {
    fn reject(&mut self, path: &Path, outcome: ImportOutcome) {
        if let Self::Collect(.., report) = self {
            report.items.push(ImportItem {
                path: path.to_owned(),
                outcome,
            });
        }
    }

    fn read_error(&mut self, path: &Path, error: std::io::Error) {
        let reason = ImportItemError::source_read(error);
        self.reject(path, ImportOutcome::read_failed(reason));
    }

    /// Only a probe stops early. Collection isolates each failure and continues.
    fn walk(&mut self, path: &Path, ancestry: &mut Vec<PathBuf>) -> bool {
        // Backup originals must be restored with their metadata.
        if let Some(layout) = crate::backup::layout_containing(path) {
            self.reject(
                layout,
                ImportOutcome::read_failed(ImportItemError::BackupFolder),
            );
            return false;
        }
        match std::fs::metadata(path) {
            Err(e) => {
                self.read_error(path, e);
                return false;
            }
            Ok(meta) if !meta.is_dir() => {
                if let Self::Collect(.., files, _) = self {
                    files.push(path.to_owned());
                }
                return false;
            }
            Ok(_) => {}
        }
        if eagle::is_library(path) {
            let Self::Collect(inner, destination, files, report) = self else {
                return true;
            };
            if let Err(error) = save::validate(inner, destination) {
                self.reject(
                    path,
                    ImportOutcome::read_failed(ImportItemError::TargetUnavailable(error)),
                );
                return false;
            }
            match eagle::collect(inner, path) {
                Ok(collected) => {
                    report.from_eagle = true;
                    files.extend(collected.items);
                    report.eagle_missing += collected.missing;
                }
                Err(eagle::CollectError::Relocation(proposal)) => {
                    report.eagle_relocations.push(proposal)
                }
                Err(eagle::CollectError::Failed(reason)) => {
                    self.reject(path, ImportOutcome::read_failed(reason))
                }
            }
        } else if eagle::is_item(path) {
            let Self::Collect(.., files, report) = self else {
                return true;
            };
            report.from_eagle = true;
            files.push(path.to_owned());
        } else {
            return self.directory(path, ancestry);
        }
        false
    }

    fn directory(&mut self, path: &Path, ancestry: &mut Vec<PathBuf>) -> bool {
        // Only block links back to ancestors, never a sibling or a later selection.
        let identity = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
        if ancestry.contains(&identity) {
            return false;
        }
        let entries = match std::fs::read_dir(path) {
            Ok(entries) => entries,
            Err(e) => {
                self.read_error(path, e);
                return false;
            }
        };
        ancestry.push(identity);
        let found = self.children(path, entries.map(|e| e.map(|e| e.path())), ancestry);
        ancestry.pop();
        found
    }

    /// 枚举到一半失败（例如移动硬盘断开）时，已列出的照常收，并给这个文件夹记一条读取失败。
    fn children(
        &mut self,
        path: &Path,
        mut entries: impl Iterator<Item = std::io::Result<PathBuf>>,
        ancestry: &mut Vec<PathBuf>,
    ) -> bool {
        if matches!(self, Self::Probe) {
            return entries.any(|child| child.is_ok_and(|child| self.walk(&child, ancestry)));
        }
        let mut sorted = Vec::new();
        let mut failure = None;
        for entry in entries {
            match entry {
                Ok(child) => sorted.push(child),
                Err(error) => {
                    failure.get_or_insert(error);
                }
            }
        }
        sorted.sort();
        let found = sorted.iter().any(|child| self.walk(child, ancestry));
        if let Some(error) = failure {
            self.read_error(path, error);
        }
        found
    }
}

#[cfg(all(test, unix))]
#[test]
fn probe_and_collection_skip_ancestor_links_but_revisit_siblings_after_changes() {
    use std::fs;
    use std::os::unix::fs::symlink;

    let dir = tempfile::tempdir().unwrap();
    let library = super::super::Library::create(&dir.path().join("library"), "Library").unwrap();
    let root = dir.path().join("selected");
    let images = root.join("images");
    fs::create_dir_all(&images).unwrap();
    symlink(&root, images.join("loop")).unwrap();
    let source = ImportSource {
        paths: vec![root.clone()],
    };
    assert!(!source.contains_eagle());
    fs::create_dir(images.join("new.info")).unwrap();
    assert!(source.contains_eagle());

    fs::remove_dir(images.join("new.info")).unwrap();
    fs::write(images.join("new.png"), []).unwrap();
    symlink(&images, root.join("alias")).unwrap();
    let mut files = Vec::new();
    let mut report = ImportReport::default();
    collect(
        &library.inner,
        &originals::untracked(&library.inner, None).destination,
        &source.paths,
        &mut files,
        &mut report,
    );
    assert_eq!(files, [root.join("alias/new.png"), images.join("new.png")]);
    assert!(!report.from_eagle);
    assert!(report.items.is_empty());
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
    Scan::Collect(
        &library.inner,
        &originals::untracked(&library.inner, None).destination,
        &mut Vec::new(),
        &mut report,
    )
    .directory(&path, &mut Vec::new());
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
                Prepared::Merge(record, ..) | Prepared::Staged(record, ..) => record.size as u64,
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

#[cfg(test)]
#[test]
fn a_listing_that_breaks_midway_keeps_its_images_and_reports_the_folder() {
    let dir = tempfile::tempdir().unwrap();
    let library = super::super::Library::create(&dir.path().join("library"), "Library").unwrap();
    let images = ["a.png", "b.png"].map(|name| dir.path().join(name));
    for image in &images {
        std::fs::write(image, []).unwrap();
    }
    let mut files = Vec::new();
    let mut report = ImportReport::default();
    let broken = || Err(std::io::Error::from(std::io::ErrorKind::NotConnected));
    let listing = [
        Ok(images[0].clone()),
        broken(),
        Ok(images[1].clone()),
        broken(),
    ];
    Scan::Collect(
        &library.inner,
        &originals::untracked(&library.inner, None).destination,
        &mut files,
        &mut report,
    )
    .children(dir.path(), listing.into_iter(), &mut Vec::new());
    assert_eq!(files, images);
    let [item] = report.items.as_slice() else {
        panic!("one failure per folder: {}", report.items.len());
    };
    assert_eq!(item.path, dir.path());
}
