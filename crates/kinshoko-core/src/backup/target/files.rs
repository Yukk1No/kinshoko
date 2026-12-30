//! 备份目标里的文件：原图库、快照目录与清单。

use super::*;

/// 备份目标的原文件区里已有这份原文件，且大小与哈希都和记录相符。
pub(super) fn holds(stored: &Path, file: &OriginalFile) -> bool {
    fs::metadata(stored).is_ok_and(|m| m.len() == file.size)
        && library::hash_file(stored).is_ok_and(|got| got == file.sha256)
}

/// 原图没能复制进备份目标的原文件区。
#[derive(Debug)]
pub(crate) enum StoreProblem {
    /// 原图内容与资料库记录不符。
    Changed,
    /// 读不到原图。
    Unreadable(std::io::Error),
    /// 写不进备份目标。
    Target(BackupError),
}

// 不上界面：备份分项的诊断原文，界面使用错误代码
impl std::fmt::Display for StoreProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Changed => {
                f.write_str("原图内容与资料库记录不符（可能被外部改动），这次备份不完整")
            }
            Self::Unreadable(e) => write!(f, "读不到原图：{e}"),
            Self::Target(e) => e.fmt(f),
        }
    }
}

/// 复制进备份目标的原文件区：先写临时文件、核对哈希、落盘，再改名。
pub(super) fn store(source: &Path, target: &Path, sha: &str) -> Result<(), StoreProblem> {
    let write = |e| StoreProblem::Target(BackupError::TargetWrite(e));
    let dir = target.parent().expect("原文件区有上级目录");
    fs::create_dir_all(dir).map_err(write)?;
    let tmp = dir.join(format!(".{sha}.tmp-{}", uuid::Uuid::new_v4().simple()));
    let result = match library::copy_hashed(source, &tmp) {
        Ok(got) if got == sha => fs::rename(&tmp, target).map_err(write),
        Ok(_) => Err(StoreProblem::Changed),
        Err(library::CopyError::Read(e)) => Err(StoreProblem::Unreadable(e)),
        Err(library::CopyError::Write(e)) => Err(write(e)),
    };
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

// DirEntry::metadata and symlink_metadata describe the link itself. Windows
// junctions and other reparse points are not necessarily symbolic links.
pub(super) fn plain(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0
    }
    #[cfg(not(windows))]
    {
        !meta.is_symlink()
    }
}

pub(super) fn plain_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && plain(&m))
}

/// Older versions allowed restoring into a snapshot. Even a genuine snapshot
/// can contain someone else's files. Never recursively remove a mixed tree.
pub(super) fn managed_snapshot_tree(dir: &Path) -> bool {
    fn all(dir: &Path, known: impl Fn(&Path, &str, bool) -> bool) -> bool {
        fs::read_dir(dir).is_ok_and(|mut entries| {
            entries.all(|entry| {
                let Ok(entry) = entry else { return false };
                let Ok(meta) = entry.metadata() else {
                    return false;
                };
                plain(&meta)
                    && (meta.is_dir() || meta.is_file())
                    && entry
                        .file_name()
                        .to_str()
                        .is_some_and(|name| known(&entry.path(), name, meta.is_dir()))
            })
        })
    }

    // Recognize the v1 database filename only. Leave future layouts untouched.
    let database_key = legacy_database_key();
    let owned_id = |id: &str| id.len() == 32 && lowercase_hex(id);
    plain_dir(dir)
        && all(dir, |path, name, directory| match (name, directory) {
            (MANIFEST, false) => true,
            ("libraries", true) => all(path, |lib, id, directory| {
                directory
                    && owned_id(id)
                    && all(lib, |_, name, directory| {
                        !directory && Path::new(name) == database_key
                    })
            }),
            ("groups", true) => all(path, |group, name, directory| {
                if directory {
                    name.strip_suffix(".captures").is_some_and(owned_id)
                        && all(group, |_, file, directory| {
                            !directory && reference_groups::valid_capture_file(file)
                        })
                } else {
                    name.strip_suffix(".json").is_some_and(owned_id)
                }
            }),
            _ => false,
        })
}

pub(super) fn remove_incomplete(root: &Path) {
    let snapshots = root.join(SNAPSHOTS);
    if !plain_dir(root) || !plain_dir(&snapshots) {
        return;
    }
    if let Ok(entries) = fs::read_dir(snapshots) {
        for entry in entries.flatten() {
            if entry
                .file_name()
                .to_str()
                .and_then(|name| name.strip_suffix(INCOMPLETE))
                .is_some_and(managed_snapshot_id)
                && managed_snapshot_tree(&entry.path())
            {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// 备份目标里的全部完整快照目录；列不全时出错，不当成没有快照。
pub(super) fn snapshot_dirs(root: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut dirs = Vec::new();
    for entry in fs::read_dir(root.join(SNAPSHOTS))? {
        let entry = entry?;
        if entry.file_name().to_string_lossy().ends_with(INCOMPLETE) {
            continue;
        }
        // 跟着目录链接走：恢复认链接过去的快照。看不清是不是目录（比如链接指向的盘不在）也算上。
        if fs::metadata(entry.path()).is_ok_and(|meta| !meta.is_dir()) {
            continue;
        }
        dirs.push(entry.path());
    }
    Ok(dirs)
}

/// 备份目标里的全部完整快照目录。
pub(super) struct CompleteSnapshots {
    pub readable: Vec<(PathBuf, Manifest)>,
    /// 清单读不了，或其中有一项的记录坏了的快照目录：确认不了它们引用哪些原文件。
    pub unreadable: Vec<PathBuf>,
}

/// 读出全部完整快照的清单；列不全目录时出错，不当成没有快照。
pub(super) fn complete_snapshots(root: &Path) -> std::io::Result<CompleteSnapshots> {
    let mut snapshots = CompleteSnapshots {
        readable: Vec::new(),
        unreadable: Vec::new(),
    };
    for dir in snapshot_dirs(root)? {
        match read_manifest(&dir).and_then(|m| m.check_records().map(|()| m)) {
            Ok(m) => snapshots.readable.push((dir, m)),
            Err(_) => snapshots.unreadable.push(dir),
        }
    }
    Ok(snapshots)
}

pub(super) fn read_manifest(dir: &Path) -> Result<Manifest, RestoreProblem> {
    let bytes = fs::read(dir.join(MANIFEST)).map_err(RestoreProblem::ManifestUnreadable)?;
    let id = dir
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or(RestoreProblem::ManifestIdMismatch)?;
    parse_dated_manifest(&bytes, id)
}

/// 日期由目录名或 ZIP 条目指定。放错日期的清单不能用来判断哪些原图可以删除。
pub(super) fn parse_dated_manifest(bytes: &[u8], id: &str) -> Result<Manifest, RestoreProblem> {
    let manifest = parse_manifest(bytes)?;
    if manifest.id != id {
        return Err(RestoreProblem::ManifestIdMismatch);
    }
    Ok(manifest)
}

/// 单独搬走的日期文件夹也能靠清单认出，恢复时会提示选完整备份。
pub(super) fn has_snapshot_manifest(dir: &Path) -> bool {
    #[derive(Deserialize)]
    struct Header {
        format: String,
    }

    fs::File::open(dir.join(MANIFEST))
        .ok()
        .and_then(|file| serde_json::from_reader::<_, Header>(std::io::BufReader::new(file)).ok())
        .is_some_and(|header| header.format == FORMAT)
}

/// 读出清单，核对它整个是不是这个版本能读的备份。各个图库与参考组的记录由
/// [`Manifest::check_records`] 核对：恢复只核对选中的部分，一项坏了不挡住其余的。
pub(super) fn parse_manifest(bytes: &[u8]) -> Result<Manifest, RestoreProblem> {
    let m: Manifest = serde_json::from_slice(bytes).map_err(RestoreProblem::ManifestDamaged)?;
    if m.format != FORMAT {
        return Err(RestoreProblem::NotABackup);
    }
    if m.format_version > FORMAT_VERSION {
        return Err(RestoreProblem::NewerVersion(m.format_version));
    }
    if !valid_id(&m.id) {
        return Err(RestoreProblem::ManifestIdMismatch);
    }
    Ok(m)
}

impl Manifest {
    /// 清单里每个图库与参考组的记录都能用；有坏的就说出是哪一项。
    pub(super) fn check_records(&self) -> Result<(), RestoreProblem> {
        for lib in &self.libraries {
            lib.database_path()?;
            if !valid_sha256(&lib.database_sha256) {
                return Err(lib.mismatch());
            }
            if let Some(file) = lib.originals.iter().find(|f| !valid_sha256(&f.sha256)) {
                return Err(lib.original_missing(file));
            }
        }
        self.groups.iter().try_for_each(ManifestGroup::check_record)
    }

    /// 参考组 `group` 引用的图库 `library_id` 在清单里的记录。写备份时，参考组引用的图库要么在
    /// 范围里，要么写明没覆盖；范围里的要么有记录，要么写明跳过了。写明没备份时为 `None`；此外
    /// 对不上的是记录坏了：范围里有它时按名称认出身份坏了的那项记录，认不出就说出是哪一项。
    pub(super) fn group_library(
        &self,
        group: &ManifestGroup,
        library_id: &str,
    ) -> Result<Option<&ManifestLibrary>, RestoreProblem> {
        if let Some(lib) = self.libraries.iter().find(|l| l.id == library_id) {
            return Ok(Some(lib));
        }
        let uncovered = self.scope.uncovered.iter().any(|u| {
            matches!(u, Uncovered::Library { group: g, library_id: id, .. }
                if g.id == group.id && id == library_id)
        });
        if uncovered || self.skipped.iter().any(|s| s.library.id == library_id) {
            return Ok(None);
        }
        let Some(item) = self.scope.libraries.iter().find(|l| l.id == library_id) else {
            return Err(RestoreProblem::GroupMismatch {
                name: group.name.clone(),
            });
        };
        self.libraries
            .iter()
            .find(|l| l.name == item.name && !self.scope.libraries.iter().any(|s| s.id == l.id))
            .map(Some)
            .ok_or_else(|| RestoreProblem::LibraryMismatch {
                name: item.name.clone(),
            })
    }
}

impl ManifestLibrary {
    pub(super) fn mismatch(&self) -> RestoreProblem {
        RestoreProblem::LibraryMismatch {
            name: self.name.clone(),
        }
    }

    pub(super) fn original_missing(&self, file: &OriginalFile) -> RestoreProblem {
        RestoreProblem::OriginalMissing {
            name: self.name.clone(),
            file: file.key.clone(),
        }
    }

    /// 数据库快照在快照目录里的相对位置；记录的身份或文件键会跳出快照目录时出错。
    pub(super) fn database_path(&self) -> Result<PathBuf, RestoreProblem> {
        let key = &self.database_key;
        if !valid_id(&self.id)
            || key.as_os_str().is_empty()
            || !key
                .components()
                .all(|p| matches!(p, std::path::Component::Normal(_)))
        {
            return Err(self.mismatch());
        }
        Ok(Path::new("libraries").join(&self.id).join(key))
    }
}

pub(in crate::backup) fn write_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut f = fs::File::create(path)?;
    f.write_all(bytes)?;
    f.sync_all()
}

pub(super) fn sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub(super) fn snapshot_id(at: Stamp) -> String {
    let tail = uuid::Uuid::new_v4().simple().to_string();
    format!("{}-{}", snapshot_prefix(at), &tail[..6])
}

fn snapshot_prefix(at: Stamp) -> String {
    at.local_datetime().strftime("%Y%m%d-%H%M%S").to_string()
}

/// Only names produced by snapshot_id are candidates for recursive removal.
pub(super) fn managed_snapshot_id(id: &str) -> bool {
    let Some((stamp, tail)) = id.rsplit_once('-') else {
        return false;
    };
    tail.len() == 6
        && lowercase_hex(tail)
        && snapshot_time(id).is_some_and(|at| snapshot_prefix(at) == stamp)
}

/// [`snapshot_id`] 写进目录名的本地日期与时间。
pub(super) fn snapshot_time(id: &str) -> Option<Stamp> {
    let (date, rest) = id.split_once('-')?;
    let (time, _) = rest.split_once('-')?;
    let local = jiff::civil::DateTime::strptime("%Y%m%d-%H%M%S", format!("{date}-{time}")).ok()?;
    let at = jiff::tz::Offset::UTC.to_timestamp(local).ok()?;
    Some(Stamp::new(at.as_millisecond(), 0))
}

pub(super) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub(super) fn valid_sha256(sha: &str) -> bool {
    sha.len() == 64 && lowercase_hex(sha)
}

pub(super) fn lowercase_hex(sha: &str) -> bool {
    sha.bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// 压缩包里原图区的条目名，与 [`BackupTarget::stored`] 的布局一致；`sha` 不是 SHA-256 时没有。
pub(super) fn original_entry(sha: &str) -> Option<String> {
    valid_sha256(sha).then(|| format!("{STORE}/{}/{sha}", &sha[..2]))
}

/// Reject both a path inside the backup and an alias into it. The requested
/// directory may not exist yet, so resolve the nearest existing ancestor.
pub(super) fn check_restore_destination(into: &Path) -> Result<(), BackupError> {
    let absolute = std::path::absolute(into)?;
    if layout_containing(&absolute).is_some() {
        return Err(BackupError::RestoreIntoBackup);
    }
    for ancestor in absolute.ancestors() {
        match fs::canonicalize(ancestor) {
            Ok(path) if layout_containing(&path).is_some() => {
                return Err(BackupError::RestoreIntoBackup);
            }
            Ok(_) => break,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

/// Reserve the planned destination (see [`super::names`]) by creating its namesake in the batch's
/// staging directory. The name was planned free; if something took it since, stop rather than
/// quietly picking another name.
pub(super) fn reserve_library_dir(
    into: &Path,
    staging: &Path,
    folder: &str,
) -> Result<(PathBuf, PathBuf), BackupError> {
    let dest = into.join(folder);
    let taken = || BackupError::Library(crate::library::Error::NotEmpty(dest.clone()));
    if dest.try_exists()? {
        return Err(taken());
    }
    let stage = staging.join(folder);
    // Let the filesystem detect aliases (including Unicode case) within this batch.
    match fs::create_dir(&stage) {
        Ok(()) => Ok((dest, stage)),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Err(taken()),
        Err(error) => Err(error.into()),
    }
}
