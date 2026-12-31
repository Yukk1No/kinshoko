//! 打开截图历史的两个阶段，以及读不懂的索引怎么处理。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::Path;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use super::{
    CaptureHistory, FORMAT_VERSION, HistoryError, INDEX_FILE, Stored, UNDO_WINDOW,
    UNREADABLE_INDEX_FILE,
};

/// `history.json` 的内容。
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Index {
    pub(super) format_version: u32,
    pub(super) entries: Vec<Stored>,
    /// 索引丢失或读不懂时目录里已有的截图文件（id）：不知道它们是否还有主人，清理孤儿时跳过。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) preserved: Vec<String>,
}

impl CaptureHistory {
    /// 打开 `dir` 下的截图历史；没有时新建。没有要恢复的钉图时用它：两个阶段一次做完。
    pub fn open(dir: &Path) -> Result<CaptureHistory, HistoryError> {
        let mut history = Self::open_restoring(dir)?;
        history.finish_restore()?;
        Ok(history)
    }

    /// 启动的第一阶段：读可信索引，保留全部条目（包括待判的已删除条目），不清理任何文件。
    /// 桌面钉图恢复、登记好仍被钉着的截图之后调用 [`Self::finish_restore`]。
    pub fn open_restoring(dir: &Path) -> Result<CaptureHistory, HistoryError> {
        fs::create_dir_all(dir)?;
        let index = Self::read_index(dir)?;
        let mut history = CaptureHistory {
            dir: dir.to_path_buf(),
            entries: index.entries,
            preserved: index.preserved,
            pins: HashMap::new(),
            leases: HashMap::new(),
            collecting: HashMap::new(),
            undo: None,
            revision: 0,
            entry_revisions: HashMap::new(),
            restoring: true,
            clock: Box::new(Instant::now),
            undo_window: UNDO_WINDOW,
        };
        for stored in &history.entries {
            history.entry_revisions.insert(stored.id.clone(), 0);
        }
        Ok(history)
    }

    /// 读索引，并区分四种情形：
    /// - 新目录（没有索引也没有截图文件）、可读且版本认识的索引：可信；
    /// - 索引丢了但目录里有截图、索引读不懂或版本不认识：从空历史开始，把已有的截图记为
    ///   [`Index::preserved`]，并把读不懂的索引按字节留作证据。之后写下的新索引带着这份名单，
    ///   下次正常启动也不会把它们当孤儿删掉。
    fn read_index(dir: &Path) -> Result<Index, HistoryError> {
        let path = dir.join(INDEX_FILE);
        let bytes = match fs::read(&path) {
            Ok(bytes) => Some(bytes),
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        if let Some(bytes) = &bytes
            && let Ok(index) = serde_json::from_slice::<Index>(bytes)
            && index.format_version == FORMAT_VERSION
            && {
                let mut ids = HashSet::new();
                index.entries.iter().all(|entry| ids.insert(&entry.id))
            }
        {
            return Ok(index);
        }
        let mut preserved = Self::png_ids(dir);
        preserved.sort();
        if let Some(bytes) = bytes {
            let evidence = dir.join(UNREADABLE_INDEX_FILE);
            if !evidence.exists() {
                // 留不下证据也继续：截图文件已经记进 preserved，不会被清理。
                let _ = fs::write(evidence, bytes);
            }
            // 更早的证据里可能还有别的 id：它们的文件此刻都在 preserved 里了。
        } else if preserved.is_empty() {
            return Ok(Index {
                format_version: FORMAT_VERSION,
                ..Index::default()
            });
        }
        Ok(Index {
            format_version: FORMAT_VERSION,
            entries: Vec::new(),
            preserved,
        })
    }

    /// 目录根下的截图文件（不进子目录）。
    fn png_ids(dir: &Path) -> Vec<String> {
        let Ok(read) = fs::read_dir(dir) else {
            return Vec::new();
        };
        read.flatten()
            .filter(|file| file.file_type().is_ok_and(|t| t.is_file()))
            .filter_map(|file| {
                let name = file.file_name();
                let name = name.to_str()?;
                name.strip_suffix(".png").map(str::to_owned)
            })
            .collect()
    }

    /// 启动的第二阶段：钉图已恢复，按排名统一裁剪一次、写下索引，再清理上次运行留下的孤儿文件。
    /// 重复调用只做一次。返回条目是否有变化（调用方据此通知）。
    pub fn finish_restore(&mut self) -> Result<bool, HistoryError> {
        if !self.restoring {
            return Ok(false);
        }
        self.restoring = false;
        let before = self.revision;
        if let Err(error) = self.commit(self.entries.clone(), self.undo.clone()) {
            self.restoring = true;
            return Err(error);
        }
        self.remove_strays();
        super::thumbs::remove_thumb_strays(&self.dir, |id| {
            self.entries.iter().any(|stored| stored.id == id)
        });
        Ok(self.revision != before)
    }

    /// 删除索引里没有的截图文件和写到一半的临时文件（上次运行中断留下的）。
    /// 只看 `captures/` 根目录，不进子目录（派生图、参考组与移动事务都不在这里清）。
    fn remove_strays(&self) {
        let Ok(dir) = fs::read_dir(&self.dir) else {
            return;
        };
        for file in dir.flatten() {
            if !file.file_type().is_ok_and(|t| t.is_file()) {
                continue;
            }
            let name = file.file_name();
            let name = name.to_string_lossy();
            let stray = if let Some(id) = name.strip_suffix(".png") {
                !self.entries.iter().any(|s| s.id == id) && !self.preserved.iter().any(|p| p == id)
            } else {
                name.ends_with(".png.tmp") || name.ends_with(".json.tmp")
            };
            if stray {
                let _ = fs::remove_file(file.path());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incomplete_or_duplicate_index_preserves_capture_files() {
        let entry = serde_json::json!({
            "id": "a", "width": 1, "height": 1, "createdAt": 1
        });
        for index in [
            serde_json::json!({"formatVersion": FORMAT_VERSION}),
            serde_json::json!({"formatVersion": FORMAT_VERSION, "entries": [
                entry, {"deleted": true, "id": "a", "width": 1, "height": 1, "createdAt": 1}
            ]}),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("a.png");
            fs::write(&file, b"original").unwrap();
            let bytes = serde_json::to_vec(&index).unwrap();
            fs::write(dir.path().join(INDEX_FILE), &bytes).unwrap();
            let history = CaptureHistory::open(dir.path()).unwrap();
            assert!(file.exists());
            assert!(history.entries().is_empty());
            assert_eq!(
                fs::read(dir.path().join(UNREADABLE_INDEX_FILE)).unwrap(),
                bytes
            );
        }
    }

    #[test]
    fn failed_restore_can_retry_before_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let index = serde_json::json!({"formatVersion": FORMAT_VERSION, "entries": [
            {"deleted": true, "id": "a", "width": 1, "height": 1, "createdAt": 1}
        ]});
        fs::write(dir.path().join(INDEX_FILE), index.to_string()).unwrap();
        let blocker = dir.path().join("history.json.tmp");
        fs::create_dir(&blocker).unwrap();
        let stray = dir.path().join("stray.png");
        fs::write(&stray, b"original").unwrap();
        let mut history = CaptureHistory::open_restoring(dir.path()).unwrap();
        assert!(history.finish_restore().is_err());
        assert!(stray.exists());
        fs::remove_dir(blocker).unwrap();
        assert!(history.finish_restore().unwrap());
        assert!(!stray.exists());
        assert!(!history.finish_restore().unwrap());
    }
}
