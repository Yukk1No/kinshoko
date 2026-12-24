//! 取一次快照的共用步骤：自动备份写进备份目录、单文件导出写进包，都先在这里固定组引用、取库快照。

use super::*;

/// 先固定组引用，再取库快照，写进快照目录 `work`（参考组文件与截图、各库的数据库快照）；原图
/// 不在这里复制。参考组写进 `manifest.groups`；分项问题记进 `problems`，读不到的库记进
/// `skipped`。`strict` 时读不到的库都算问题（单文件导出：画师刚选的库必须都在）；否则只有全都
/// 读不到时才算（自动备份照常跳过没插的盘）。返回的快照持有原文件租约，用完再放。
// 不上界面：报告同时保存分项诊断原文，界面使用 ErrorKind
#[allow(clippy::too_many_arguments)]
pub(super) fn prepare_snapshot(
    work: &Path,
    scope: &BackupScope,
    sources: &BackupSources,
    catalog: Option<&crate::tag_catalog::CatalogInspection>,
    manifest: &mut Manifest,
    problems: &mut Vec<BackupProblem>,
    skipped: &mut Vec<SkippedLibrary>,
    strict: bool,
) -> Result<Vec<library::LibrarySnapshot>, BackupError> {
    // 先固定组引用，再取库快照。复制期间保存的新成员不混入本次备份。
    let groups_dir = work.join("groups");
    fs::create_dir_all(&groups_dir).map_err(BackupError::TargetWrite)?;
    for g in &scope.groups {
        match sources.groups.snapshot(&g.id) {
            Ok(bytes) => {
                let libraries = match ReferenceGroups::snapshot_libraries(&bytes) {
                    Ok(libraries) => libraries,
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
                let captures =
                    match group_captures::save(sources.groups, &g.id, &bytes, &groups_dir) {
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
            Err(e) => problems.push(group_backup_problem(&g.name, e)),
        }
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
        skipped.push(SkippedLibrary {
            library: item.clone(),
            reason: StoredReason::Code(kind),
        });
    }
    Ok(snaps)
}

impl ManifestLibrary {
    /// 从 ZIP 写出数据库快照，`stored` 是目录记下的字节数，`copy` 最多写出给它的字节数。清单也
    /// 记了大小时两者要一致，否则不开始写；内容比记下的多、或与 CRC 不符时说出是哪个图库。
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

/// 快照里一个资料库的清单项：数据库快照的文件键、大小与哈希、原文件与整理信息摘要。
pub(super) fn manifest_library(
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
}
