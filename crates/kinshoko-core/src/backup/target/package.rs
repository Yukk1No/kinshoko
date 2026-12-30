//! 备份包（ADR 0019、0020）：一个恢复点封进单文件包（[`crate::package`]），供画师本人防丢或
//! 换电脑。导出与自动备份共用快照步骤（先固定组引用，再在原文件租约下取库快照），原图从资料库
//! 直接流式写进包里，不先复制一份；恢复走同一条 [`SnapshotSource`] 接缝，与备份文件夹共用核对、
//! 暂存、发布与回退。
//!
//! ```text
//! manifest.json                          根清单：kind "backup"，必需能力 backup.snapshot.v1
//! snapshot/manifest.json                 快照清单，与备份文件夹里的同一格式（kinshoko.backup）
//! snapshot/libraries/<库 id>/<文件键>     数据库快照（Store）
//! snapshot/groups/<组 id>.json           参考组（Deflate）与 <组 id>.captures/ 组内截图（Store）
//! originals/<sha 前两位>/<sha>            原图，包内相同字节只写一次（Store）
//! settings/preferences.kinshoko-settings 可选段：偏好设置包，与单独导出的同一格式
//! ```
//!
//! 快照放在 `snapshot/` 下而不是 `snapshots/<id>/`：手动压缩备份文件夹的降级识别认不出它，备份包
//! 只经根清单读取，必需能力不认识时不会被当成旧备份绕过。

use super::source::{SnapshotSource, summary};
use super::*;
use crate::package::cleanup::remove_temporary;
use crate::package::{
    PackageError, PackageKind, PackageReader, PackageWriter, RootManifest, Section, VolumeLimits,
    WriteProgress,
};
use std::path::Component;

mod view;
pub use view::*;

/// 读快照段必需的能力；快照段的布局或语义不兼容地改动时换新名。
const FEATURE_SNAPSHOT: &str = "backup.snapshot.v1";
const SECTION_SNAPSHOT: &str = "snapshot";
const SECTION_SETTINGS: &str = "settings";
const SNAPSHOT_DIR: &str = "snapshot";
const SETTINGS_ENTRY: &str = "settings/preferences.kinshoko-settings";
/// 参考组与偏好设置的上限。
const SMALL_LIMIT: u64 = 64 << 20;
/// 快照清单的上限：它逐条列出原图，导出时超过就不写，免得写出读不回的包。
const MANIFEST_LIMIT: u64 = 1 << 30;
/// 每个条目在包里大约多占的字节（本地头、目录项、ZIP64 字段与名字）。
const ENTRY_OVERHEAD: u64 = 256;

/// 恢复时读快照文件 `rel` 的上限。数据库快照按记下的大小流式写出，没有上限；清单另外核对。
fn restore_limit(rel: &str) -> Option<u64> {
    let file = rel.strip_prefix("groups/")?;
    Some(if file.contains('/') {
        restoring::GROUP_FILE_LIMIT
    } else {
        SMALL_LIMIT
    })
}

/// 恢复时按上限 `limit` 读回的条目 `name`：超过时导出失败，不发布读不回的包。
fn check_readable(name: &str, size: u64, limit: u64) -> Result<(), BackupError> {
    if size <= limit {
        return Ok(());
    }
    Err(BackupError::TargetWrite(std::io::Error::other(format!(
        "{name} is {size} bytes, over the {limit}-byte limit a restore reads"
    ))))
}

/// 导出一个备份包要用的内容。
pub struct PackageExport<'a> {
    pub scope: &'a BackupScope,
    pub sources: &'a BackupSources<'a>,
    /// 当前的完整标签定义，补进各库的快照（与自动备份相同）。
    pub catalog: Option<&'a crate::tag_catalog::CatalogInspection>,
    /// 偏好设置包的字节（`.kinshoko-settings`），由应用壳在设置锁下取得；`None` 时不带偏好。
    pub settings: Option<&'a [u8]>,
    pub at: Stamp,
    /// 目标卷的剩余空间与单文件上限。
    pub volume: VolumeLimits,
}

/// 写完或失败时删掉快照的工作目录。
struct WorkDir(PathBuf);

impl Drop for WorkDir {
    fn drop(&mut self) {
        remove_temporary("Backup snapshot directory cleanup failed", || {
            fs::remove_dir_all(&self.0)
        });
    }
}

/// 把 `export` 写成备份包 `out`：开始前按估计核对剩余空间与单文件上限，然后取快照、把快照文件与
/// 原图写进同卷临时文件，写完重新打开核对，再改名为 `out`（替换同名文件）。原图写出时核对哈希，
/// `cancel()` 在块、文件边界和发布前检查。取消时保留同名旧包。临时文件与快照目录清理失败记入日志。
// 不上界面：分项问题同时保存诊断原文，界面使用 ErrorKind
pub fn export_backup_package(
    export: &PackageExport,
    out: &Path,
    cancel: &dyn Fn() -> bool,
    progress: &mut dyn FnMut(WriteProgress),
) -> Result<PackageExportReport, BackupError> {
    let dir = out
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let (package_bytes, scratch_bytes) = estimate(export)?;
    export.volume.check(package_bytes, scratch_bytes)?;

    let work = dir.join(format!(
        ".kinshoko-export-{}",
        uuid::Uuid::new_v4().simple()
    ));
    fs::create_dir(&work).map_err(BackupError::TargetWrite)?;
    let work = WorkDir(work);
    let id = snapshot_id(export.at);
    let mut manifest = Manifest {
        format: FORMAT.into(),
        format_version: FORMAT_VERSION,
        id: id.clone(),
        created_at: export.at,
        scope: export.scope.clone(),
        libraries: Vec::new(),
        groups: Vec::new(),
        skipped: Vec::new(),
    };
    let mut problems = Vec::new();
    let mut skipped = Vec::new();
    // 快照持有各库的原文件租约，写完原图才放。
    let snaps = Library::with_snapshot_cancel(cancel, || {
        prepare_snapshot(
            &work.0,
            export.scope,
            export.sources,
            export.catalog,
            &mut manifest,
            &mut problems,
            &mut skipped,
            true,
        )
    })?
    .ok_or(PackageError::Cancelled)??;
    if !problems.is_empty() {
        return Err(BackupError::Problems(problems));
    }
    for snap in &snaps {
        manifest.libraries.push(manifest_library(snap, &work.0)?);
    }
    let manifest_bytes = snapshot::manifest_bytes(&manifest, MANIFEST_LIMIT, serde_json::to_vec)?;
    check_readable("manifest.json", manifest_bytes.len() as u64, MANIFEST_LIMIT)?;
    write_synced(&work.0.join(MANIFEST), &manifest_bytes).map_err(BackupError::TargetWrite)?;

    let mut snapshot_files = Vec::new();
    list_files(&work.0, &work.0, &mut snapshot_files)?;
    let mut originals: Vec<(&library::Dependency, &str)> = Vec::new();
    let mut seen = BTreeSet::new();
    for snap in &snaps {
        for dep in &snap.originals {
            if seen.insert(dep.file.sha256.clone()) {
                originals.push((dep, &snap.library.name));
            }
        }
    }
    let total_bytes = snapshot_files.iter().map(|(_, size)| size).sum::<u64>()
        + originals.iter().map(|(d, _)| d.file.size).sum::<u64>()
        + export.settings.map_or(0, |s| s.len() as u64);
    let mut done_bytes = 0u64;
    progress(WriteProgress {
        done_bytes,
        total_bytes,
    });
    let check_cancel = || {
        if cancel() {
            return Err(PackageError::Cancelled);
        }
        Ok(())
    };
    let mut tick = |n: u64| -> Result<(), PackageError> {
        check_cancel()?;
        done_bytes += n;
        progress(WriteProgress {
            done_bytes,
            total_bytes,
        });
        Ok(())
    };

    if let Some(settings) = export.settings {
        check_readable(SETTINGS_ENTRY, settings.len() as u64, SMALL_LIMIT)?;
    }
    for (rel, size) in &snapshot_files {
        if let Some(limit) = restore_limit(rel) {
            check_readable(rel, *size, limit)?;
        }
    }
    let mut writer = PackageWriter::create(out)?;
    for (rel, size) in &snapshot_files {
        let name = format!("{SNAPSHOT_DIR}/{rel}");
        let path = work.0.join(rel);
        if rel.ends_with(".json") {
            writer.add_deflated(&name, &fs::read(&path)?)?;
            tick(*size)?;
        } else {
            writer.add_stored(&name, &mut fs::File::open(&path)?, *size, &mut tick)?;
        }
    }
    for (dep, library_name) in &originals {
        let original_problem = |cause: StoreProblem| {
            BackupError::Problems(vec![BackupProblem::caused_by(
                cause,
                |cause| ErrorKind::BackupOriginalProblem {
                    name: library_name.to_string(),
                    file: dep.file.key.clone(),
                    cause,
                },
                |why| format!("资料库“{library_name}”的原图 {}：{why}", dep.file.key),
            )])
        };
        let mut source = fs::File::open(&dep.source)
            .map_err(|e| original_problem(StoreProblem::Unreadable(e)))?;
        let entry = original_entry(&dep.file.sha256)
            .ok_or_else(|| original_problem(StoreProblem::Changed))?;
        let got = match writer.add_stored(&entry, &mut source, dep.file.size, &mut tick) {
            Ok(got) => got,
            Err(PackageError::Damaged(_)) => return Err(original_problem(StoreProblem::Changed)),
            Err(PackageError::Io(e)) => return Err(original_problem(StoreProblem::Unreadable(e))),
            Err(e) => return Err(e.into()),
        };
        if got != dep.file.sha256 {
            return Err(original_problem(StoreProblem::Changed));
        }
    }
    let mut sections = vec![Section {
        name: SECTION_SNAPSHOT.into(),
        required: true,
        entry: format!("{SNAPSHOT_DIR}/"),
        size: None,
        sha256: None,
    }];
    if let Some(settings) = export.settings {
        writer.add_deflated(SETTINGS_ENTRY, settings)?;
        tick(settings.len() as u64)?;
        sections.push(Section {
            name: SECTION_SETTINGS.into(),
            required: false,
            entry: SETTINGS_ENTRY.into(),
            size: Some(settings.len() as u64),
            sha256: Some(sha256(settings)),
        });
    }
    check_cancel()?;
    let root = RootManifest::new(
        PackageKind::Backup,
        export.at.unix_ms,
        export.at.offset_minutes,
        vec![FEATURE_SNAPSHOT.into()],
        sections,
    );
    let path = writer.publish_with_final_check(&root, check_cancel)?;
    let bytes = fs::metadata(&path)?.len();
    Ok(PackageExportReport {
        path,
        package_id: root.package_id,
        snapshot_id: id,
        bytes,
        uncovered: export.scope.uncovered.clone(),
        originals: originals.len() as u32,
        libraries: manifest
            .libraries
            .iter()
            .map(|l| ScopeItem {
                id: l.id.clone(),
                name: l.name.clone(),
            })
            .collect(),
        groups: manifest
            .groups
            .iter()
            .map(|g| ScopeItem {
                id: g.id.clone(),
                name: g.name.clone(),
            })
            .collect(),
        settings: export.settings.is_some(),
    })
}

/// 开始前的估计：包的字节数，以及写包期间同卷另需的临时空间（数据库快照与组内截图）。读不到的
/// 库在这里就拒绝，不先占用空间。
// 不上界面：分项问题同时保存诊断原文，界面使用 ErrorKind
fn estimate(export: &PackageExport) -> Result<(u64, u64), BackupError> {
    let mut package = 0u64;
    let mut scratch = 0u64;
    let mut entries = 2u64;
    let mut seen = BTreeSet::new();
    let mut problems = Vec::new();
    for item in &export.scope.libraries {
        let deps = registered(export.sources, item).and_then(|reg| {
            Library::dependencies_at(&reg.root, &reg.id).map_err(SourceProblem::Library)
        });
        let deps = match deps {
            Ok(deps) => deps,
            Err(reason) => {
                let text = format!("无法读取资料库“{}”：{reason}", item.name);
                problems.push(BackupProblem::new(
                    ErrorKind::BackupLibraryUnreadable {
                        name: item.name.clone(),
                        cause: Box::new(reason.into()),
                    },
                    text,
                ));
                continue;
            }
        };
        package += deps.database_size;
        scratch += deps.database_size;
        entries += 1;
        for dep in deps.originals {
            if seen.insert(dep.file.sha256) {
                package += dep.file.size;
                entries += 1;
            }
        }
    }
    if !problems.is_empty() {
        return Err(BackupError::Problems(problems));
    }
    for g in &export.scope.groups {
        if let Some(n) = group_captures::size(export.sources.groups, &g.id) {
            package += n;
            scratch += n;
            entries += 2;
        }
    }
    package += export.settings.map_or(0, |s| s.len() as u64);
    package += entries * ENTRY_OVERHEAD;
    Ok((package, scratch))
}

/// `dir` 下的全部文件：相对 `base` 的路径（`/` 分隔）与字节数，按路径排序。
fn list_files(base: &Path, dir: &Path, out: &mut Vec<(String, u64)>) -> std::io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        let meta = entry.metadata()?;
        if meta.is_dir() {
            list_files(base, &path, out)?;
        } else {
            let rel = path
                .strip_prefix(base)
                .map_err(std::io::Error::other)?
                .components()
                .map(|c| c.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            out.push((rel, meta.len()));
        }
    }
    Ok(())
}

/// 打开的备份包。
pub struct BackupPackage {
    reader: PackageReader,
    snapshot: Manifest,
}

/// 恢复前的预览：包里有什么，参考组依赖哪些图库，偏好设置在不在。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PackagePreview {
    pub package_id: String,
    pub snapshot: SnapshotSummary,
    /// 每个参考组的新建时间与引用的图库（原身份）。
    pub group_libraries: Vec<GroupLibraries>,
    /// 包里带着偏好设置。
    pub settings: bool,
    /// 这个版本不认识、会跳过的可选内容。
    pub skipped_sections: Vec<String>,
}

/// 参考组 `group` 在恢复预览里用到的信息。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct GroupLibraries {
    pub group: String,
    /// 毫秒时间戳；参考组读不了时为 `None`。
    #[ts(type = "number | null")]
    pub created_at: Option<i64>,
    /// 参考组依赖的、包里也有的图库。
    pub libraries: Vec<String>,
}

impl BackupPackage {
    /// 分享包交给导入确认，独立备份调用者仍拒绝它。
    pub fn open_preview(path: &Path) -> Result<Option<Self>, BackupError> {
        Self::from_reader(PackageReader::open(path)?)
    }

    /// 独立打开（包括确认恢复时重新检查磁盘上的包）。
    pub fn open(path: &Path) -> Result<Self, BackupError> {
        Self::open_preview(path)?.ok_or_else(|| PackageError::NeedsUpdate.into())
    }

    fn from_reader(reader: PackageReader) -> Result<Option<Self>, BackupError> {
        if reader.kind()? == PackageKind::Library {
            return Ok(None);
        }
        let root = reader.manifest();
        root.require(&[FEATURE_SNAPSHOT], &[SECTION_SNAPSHOT, SECTION_SETTINGS])?;
        let bytes = reader
            .read(&format!("{SNAPSHOT_DIR}/{MANIFEST}"), MANIFEST_LIMIT)
            .map_err(RestoreProblem::ManifestUnreadable)?;
        let snapshot = parse_manifest(&bytes)?;
        Ok(Some(Self { reader, snapshot }))
    }

    fn checked_manifest(&self, snapshot_id: &str) -> Result<&Manifest, BackupError> {
        if snapshot_id == self.snapshot.id {
            Ok(&self.snapshot)
        } else {
            Err(BackupError::UnknownSnapshot)
        }
    }

    pub fn package_id(&self) -> &str {
        &self.reader.manifest().package_id
    }

    /// 包里唯一的恢复点。
    pub fn snapshot_id(&self) -> &str {
        &self.snapshot.id
    }

    pub fn summary(&self) -> SnapshotSummary {
        summary(&self.snapshot)
    }

    /// 恢复前的预览。参考组读不了时它的依赖记为空，恢复时再说明。
    pub fn preview(&self) -> PackagePreview {
        let root = self.reader.manifest();
        let group_libraries = self
            .snapshot
            .groups
            .iter()
            .map(|g| self.group_details(g))
            .collect();
        PackagePreview {
            package_id: root.package_id.clone(),
            snapshot: self.summary(),
            group_libraries,
            settings: root.section(SECTION_SETTINGS).is_some(),
            skipped_sections: root.unknown_optional_sections(&[SECTION_SNAPSHOT, SECTION_SETTINGS]),
        }
    }

    fn group_details(&self, record: &ManifestGroup) -> GroupLibraries {
        let group = self
            .snapshot_file(
                &self.snapshot.id,
                &format!("groups/{}.json", record.id),
                SMALL_LIMIT,
            )
            .ok()
            .and_then(|bytes| crate::reference_groups::parse(&bytes).ok());
        GroupLibraries {
            group: record.id.clone(),
            created_at: group.as_ref().map(|g| g.created_at),
            libraries: group
                .map(|g| {
                    // 图库的记录坏了也列出来，用清单里的身份，让画师看到这个组还要它。
                    g.library_ids()
                        .iter()
                        .filter_map(|id| self.snapshot.group_library(record, id).ok().flatten())
                        .map(|l| l.id.clone())
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    /// 包里的偏好设置包字节，与根清单记下的大小与哈希核对过；包里没有时为 `None`。
    pub fn settings(&self) -> Result<Option<Vec<u8>>, BackupError> {
        let Some(section) = self.reader.manifest().section(SECTION_SETTINGS) else {
            return Ok(None);
        };
        let damaged = || BackupError::from(PackageError::Damaged(section.entry.clone()));
        let bytes = self
            .reader
            .read(&section.entry, SMALL_LIMIT)
            .map_err(|_| damaged())?;
        if section.size.is_some_and(|size| size != bytes.len() as u64)
            || section
                .sha256
                .as_ref()
                .is_some_and(|sha| *sha != sha256(&bytes))
        {
            return Err(damaged());
        }
        Ok(Some(bytes))
    }
}

/// 快照目录下的相对路径（`/` 分隔）是正常的相对路径。
fn snapshot_entry(rel: &str) -> std::io::Result<String> {
    let path = Path::new(rel);
    if rel.is_empty() || !path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(std::io::Error::from(std::io::ErrorKind::NotFound));
    }
    Ok(format!(
        "{SNAPSHOT_DIR}/{}",
        path.components()
            .map(|c| c.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    ))
}

impl SnapshotSource for BackupPackage {
    fn snapshot_ids(&self) -> Result<Vec<String>, BackupError> {
        Ok(vec![self.snapshot.id.clone()])
    }

    fn manifest(&self, snapshot_id: &str) -> Result<Manifest, BackupError> {
        let snapshot = self.checked_manifest(snapshot_id)?;
        #[cfg(test)]
        tests::MANIFEST_COPIES.update(|n| n + 1);
        Ok(snapshot.clone())
    }

    fn database(
        &self,
        snapshot_id: &str,
        lib: &ManifestLibrary,
        scratch: &Path,
    ) -> Result<PathBuf, BackupError> {
        self.checked_manifest(snapshot_id)?;
        let rel = lib.database_path()?;
        let target = scratch.join(&rel);
        fs::create_dir_all(target.parent().expect("数据库快照有上级目录"))?;
        let name = snapshot_entry(&rel.to_string_lossy().replace('\\', "/"))?;
        let stored = self
            .reader
            .size(&name)
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?;
        lib.copy_database(stored, |size| {
            self.reader.copy_to(&name, &target, size).map(|_| ())
        })?;
        Ok(target)
    }

    fn snapshot_file(&self, snapshot_id: &str, rel: &str, limit: u64) -> std::io::Result<Vec<u8>> {
        if snapshot_id != self.snapshot.id {
            return Err(std::io::ErrorKind::NotFound.into());
        }
        self.reader.read(&snapshot_entry(rel)?, limit)
    }

    fn has_original(&self, file: &OriginalFile) -> bool {
        original_entry(&file.sha256).is_some_and(|entry| self.reader.contains(&entry))
    }

    fn fetch_original(&self, file: &OriginalFile, target: &Path) -> std::io::Result<()> {
        let entry = original_entry(&file.sha256).ok_or(std::io::ErrorKind::InvalidInput)?;
        self.reader.copy_to(&entry, target, file.size).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_indexes_once_and_confirmation_reopens() {
        use crate::backup::{ScopeSelection, compute_scope};
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("large.ksk");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        let root = RootManifest::new(PackageKind::Backup, 0, 0, vec![], vec![]);
        zip.start_file(crate::package::ROOT_MANIFEST, opts).unwrap();
        serde_json::to_writer(&mut zip, &root).unwrap();
        zip.start_file("snapshot/manifest.json", opts).unwrap();
        serde_json::to_writer(
            &mut zip,
            &Manifest {
                format: FORMAT.into(),
                format_version: FORMAT_VERSION,
                id: "a".into(),
                created_at: Stamp::new(0, 0),
                scope: compute_scope(&[], &[], &ScopeSelection::All),
                libraries: vec![],
                groups: vec![],
                skipped: vec![],
            },
        )
        .unwrap();
        for i in 0..70_000 {
            zip.start_file(format!("originals/{i}"), opts).unwrap();
        }
        drop(zip.finish().unwrap());
        PackageReader::take_index_count();
        let preview = BackupPackage::open_preview(&path)
            .unwrap()
            .unwrap()
            .preview();
        assert_eq!(preview.package_id, root.package_id);
        assert_eq!(PackageReader::take_index_count(), 1);
        BackupPackage::open(&path).unwrap();
        assert_eq!(PackageReader::take_index_count(), 1);
    }

    thread_local! {
        pub(super) static MANIFEST_COPIES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    }

    #[test]
    fn extracting_two_databases_does_not_copy_the_manifest() {
        use crate::backup::{ScopeSelection, compute_scope};

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let libraries = ["first", "second"].map(|name| {
            let root = root.join(name);
            let lib = Library::create(&root, name).unwrap();
            RegisteredLibrary {
                id: lib.info().id.clone(),
                name: name.into(),
                root,
            }
        });
        let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
        let export = PackageExport {
            scope: &compute_scope(&libraries, &[], &ScopeSelection::All),
            sources: &BackupSources {
                libraries: &libraries,
                groups: &groups,
            },
            catalog: None,
            settings: None,
            at: Stamp::new(0, 0),
            volume: VolumeLimits::default(),
        };
        let out = root.join("backup.kinshoko");
        let report = export_backup_package(&export, &out, &|| false, &mut |_| {}).unwrap();
        let package = BackupPackage::open(&report.path).unwrap();
        let snapshot = package.manifest(&report.snapshot_id).unwrap();
        assert_eq!(snapshot.libraries.len(), 2);
        MANIFEST_COPIES.set(0);
        let scratch = root.join("scratch");
        for lib in &snapshot.libraries {
            assert!(matches!(
                package.database("wrong", lib, &scratch),
                Err(BackupError::UnknownSnapshot)
            ));
            assert!(
                package
                    .database(&snapshot.id, lib, &scratch)
                    .unwrap()
                    .is_file()
            );
        }
        assert_eq!(MANIFEST_COPIES.get(), 0);
    }

    #[test]
    fn exports_check_the_limits_a_restore_reads_with() {
        for (rel, limit) in [
            ("groups/a.json", Some(SMALL_LIMIT)),
            (
                "groups/a.captures/截图.png",
                Some(restoring::GROUP_FILE_LIMIT),
            ),
            ("libraries/a/library.sqlite", None),
            ("manifest.json", None),
        ] {
            assert_eq!(restore_limit(rel), limit, "{rel}");
        }
        assert!(check_readable("a", SMALL_LIMIT, SMALL_LIMIT).is_ok());
        assert!(matches!(
            check_readable("a", SMALL_LIMIT + 1, SMALL_LIMIT),
            Err(BackupError::TargetWrite(_))
        ));
    }
}
