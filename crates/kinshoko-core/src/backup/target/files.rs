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

pub(super) fn remove_incomplete(snapshots: &Path) {
    if let Ok(entries) = fs::read_dir(snapshots) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().ends_with(INCOMPLETE) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// 读得了清单的完整快照；列不出目录时当成没有快照。
pub(super) fn complete_manifests(root: &Path) -> Vec<(PathBuf, Manifest)> {
    complete_snapshots(root)
        .map(|snapshots| snapshots.readable)
        .unwrap_or_default()
}

/// 备份目标里的全部完整快照目录。
pub(super) struct CompleteSnapshots {
    pub readable: Vec<(PathBuf, Manifest)>,
    /// 读不了清单的快照目录：确认不了它们引用哪些原文件。
    pub unreadable: Vec<PathBuf>,
}

/// 列出全部完整快照目录；列不全目录时出错，不当成没有快照。
pub(super) fn complete_snapshots(root: &Path) -> std::io::Result<CompleteSnapshots> {
    let mut snapshots = CompleteSnapshots {
        readable: Vec::new(),
        unreadable: Vec::new(),
    };
    for entry in fs::read_dir(root.join(SNAPSHOTS))? {
        let entry = entry?;
        if entry.file_name().to_string_lossy().ends_with(INCOMPLETE) {
            continue;
        }
        // 跟着目录链接走：恢复认链接过去的快照，这里也得读它的清单。
        match fs::metadata(entry.path()) {
            Ok(meta) if !meta.is_dir() => continue,
            Ok(_) => match read_manifest(&entry.path()) {
                Ok(m) => snapshots.readable.push((entry.path(), m)),
                Err(_) => snapshots.unreadable.push(entry.path()),
            },
            // 看不清是不是快照目录（比如链接指向的盘不在）：确认不了它引用哪些原文件。
            Err(_) => snapshots.unreadable.push(entry.path()),
        }
    }
    Ok(snapshots)
}

pub(super) fn read_manifest(dir: &Path) -> Result<Manifest, RestoreProblem> {
    let bytes = fs::read(dir.join(MANIFEST)).map_err(RestoreProblem::ManifestUnreadable)?;
    parse_manifest(&bytes)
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

pub(super) fn parse_manifest(bytes: &[u8]) -> Result<Manifest, RestoreProblem> {
    let m: Manifest = serde_json::from_slice(bytes).map_err(RestoreProblem::ManifestDamaged)?;
    if m.format != FORMAT {
        return Err(RestoreProblem::NotABackup);
    }
    if m.format_version > FORMAT_VERSION {
        return Err(RestoreProblem::NewerVersion(m.format_version));
    }
    if !valid_id(&m.id) {
        return Err(RestoreProblem::DatabaseKey);
    }
    for lib in &m.libraries {
        if !valid_id(&lib.id)
            || lib.database_key.as_os_str().is_empty()
            || !lib
                .database_key
                .components()
                .all(|p| matches!(p, std::path::Component::Normal(_)))
            || !valid_sha256(&lib.database_sha256)
            || !lib.originals.iter().all(|f| valid_sha256(&f.sha256))
        {
            return Err(RestoreProblem::DatabaseKey);
        }
    }
    for group in &m.groups {
        if !valid_id(&group.id)
            || !valid_sha256(&group.sha256)
            || !group
                .captures
                .iter()
                .all(|c| valid_capture_file(&c.file) && valid_sha256(&c.sha256))
        {
            return Err(RestoreProblem::DatabaseKey);
        }
    }
    Ok(m)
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
    format!(
        "{}-{}",
        at.local_datetime().strftime("%Y%m%d-%H%M%S"),
        &tail[..6]
    )
}

pub(super) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub(super) fn valid_capture_file(name: &str) -> bool {
    name.strip_suffix(".png").is_some_and(valid_id)
}

pub(super) fn valid_sha256(sha: &str) -> bool {
    sha.len() == 64
        && sha
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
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
