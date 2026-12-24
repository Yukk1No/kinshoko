//! 画师把备份文件夹手动压成的 ZIP：降级兼容的读取来源，容忍“先压缩再拖进来”这种误操作。
//! 它不是备份或导出格式，Kinshoko 不写这种文件。
//!
//! 按条目内容认，不看文件名：找 `…/snapshots/<快照 id>/manifest.json`，且清单格式是
//! `kinshoko.backup`；它前面的部分当外层文件夹（可能没有，可能改过名）。恢复时直接从 ZIP
//! 流式读到恢复暂存，不先整包解压。条目名只用来查找，从不当写出路径。

use super::source::{SnapshotSource, too_large};
use super::*;
use crate::package::{Exactly, buffer};
use std::io::{BufReader, Read};
use std::sync::{Mutex, MutexGuard};

/// 清单的上限；认备份时只读这么多。
pub(super) const MANIFEST_LIMIT: u64 = 64 << 20;

type Archive = zip::ZipArchive<BufReader<fs::File>>;

/// 手动压成 ZIP 的备份文件夹（`kinshoko-backup/` 的内容，外层文件夹可有可无）。
pub struct ZippedBackupFolder {
    archive: Mutex<Archive>,
    /// 外层文件夹下的相对路径（`/` 分隔）→ 条目序号。
    entries: HashMap<String, usize>,
    /// `snapshots/` 下的文件夹名，包括里面什么都没有的。
    dates: BTreeSet<String>,
}

/// `path` 是手动压成 ZIP 的备份文件夹。读不了或不是备份时为 `false`，不报错。
pub fn is_zipped_backup_folder(path: &Path) -> bool {
    path.is_file() && starts_like_zip(path) && ZippedBackupFolder::open(path).is_ok()
}

/// 先看文件头，图片等别的文件不必当 ZIP 解析。
fn starts_like_zip(path: &Path) -> bool {
    let mut head = [0u8; 4];
    fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .is_ok_and(|()| head == *b"PK\x03\x04" || head == *b"PK\x05\x06")
}

fn not_a_backup() -> BackupError {
    RestoreProblem::NotABackup.into()
}

fn zip_error(error: zip::result::ZipError) -> std::io::Error {
    match error {
        zip::result::ZipError::Io(error) => error,
        error => std::io::Error::new(std::io::ErrorKind::InvalidData, error),
    }
}

/// 条目名里的快照清单：返回外层文件夹（可能为空）与快照 id。
fn manifest_entry(name: &str) -> Option<(&str, &str)> {
    let rest = name.strip_suffix(MANIFEST)?.strip_suffix('/')?;
    let (rest, id) = rest.rsplit_once('/')?;
    let prefix = match rest.rsplit_once('/') {
        Some((prefix, last)) if last == SNAPSHOTS => prefix,
        None if rest == SNAPSHOTS => "",
        _ => return None,
    };
    valid_id(id).then_some((prefix, id))
}

/// `snapshots/` 下的条目（文件夹自己的，或它里面的）在哪个文件夹。
fn date_folder(rel: &str) -> Option<&str> {
    let rest = rel.strip_prefix(SNAPSHOTS)?.strip_prefix('/')?;
    let (date, _) = rest.split_once('/')?;
    (!date.is_empty()).then_some(date)
}

impl ZippedBackupFolder {
    /// 打开并认出 ZIP 里的备份；不是 ZIP 或里面没有 Kinshoko 备份时是
    /// [`RestoreProblem::NotABackup`]。
    pub fn open(path: &Path) -> Result<ZippedBackupFolder, BackupError> {
        let archive = zip::ZipArchive::new(BufReader::new(fs::File::open(path)?))
            .map_err(|_| not_a_backup())?;
        let names: Vec<String> = (0..archive.len())
            .map(|i| {
                archive
                    .name_for_index(i)
                    .unwrap_or_default()
                    .replace('\\', "/")
            })
            .collect();
        let mut prefixes: Vec<&str> = names
            .iter()
            .filter_map(|n| manifest_entry(n).map(|(prefix, _)| prefix))
            .collect();
        prefixes.sort_by_key(|p| (p.len(), *p));
        prefixes.dedup();
        let mut zipped = ZippedBackupFolder {
            archive: Mutex::new(archive),
            entries: HashMap::new(),
            dates: BTreeSet::new(),
        };
        // 一个 ZIP 里有几份备份时用外层最浅的那份。
        for prefix in prefixes {
            zipped.entries.clear();
            zipped.dates.clear();
            for (i, name) in names.iter().enumerate() {
                let rel = if prefix.is_empty() {
                    Some(name.as_str())
                } else {
                    name.strip_prefix(prefix).and_then(|r| r.strip_prefix('/'))
                };
                let Some(rel) = rel else { continue };
                if let Some(date) = date_folder(rel) {
                    zipped.dates.insert(date.to_string());
                }
                // 以 `/` 结尾的是文件夹自己的条目，没有内容。
                if !rel.ends_with('/') {
                    zipped.entries.insert(rel.to_string(), i);
                }
            }
            if zipped.ids().any(|id| zipped.marked_as_backup(&id)) {
                return Ok(zipped);
            }
        }
        Err(not_a_backup())
    }

    fn lock(&self) -> MutexGuard<'_, Archive> {
        self.archive.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn ids(&self) -> impl Iterator<Item = String> + '_ {
        self.entries
            .keys()
            .filter_map(|rel| manifest_entry(rel).filter(|(p, _)| p.is_empty()))
            .map(|(_, id)| id.to_string())
    }

    /// 清单标着 `kinshoko.backup`；版本更新或其他字段损坏的也算认出，恢复时再说明。
    fn marked_as_backup(&self, id: &str) -> bool {
        #[derive(Deserialize)]
        struct Marker {
            format: String,
        }
        self.read(&format!("{SNAPSHOTS}/{id}/{MANIFEST}"), MANIFEST_LIMIT)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Marker>(&bytes).ok())
            .is_some_and(|m| m.format == FORMAT)
    }

    fn index(&self, rel: &str) -> std::io::Result<usize> {
        self.entries
            .get(rel)
            .copied()
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))
    }

    /// 读一个条目，超过 `limit` 字节时出错；内容与 CRC 不符时出错。
    fn read(&self, rel: &str, limit: u64) -> std::io::Result<Vec<u8>> {
        let index = self.index(rel)?;
        let mut archive = self.lock();
        let entry = archive.by_index(index).map_err(zip_error)?;
        let size = entry.size();
        if size > limit {
            return Err(too_large());
        }
        let mut out = buffer(size);
        Exactly::new(entry, size).read_to_end(&mut out)?;
        Ok(out)
    }

    /// 目录记下的条目字节数。
    fn size(&self, rel: &str) -> std::io::Result<u64> {
        let index = self.index(rel)?;
        let mut archive = self.lock();
        let entry = archive.by_index_raw(index).map_err(zip_error)?;
        Ok(entry.size())
    }

    /// 把一个条目流式写到 `target`，正好写记录的 `size` 字节，多出来或不够时出错；出错时删掉写了一半的文件。
    fn copy(&self, rel: &str, target: &Path, size: u64) -> std::io::Result<()> {
        let index = self.index(rel)?;
        let mut archive = self.lock();
        let entry = archive.by_index(index).map_err(zip_error)?;
        let mut out = fs::File::create(target)?;
        let result = std::io::copy(&mut Exactly::new(entry, size), &mut out);
        if result.is_err() {
            drop(out);
            let _ = fs::remove_file(target);
        }
        result.map(|_| ())
    }
}

impl SnapshotSource for ZippedBackupFolder {
    fn snapshot_ids(&self) -> Result<Vec<String>, BackupError> {
        Ok(self
            .dates
            .iter()
            .filter(|id| !id.ends_with(INCOMPLETE))
            .filter(|id| {
                valid_id(id)
                    || self
                        .entries
                        .contains_key(&format!("{SNAPSHOTS}/{id}/{MANIFEST}"))
            })
            .cloned()
            .collect())
    }

    fn manifest(&self, snapshot_id: &str) -> Result<Manifest, BackupError> {
        if snapshot_id.ends_with(INCOMPLETE) {
            return Err(RestoreProblem::Unfinished.into());
        }
        if !valid_id(snapshot_id) {
            return Err(BackupError::UnknownSnapshot);
        }
        if !self.dates.contains(snapshot_id) {
            return if self.dates.contains(&format!("{snapshot_id}{INCOMPLETE}")) {
                Err(RestoreProblem::Unfinished.into())
            } else {
                Err(BackupError::UnknownSnapshot)
            };
        }
        let rel = format!("{SNAPSHOTS}/{snapshot_id}/{MANIFEST}");
        let bytes = self
            .read(&rel, MANIFEST_LIMIT)
            .map_err(RestoreProblem::ManifestUnreadable)?;
        let manifest = parse_manifest(&bytes)?;
        if manifest.id != snapshot_id {
            return Err(RestoreProblem::ManifestIdMismatch.into());
        }
        Ok(manifest)
    }

    fn database(
        &self,
        snapshot_id: &str,
        lib: &ManifestLibrary,
        scratch: &Path,
    ) -> Result<PathBuf, BackupError> {
        let rel = lib.database_path()?;
        let target = scratch.join(&rel);
        fs::create_dir_all(target.parent().expect("数据库快照有上级目录"))?;
        let name = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/");
        let entry = format!("{SNAPSHOTS}/{snapshot_id}/{name}");
        lib.copy_database(self.size(&entry)?, |size| self.copy(&entry, &target, size))?;
        Ok(target)
    }

    fn snapshot_file(&self, snapshot_id: &str, rel: &str, limit: u64) -> std::io::Result<Vec<u8>> {
        self.read(&format!("{SNAPSHOTS}/{snapshot_id}/{rel}"), limit)
    }

    fn has_original(&self, file: &OriginalFile) -> bool {
        original_entry(&file.sha256).is_some_and(|name| self.entries.contains_key(&name))
    }

    fn fetch_original(&self, file: &OriginalFile, target: &Path) -> std::io::Result<()> {
        let name = original_entry(&file.sha256).ok_or(std::io::ErrorKind::InvalidInput)?;
        self.copy(&name, target, file.size)
    }
}

#[cfg(test)]
mod tests {
    use super::manifest_entry;

    #[test]
    fn manifest_entries_give_the_wrapper_folder_and_snapshot() {
        assert_eq!(
            manifest_entry("snapshots/20261209-134742-279b7d/manifest.json"),
            Some(("", "20261209-134742-279b7d"))
        );
        assert_eq!(
            manifest_entry("kinshoko-backup/snapshots/a-1/manifest.json"),
            Some(("kinshoko-backup", "a-1"))
        );
        assert_eq!(
            manifest_entry("盘/改了名/snapshots/a/manifest.json"),
            Some(("盘/改了名", "a"))
        );
        for no in [
            "snapshots/a.incomplete/manifest.json",
            "snapshots/manifest.json",
            "x/snapshot/a/manifest.json",
            "xsnapshots/a/manifest.json",
            "snapshots/a/b/manifest.json",
            "snapshots/../manifest.json",
        ] {
            assert_eq!(manifest_entry(no), None, "{no}");
        }
    }
}
