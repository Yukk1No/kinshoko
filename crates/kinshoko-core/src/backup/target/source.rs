//! 恢复从哪里读快照：备份目标文件夹，或画师把备份文件夹手动压成的 ZIP（降级兼容，见
//! [`ZippedBackupFolder`]）。恢复流程只经 [`SnapshotSource`] 读取，两种来源共用同一套核对、
//! 暂存、发布与回退。

use super::package::BackupPackage;
use super::zipped::ZippedBackupFolder;
use super::*;

/// 恢复读取快照的接缝。条目名只用来查找，写到哪里由恢复流程决定。
pub(super) trait SnapshotSource {
    /// 来源里的完整快照，不管清单读不读得了；列不出来源时出错，不当成没有快照。
    fn snapshot_ids(&self) -> Result<Vec<String>, BackupError>;
    /// 要恢复的快照 `snapshot_id` 的清单。
    fn manifest(&self, snapshot_id: &str) -> Result<Manifest, BackupError>;
    /// 资料库 `lib` 的数据库快照在磁盘上的位置；不在磁盘上的来源先写进 `scratch`。
    fn database(
        &self,
        snapshot_id: &str,
        lib: &ManifestLibrary,
        scratch: &Path,
    ) -> Result<PathBuf, BackupError>;
    /// 快照里的文件，`rel` 是快照目录下的相对路径（`/` 分隔）；超过 `limit` 字节时出错。
    fn snapshot_file(&self, snapshot_id: &str, rel: &str, limit: u64) -> std::io::Result<Vec<u8>>;
    /// 原图区里有这份原文件；内容由写出后的哈希核对。
    fn has_original(&self, file: &OriginalFile) -> bool;
    /// 把原图区里的这份原文件写到 `target`。
    fn fetch_original(&self, file: &OriginalFile, target: &Path) -> std::io::Result<()>;
}

impl SnapshotSource for BackupTarget {
    fn snapshot_ids(&self) -> Result<Vec<String>, BackupError> {
        // 选中的就是这一天：读不了时直接说出原因，不列出来。
        if let Some(id) = &self.selected_snapshot {
            return self.manifest(id).map(|manifest| vec![manifest.id]);
        }
        let dirs = match snapshot_dirs(&self.root()?) {
            Ok(dirs) => dirs,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        Ok(dirs
            .iter()
            .filter_map(|dir| Some((dir, dir.file_name()?.to_string_lossy().into_owned())))
            // 名字不是快照身份、里面也没有清单的文件夹不是备份。
            .filter(|(dir, name)| valid_id(name) || dir.join(MANIFEST).exists())
            .map(|(_, name)| name)
            .collect())
    }

    fn manifest(&self, snapshot_id: &str) -> Result<Manifest, BackupError> {
        let root = self.root()?;
        if let Some(selected) = &self.selected_snapshot {
            if selected != snapshot_id {
                return Err(BackupError::UnknownSnapshot);
            }
            if !root.join(STORE).is_dir() {
                return Err(BackupError::BackupFolderRequired);
            }
        }
        let snapshots = root.join(SNAPSHOTS);
        if snapshot_id.ends_with(INCOMPLETE) {
            return Err(RestoreProblem::Unfinished.into());
        }
        if !valid_id(snapshot_id) {
            return Err(BackupError::UnknownSnapshot);
        }
        let dir = snapshots.join(snapshot_id);
        // 链接还在、指向的盘不在时也往下走，由读清单说出原因。
        if !dir.is_dir() && fs::symlink_metadata(&dir).is_err() {
            return if snapshots
                .join(format!("{snapshot_id}{INCOMPLETE}"))
                .is_dir()
            {
                Err(RestoreProblem::Unfinished.into())
            } else {
                Err(BackupError::UnknownSnapshot)
            };
        }
        let manifest = read_manifest(&dir)?;
        if manifest.id != snapshot_id {
            return Err(RestoreProblem::ManifestIdMismatch.into());
        }
        Ok(manifest)
    }

    fn database(
        &self,
        snapshot_id: &str,
        lib: &ManifestLibrary,
        _scratch: &Path,
    ) -> Result<PathBuf, BackupError> {
        Ok(self.snapshot_dir(snapshot_id)?.join(lib.database_path()?))
    }

    fn snapshot_file(&self, snapshot_id: &str, rel: &str, limit: u64) -> std::io::Result<Vec<u8>> {
        let rel_path = Path::new(rel);
        if rel.is_empty()
            || rel.contains('\\')
            || !rel_path
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
        {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        let path = self
            .snapshot_dir(snapshot_id)
            .map_err(std::io::Error::other)?
            .join(rel_path);
        if fs::metadata(&path)?.len() > limit {
            return Err(too_large());
        }
        fs::read(path)
    }

    fn has_original(&self, file: &OriginalFile) -> bool {
        self.root().is_ok_and(|root| {
            self.stored(&root, &file.sha256)
                .is_some_and(|path| path.is_file())
        })
    }

    fn fetch_original(&self, file: &OriginalFile, target: &Path) -> std::io::Result<()> {
        let root = self.root().map_err(std::io::Error::other)?;
        let stored = self
            .stored(&root, &file.sha256)
            .ok_or(std::io::ErrorKind::InvalidInput)?;
        fs::copy(stored, target).map(|_| ())
    }
}

impl BackupTarget {
    fn snapshot_dir(&self, snapshot_id: &str) -> Result<PathBuf, BackupError> {
        if !valid_id(snapshot_id) {
            return Err(BackupError::UnknownSnapshot);
        }
        Ok(self.root()?.join(SNAPSHOTS).join(snapshot_id))
    }

    /// 最新的完整快照；没有完整快照时是 [`BackupError::UnknownSnapshot`]。
    pub fn latest_snapshot(&self) -> Result<SnapshotSummary, BackupError> {
        self.snapshots()?
            .into_iter()
            .next()
            .ok_or(BackupError::UnknownSnapshot)
    }

    /// 备份目标里读得了的完整快照，新的在前。给画师挑日期用 [`BackupTarget::snapshot_list`]。
    pub fn snapshots(&self) -> Result<Vec<SnapshotSummary>, BackupError> {
        self.snapshot_list().map(|list| list.snapshots)
    }

    /// 备份目标里的全部日期，读不了的另列。
    pub fn snapshot_list(&self) -> Result<SnapshotList, BackupError> {
        list(self)
    }
}

// 不上界面：读取失败的诊断原文，界面使用错误代码
pub(super) fn too_large() -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, "文件超出上限")
}

/// 来源里的全部日期，新的在前；读不了的不跳过，连同原因另列。
fn list(source: &dyn SnapshotSource) -> Result<SnapshotList, BackupError> {
    let mut out = SnapshotList {
        snapshots: Vec::new(),
        unreadable: Vec::new(),
    };
    for id in source.snapshot_ids()? {
        // 文件夹改过名，不再是快照身份：清单读得了也对不上。
        let manifest = if valid_id(&id) {
            source.manifest(&id)
        } else {
            Err(RestoreProblem::ManifestIdMismatch.into())
        };
        match manifest {
            Ok(manifest) => out.snapshots.push(summary(&manifest)),
            Err(error) => out.unreadable.push(UnreadableSnapshot::new(id, error)),
        }
    }
    out.snapshots
        .sort_by_key(|s| std::cmp::Reverse(s.created_at.unix_ms));
    out.unreadable.sort_by(|a, b| b.id.cmp(&a.id));
    Ok(out)
}

pub(super) fn summary(m: &Manifest) -> SnapshotSummary {
    SnapshotSummary {
        libraries: m
            .libraries
            .iter()
            .map(|l| ScopeItem {
                id: l.id.clone(),
                name: l.name.clone(),
            })
            .collect(),
        groups: m
            .groups
            .iter()
            .map(|g| ScopeItem {
                id: g.id.clone(),
                name: g.name.clone(),
            })
            .collect(),
        skipped: m.skipped.clone(),
        created_at: m.created_at,
        id: m.id.clone(),
    }
}

/// 画师选来恢复的备份：备份目标文件夹（或其中的位置）、备份包，或手动压成 ZIP 的备份文件夹。
pub enum BackupSource {
    Folder(BackupTarget),
    Package(Box<BackupPackage>),
    Zipped(ZippedBackupFolder),
}

impl BackupSource {
    /// 按内容认出 `path` 是哪种备份；文件按 ZIP 读，不看扩展名。不是备份时是
    /// [`RestoreProblem::NotABackup`]。选择日期文件夹时只读取该日期，原图区仍从上级备份读取。
    /// 有根清单的单文件包只按包读：版本更新或类型不对时就此报错，不再当成手动压缩的备份文件夹去猜。
    pub fn open(path: &Path) -> Result<BackupSource, BackupError> {
        if path.is_dir() {
            let Some(dir) = target_of(path) else {
                return Err(if has_snapshot_manifest(path) {
                    BackupError::BackupFolderRequired
                } else {
                    RestoreProblem::NotABackup.into()
                });
            };
            let mut target = BackupTarget::new(&dir);
            if let Some(name) = selected_snapshot_name(path, &dir) {
                let id = name.to_str().ok_or(BackupError::UnknownSnapshot)?;
                target.selected_snapshot = Some(id.to_owned());
            }
            return Ok(BackupSource::Folder(target));
        }
        match BackupPackage::open(path) {
            Ok(package) => return Ok(BackupSource::Package(Box::new(package))),
            Err(BackupError::Package(crate::package::PackageError::NotAPackage)) => {}
            Err(error) => return Err(error),
        }
        ZippedBackupFolder::open(path).map(BackupSource::Zipped)
    }

    fn inner(&self) -> &dyn SnapshotSource {
        match self {
            BackupSource::Folder(target) => target,
            BackupSource::Package(package) => package.as_ref(),
            BackupSource::Zipped(zipped) => zipped,
        }
    }

    /// 来源里读得了的完整快照，新的在前。给画师挑日期用 [`BackupSource::snapshot_list`]。
    pub fn snapshots(&self) -> Result<Vec<SnapshotSummary>, BackupError> {
        self.snapshot_list().map(|list| list.snapshots)
    }

    /// 来源里的全部日期，读不了的另列。
    pub fn snapshot_list(&self) -> Result<SnapshotList, BackupError> {
        list(self.inner())
    }

    /// 从这个来源的快照恢复出独立的资料库与参考组，这是恢复唯一的入口：资料库放在 `into` 下（新的资料库
    /// 身份，记下恢复来源），参考组恢复成 `groups` 里的新参考组并连接恢复出的库；不覆盖现有的任何
    /// 资料库与参考组。写入前拿 `catalog` 核对快照里的标签定义；画师改的名字与 `existing` 或这次的
    /// 其他图库重名时整次不做（[`BackupError::LibraryNameTaken`]）。恢复后自动运行往返检查。
    /// `control` 报告原图写了多少，画师取消时撤回这次写下的一切，以 [`BackupError::Cancelled`] 结束。
    /// 返回 `Ok` 时内容已核对，不会再撤回。恢复出的资料库由调用方登记到本设备，再用
    /// [`crate::backup::settle_restores`] 销账；没销账的留在 [`crate::backup::pending_restores`] 里，
    /// 补登记时不用再读备份。
    pub fn restore(&self, request: RestoreRequest) -> Result<RestoredBatch, BackupError> {
        restoring::restore_from(self.inner(), request)
    }
}

fn selected_snapshot_name<'a>(path: &'a Path, target: &Path) -> Option<&'a OsStr> {
    let mut components = path.strip_prefix(target).ok()?.components();
    let layout = components.next()?.as_os_str();
    let snapshots = components.next()?.as_os_str();
    if !layout_name_is(layout, ROOT) || !layout_name_is(snapshots, SNAPSHOTS) {
        return None;
    }
    components.next().map(|name| name.as_os_str())
}

/// 本设备上已经从恢复点 `snapshot_id` 恢复出的副本。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoredCopies {
    /// 已登记、可以打开的图库。
    pub libraries: Vec<ScopeItem>,
    /// 读得出但尚未登记的副本，加入列表后才能打开。
    pub waiting: Vec<UnregisteredRestore>,
    /// 恢复出的参考组（现在的身份与名称）。
    pub groups: Vec<ScopeItem>,
}

impl RestoredCopies {
    pub fn is_empty(&self) -> bool {
        self.libraries.is_empty() && self.groups.is_empty() && self.waiting.is_empty()
    }

    pub fn include_waiting(&mut self, mut waiting: Vec<UnregisteredRestore>, snapshot_id: &str) {
        waiting.retain_mut(|batch| {
            batch.libraries.retain(|l| {
                !self.libraries.iter().any(|copy| copy.id == l.id)
                    && Library::restore_provenance_at(&l.root, &l.id)
                        .is_ok_and(|p| p.iter().any(|p| p.backup_id == snapshot_id))
            });
            !batch.libraries.is_empty()
        });
        self.waiting = waiting;
    }
}

/// 找出本设备上已经从恢复点 `snapshot_id` 恢复出的图库与参考组：按图库记下的恢复来源与参考组的
/// `restoredFrom`。读不了的图库或参考组跳过（没插的盘不算重复）。
pub fn restored_copies(
    libraries: &[crate::RegisteredLibrary],
    groups: &ReferenceGroups,
    snapshot_id: &str,
) -> RestoredCopies {
    let libraries = libraries
        .iter()
        .filter(|reg| {
            Library::restore_provenance_at(&reg.root, &reg.id)
                .is_ok_and(|p| p.iter().any(|p| p.backup_id == snapshot_id))
        })
        .map(|reg| ScopeItem {
            id: reg.id.clone(),
            name: reg.name.clone(),
        })
        .collect();
    let groups = groups
        .list()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|summary| groups.get(&summary.id).ok())
        .filter(|g| {
            g.restored_from
                .as_ref()
                .is_some_and(|from| from.backup_id == snapshot_id)
        })
        .map(|g| ScopeItem {
            id: g.id.clone(),
            name: g.name.clone(),
        })
        .collect();
    RestoredCopies {
        libraries,
        groups,
        waiting: Vec::new(),
    }
}
