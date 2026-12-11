//! 恢复从哪里读快照：备份目标文件夹，或画师把备份文件夹手动压成的 ZIP（降级兼容，见
//! [`ZippedBackupFolder`]）。恢复流程只经 [`SnapshotSource`] 读取，两种来源共用同一套核对、
//! 暂存、发布与回退。

use super::package::BackupPackage;
use super::restoring::{RestoreControl, RestoreSelection};
use super::zipped::ZippedBackupFolder;
use super::*;

/// 恢复读取快照的接缝。条目名只用来查找，写到哪里由恢复流程决定。
pub(super) trait SnapshotSource {
    /// 读得了清单的完整快照；列不出来源时当成没有快照。
    fn manifests(&self) -> Result<Vec<Manifest>, BackupError>;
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
    fn manifests(&self) -> Result<Vec<Manifest>, BackupError> {
        if let Some(id) = &self.selected_snapshot {
            return self.manifest(id).map(|manifest| vec![manifest]);
        }
        let root = self.root()?;
        Ok(complete_manifests(&root)
            .into_iter()
            .map(|(_, m)| m)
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
        if !dir.is_dir() {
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
        if self.selected_snapshot.is_some() && manifest.id != snapshot_id {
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
        Ok(self.snapshot_dir(snapshot_id)?.join(lib.database_path()))
    }

    fn snapshot_file(&self, snapshot_id: &str, rel: &str, limit: u64) -> std::io::Result<Vec<u8>> {
        let path = self
            .snapshot_dir(snapshot_id)
            .map_err(std::io::Error::other)?
            .join(rel);
        if fs::metadata(&path)?.len() > limit {
            return Err(too_large());
        }
        fs::read(path)
    }

    fn has_original(&self, file: &OriginalFile) -> bool {
        self.root()
            .is_ok_and(|root| self.stored(&root, &file.sha256).is_file())
    }

    fn fetch_original(&self, file: &OriginalFile, target: &Path) -> std::io::Result<()> {
        let root = self.root().map_err(std::io::Error::other)?;
        fs::copy(self.stored(&root, &file.sha256), target).map(|_| ())
    }
}

impl BackupTarget {
    fn snapshot_dir(&self, snapshot_id: &str) -> Result<PathBuf, BackupError> {
        Ok(self.root()?.join(SNAPSHOTS).join(snapshot_id))
    }

    /// 最新的完整快照；没有完整快照时是 [`BackupError::UnknownSnapshot`]。
    pub fn latest_snapshot(&self) -> Result<SnapshotSummary, BackupError> {
        self.snapshots()?
            .into_iter()
            .next()
            .ok_or(BackupError::UnknownSnapshot)
    }

    /// 备份目标里的完整快照，新的在前。
    pub fn snapshots(&self) -> Result<Vec<SnapshotSummary>, BackupError> {
        summaries(self)
    }
}

impl ManifestLibrary {
    /// 数据库快照在快照目录里的相对位置。
    pub(super) fn database_path(&self) -> PathBuf {
        Path::new("libraries")
            .join(&self.id)
            .join(&self.database_key)
    }
}

// 不上界面：读取失败的诊断原文，界面使用错误代码
pub(super) fn too_large() -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, "文件超出上限")
}

/// 来源里的完整快照，新的在前。
fn summaries(source: &dyn SnapshotSource) -> Result<Vec<SnapshotSummary>, BackupError> {
    let mut out: Vec<SnapshotSummary> = source.manifests()?.iter().map(summary).collect();
    out.sort_by_key(|s| std::cmp::Reverse(s.created_at.unix_ms));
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

    /// 来源里的完整快照，新的在前。
    pub fn snapshots(&self) -> Result<Vec<SnapshotSummary>, BackupError> {
        summaries(self.inner())
    }

    /// 与 [`BackupTarget::restore`] 相同，从这个来源的快照 `snapshot_id` 恢复。
    pub fn restore(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
    ) -> Result<RestoreReport, BackupError> {
        restoring::restore_from(
            self.inner(),
            snapshot_id,
            into,
            groups,
            at,
            None,
            None,
            &[],
            RestoreControl::unattended(),
        )
    }

    /// 与 [`BackupTarget::restore_with_catalog`] 相同，从这个来源的快照 `snapshot_id` 恢复。
    pub fn restore_with_catalog(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
        catalog: &crate::tag_catalog::CatalogInspection,
        existing: &[String],
    ) -> Result<RestoreReport, BackupError> {
        restoring::restore_from(
            self.inner(),
            snapshot_id,
            into,
            groups,
            at,
            Some(catalog),
            None,
            existing,
            RestoreControl::unattended(),
        )
    }

    /// 只恢复 `selection` 选中的图库与参考组（见 [`RestoreSelection`]），其余同
    /// [`BackupSource::restore_with_catalog`]。画师改的名字与 `existing`（本机已登记的图库名）或
    /// 这次的其他图库重名时整次不做（[`BackupError::LibraryNameTaken`]）。
    #[allow(clippy::too_many_arguments)]
    pub fn restore_selected(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
        catalog: Option<&crate::tag_catalog::CatalogInspection>,
        selection: &RestoreSelection,
        existing: &[String],
    ) -> Result<RestoreReport, BackupError> {
        restoring::restore_from(
            self.inner(),
            snapshot_id,
            into,
            groups,
            at,
            catalog,
            Some(selection),
            existing,
            RestoreControl::unattended(),
        )
    }

    /// 恢复快照 `snapshot_id`：`selection` 为 `None` 时恢复整个快照（同
    /// [`BackupSource::restore_with_catalog`]），否则同 [`BackupSource::restore_selected`]。
    /// `control` 报告原图写了多少，画师取消时撤回这次写下的一切，以 [`BackupError::Cancelled`] 结束。
    #[allow(clippy::too_many_arguments)]
    pub fn restore_with(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
        catalog: Option<&crate::tag_catalog::CatalogInspection>,
        selection: Option<&RestoreSelection>,
        existing: &[String],
        control: RestoreControl,
    ) -> Result<RestoreReport, BackupError> {
        restoring::restore_from(
            self.inner(),
            snapshot_id,
            into,
            groups,
            at,
            catalog,
            selection,
            existing,
            control,
        )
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
    /// 恢复出的图库（现在的身份与名称）。
    pub libraries: Vec<ScopeItem>,
    /// 恢复出的参考组（现在的身份与名称）。
    pub groups: Vec<ScopeItem>,
}

impl RestoredCopies {
    pub fn is_empty(&self) -> bool {
        self.libraries.is_empty() && self.groups.is_empty()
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
    RestoredCopies { libraries, groups }
}
