//! 取一次快照的共用步骤：自动备份写进备份目录、单文件导出写进包，都先在这里固定组引用、取库快照。

use super::*;

/// Keep the leases alive until publication. Original references borrow their source snapshots.
pub(super) struct PreparedSnapshot {
    manifest: Manifest,
    problems: Vec<BackupProblem>,
    snaps: Vec<library::LibrarySnapshot>,
}

pub(super) enum Destination {
    Directory(String),
    Package,
}

impl PreparedSnapshot {
    pub(super) fn reference_count(&self) -> u32 {
        self.snaps.iter().map(|s| s.originals.len() as u32).sum()
    }

    /// Visit each reference in library order. Only successful visits can be
    /// reused. Hash each database after its originals, while leases stay held.
    pub(super) fn finish<'a>(
        &'a mut self,
        work: &Path,
        mut visit: impl FnMut(&'a library::Dependency, &'a str, bool) -> Result<(), StoreProblem>,
    ) -> Result<(&'a Manifest, Vec<BackupProblem>), BackupError> {
        let mut seen = BTreeSet::new();
        for snap in &self.snaps {
            let name = snap.library.name.as_str();
            for dep in &snap.originals {
                let sha = dep.file.sha256.as_str();
                let first = seen.insert(sha);
                if let Err(error) = visit(dep, name, !first) {
                    seen.remove(sha);
                    self.problems.push(original_problem(dep, name, error));
                }
            }
            self.manifest.libraries.push(manifest_library(snap, work)?);
        }
        Ok((&self.manifest, std::mem::take(&mut self.problems)))
    }
}

// 不上界面：备份分项诊断原文，界面使用 ErrorKind
pub(super) fn original_problem(
    dep: &library::Dependency,
    name: &str,
    error: StoreProblem,
) -> BackupProblem {
    BackupProblem::caused_by(
        error,
        |cause| ErrorKind::BackupOriginalProblem {
            name: name.to_owned(),
            file: dep.file.key.clone(),
            cause,
        },
        |why| format!("资料库“{name}”的原图 {}：{why}", dep.file.key),
    )
}

// 不上界面：报告同时保存分项诊断原文，界面使用 ErrorKind
pub(super) fn prepare_snapshot(
    work: &Path,
    scope: &BackupScope,
    sources: &BackupSources,
    catalog: Option<&crate::tag_catalog::CatalogInspection>,
    at: Stamp,
    destination: Destination,
) -> Result<PreparedSnapshot, BackupError> {
    let strict = matches!(destination, Destination::Package);
    let mut manifest = Manifest {
        format: FORMAT.into(),
        format_version: FORMAT_VERSION,
        id: match destination {
            Destination::Directory(id) => id,
            Destination::Package => snapshot_id(at),
        },
        created_at: at,
        scope: scope.clone(),
        libraries: Vec::new(),
        groups: Vec::new(),
        skipped: Vec::new(),
    };
    let mut problems = Vec::new();
    // 先固定组引用，再取库快照。复制期间保存的新成员不混入本次备份。
    let groups_dir = work.join("groups");
    fs::create_dir_all(&groups_dir).map_err(BackupError::TargetWrite)?;
    for g in &scope.groups {
        let snapshot = sources.groups.snapshot(&g.id).and_then(|bytes| {
            ReferenceGroups::snapshot_libraries(&bytes).map(|libraries| (bytes, libraries))
        });
        let (bytes, libraries) = match snapshot {
            Ok(snapshot) => snapshot,
            Err(e) => {
                problems.push(group_backup_problem(&g.name, e));
                continue;
            }
        };
        if libraries.iter().any(|id| {
            !scope.libraries.iter().any(|l| &l.id == id)
                && !scope.uncovered.iter().any(|u| {
                    matches!(u,
                                Uncovered::Library { group, library_id, .. }
                                    if group.id == g.id && library_id == id)
                })
        }) {
            problems.push(BackupProblem::new(
                ErrorKind::BackupGroupNewLibrary {
                    name: g.name.clone(),
                },
                format!(
                    "参考组“{}”有新的资料库引用，请重新计算备份范围后重试",
                    g.name
                ),
            ));
            continue;
        }
        let captures = match group_captures::save(sources.groups, &g.id, &bytes, &groups_dir) {
            Ok(captures) => captures,
            Err(e) => {
                problems.push(group_backup_problem(&g.name, e));
                continue;
            }
        };
        write_synced(&groups_dir.join(format!("{}.json", g.id)), &bytes)
            .map_err(BackupError::TargetWrite)?;
        manifest.groups.push(ManifestGroup {
            id: g.id.clone(),
            name: g.name.clone(),
            sha256: sha256(&bytes),
            captures,
        });
    }

    let mut snaps = Vec::new();
    let mut unavailable = Vec::new();
    for item in &scope.libraries {
        let reg = match registered(sources, item) {
            Ok(reg) => reg,
            Err(reason) => {
                unavailable.push((item, reason));
                continue;
            }
        };
        let into = work.join("libraries").join(&reg.id);
        match Library::snapshot_for_backup(&reg.root, &reg.id, &into) {
            Ok(mut s) => {
                if let Some(catalog) = catalog {
                    // Failure enriching a selected library is incomplete, not an unavailable skip.
                    if let Err(e) = s.apply_content_definitions(catalog) {
                        problems.push(BackupProblem::caused_by(
                            e,
                            |cause| ErrorKind::BackupLibraryDefinitions {
                                name: item.name.clone(),
                                cause,
                            },
                            |e| format!("资料库“{}”的标签定义：{e}", item.name),
                        ));
                        continue;
                    }
                }
                snaps.push(s);
            }
            Err(library::SnapshotError::Source(e)) => {
                unavailable.push((item, SourceProblem::Library(e)))
            }
            Err(library::SnapshotError::WriteCopy(e)) => {
                problems.push(BackupProblem::from_error(snapshot_write_problem(e)))
            }
            Err(library::SnapshotError::ReadCopy(e)) => problems.push(BackupProblem::from_error(e)),
        }
    }
    let none_readable = strict || unavailable.len() == scope.libraries.len();
    for (item, reason) in unavailable {
        let text = none_readable.then(|| format!("无法读取资料库“{}”：{reason}", item.name));
        let kind = ErrorKind::from(reason);
        if let Some(text) = text {
            problems.push(BackupProblem::new(
                ErrorKind::BackupLibraryUnreadable {
                    name: item.name.clone(),
                    cause: Box::new(kind.clone()),
                },
                text,
            ));
        }
        manifest.skipped.push(SkippedLibrary {
            library: item.clone(),
            reason: StoredReason::Code(kind),
        });
    }
    if strict && !problems.is_empty() {
        return Err(BackupError::Problems(problems));
    }
    Ok(PreparedSnapshot {
        manifest,
        snaps,
        problems,
    })
}

impl ManifestLibrary {
    /// 从 ZIP 写出数据库快照，`stored` 是目录记下的字节数，`copy` 正好写出给它的字节数。清单也
    /// 记了大小时两者要一致，否则不开始写；内容与记下的大小或 CRC 不符时说出是哪个图库。
    pub(super) fn copy_database(
        &self,
        stored: u64,
        copy: impl FnOnce(u64) -> std::io::Result<()>,
    ) -> Result<(), BackupError> {
        let result = if self.database_size.is_some_and(|size| size != stored) {
            Err(source::too_large())
        } else {
            copy(stored)
        };
        result.map_err(|error| match error.kind() {
            std::io::ErrorKind::InvalidData => RestoreProblem::LibraryMismatch {
                name: self.name.clone(),
            }
            .into(),
            _ => error.into(),
        })
    }
}

/// 用 `write` 写出清单，读取方最多读 `limit` 字节。数据库大小可以不记：只因为记了它才超过时就不记，
/// 免得原来读得回的备份读不回。
pub(super) fn manifest_bytes(
    manifest: &Manifest,
    limit: u64,
    write: impl Fn(&Manifest) -> serde_json::Result<Vec<u8>>,
) -> std::io::Result<Vec<u8>> {
    let fits = |bytes: &Vec<u8>| bytes.len() as u64 <= limit;
    let bytes = write(manifest)?;
    if fits(&bytes) {
        return Ok(bytes);
    }
    let mut bare = manifest.clone();
    for lib in &mut bare.libraries {
        lib.database_size = None;
    }
    Ok(Some(write(&bare)?).filter(fits).unwrap_or(bytes))
}

/// 快照里一个资料库的清单项：数据库快照的文件键、大小与哈希、原文件与整理信息摘要。
fn manifest_library(
    snap: &library::LibrarySnapshot,
    work: &Path,
) -> Result<ManifestLibrary, BackupError> {
    let database_size = fs::metadata(&snap.database)?.len();
    Ok(ManifestLibrary {
        id: snap.library.id.clone(),
        name: snap.library.name.clone(),
        database_key: snap
            .database
            .strip_prefix(work.join("libraries").join(&snap.library.id))
            .map_err(std::io::Error::other)?
            .to_path_buf(),
        database_sha256: library::hash_file(&snap.database)?,
        database_size: Some(database_size),
        originals: snap.originals.iter().map(|d| d.file.clone()).collect(),
        curation: snap.curation.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 5 GiB 的数据库，清单记的大小是 `recorded`：返回写出时放行的字节数与结果。
    fn copy_five_gib(recorded: Option<u64>) -> (Option<u64>, Result<(), BackupError>) {
        let library: ManifestLibrary = serde_json::from_value(serde_json::json!({
            "id": "a",
            "name": "主库",
            "databaseSha256": "",
            "databaseSize": recorded,
            "originals": [],
            "curation": [],
        }))
        .unwrap();
        let mut allowed = None;
        let result = library.copy_database(5 << 30, |size| {
            allowed = Some(size);
            Ok(())
        });
        (allowed, result)
    }

    #[test]
    fn a_large_database_is_copied_whole_unless_the_recorded_size_differs() {
        for recorded in [None, Some(5 << 30)] {
            let (allowed, result) = copy_five_gib(recorded);
            assert_eq!(allowed, Some(5 << 30), "{recorded:?}");
            result.unwrap();
        }
        let (allowed, result) = copy_five_gib(Some((5 << 30) - 1));
        assert_eq!(allowed, None, "大小对不上时不开始写");
        assert!(matches!(
            result,
            Err(BackupError::Incomplete(why))
                if matches!(&*why, RestoreProblem::LibraryMismatch { name } if name == "主库")
        ));
    }

    /// 一个图库的清单，图库名补到不记数据库大小时整份清单正好 `size` 字节。
    fn manifest_of(size: u64) -> Manifest {
        let mut manifest: Manifest = serde_json::from_value(serde_json::json!({
            "format": FORMAT,
            "formatVersion": FORMAT_VERSION,
            "id": "a",
            "createdAt": { "unixMs": 0, "offsetMinutes": 0 },
            "scope": { "libraries": [], "groups": [], "steps": [], "uncovered": [] },
            "libraries": [{
                "id": "a", "name": "", "databaseSha256": "", "originals": [], "curation": [],
            }],
            "groups": [],
            "skipped": [],
        }))
        .unwrap();
        let bare = serde_json::to_vec_pretty(&manifest).unwrap().len() as u64;
        manifest.libraries[0].name = "a".repeat((size - bare) as usize);
        manifest.libraries[0].database_size = Some(5 << 30);
        manifest
    }

    /// 压成 ZIP 后清单最多读 64 MiB：原来读得回的清单不因为多记了数据库大小就超过。
    #[test]
    fn the_database_size_is_left_out_when_it_would_push_the_manifest_over_the_limit() {
        let limit = zipped::MANIFEST_LIMIT;
        let recorded = |manifest: &Manifest| {
            let bytes = manifest_bytes(manifest, limit, serde_json::to_vec_pretty).unwrap();
            let read: Manifest = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(read.libraries[0].name, manifest.libraries[0].name);
            (bytes.len() as u64, read.libraries[0].database_size)
        };
        // 正好放得下时照记。
        let field = serde_json::to_vec_pretty(&manifest_of(4096)).unwrap().len() as u64 - 4096;
        assert_eq!(
            recorded(&manifest_of(limit - field)),
            (limit, Some(5 << 30))
        );
        // 多一字节就不记。
        assert_eq!(
            recorded(&manifest_of(limit - field + 1)),
            (limit - field + 1, None)
        );
        assert_eq!(recorded(&manifest_of(limit)), (limit, None));
        // 不记也超过：与原来一样写不下，照原样记。
        assert_eq!(
            recorded(&manifest_of(limit + 1)),
            (limit + 1 + field, Some(5 << 30))
        );
    }
}
