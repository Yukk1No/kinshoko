//! 从快照恢复出独立的资料库与参考组，恢复后做往返检查。

use super::names::{NameRequest, plan_restore_names};
use super::source::SnapshotSource;
use super::*;
use crate::library::{OriginalCheckProblem, TableCheckProblem};

/// 单个参考组文件或组内截图的上限，挡住清单之外的超大条目。
pub(super) const GROUP_FILE_LIMIT: u64 = 1 << 30;

/// 要恢复的每一项记录都能用，清单列出的原图在来源里都在；坏了或缺了就在写入前拒绝，说出是哪一项。
/// 内容坏了由写出后的哈希核对。
fn check_contents(source: &dyn SnapshotSource, manifest: &Manifest) -> Result<(), BackupError> {
    manifest.check_records()?;
    for lib in &manifest.libraries {
        if let Some(file) = lib.originals.iter().find(|f| !source.has_original(f)) {
            return Err(lib.original_missing(file).into());
        }
    }
    Ok(())
}

/// 从来源 `source` 的快照恢复，见 [`BackupSource::restore`]。数据库快照不在磁盘上的来源先写进
/// 本批的暂存，原图直接写到恢复出的资料库里；失败、中断时随本批撤回。
pub(super) fn restore_from(
    source: &dyn SnapshotSource,
    request: RestoreRequest,
) -> Result<RestoredBatch, BackupError> {
    let RestoreRequest {
        snapshot_id,
        into,
        groups,
        at,
        catalog,
        selection,
        existing,
        control:
            RestoreControl {
                committing,
                cancelled,
                progress,
            },
    } = request;
    let _gate = crate::backup::restore::lock();
    // 已逐项报告并保留待维修的日志。只有无法扫描目录时才阻止新批次。
    let _ = crate::backup::restore::recover(groups)?;
    let whole = source.manifest(snapshot_id)?;
    let mut manifest = whole.clone();
    if let Some(selection) = selection {
        selection.apply(&mut manifest);
    }
    // 先核对要恢复的部分，有问题就不动本设备；没选的部分坏了不挡住这次恢复。
    check_contents(source, &manifest)?;
    check_restore_destination(into)?;
    // 名字与预览同一套规则；画师改的名字重名时不悄悄换名，整次不做。
    let requests: Vec<NameRequest> = manifest
        .libraries
        .iter()
        .map(|l| NameRequest {
            id: l.id.clone(),
            name: l.name.clone(),
            chosen: selection.and_then(|s| s.names.get(&l.id)).cloned(),
        })
        .collect();
    let plan = plan_restore_names(
        crate::interface_lang::current(),
        Some(into),
        existing,
        &requests,
    );
    if let Some(taken) = plan.iter().find(|p| p.taken) {
        return Err(BackupError::LibraryNameTaken {
            name: taken.name.clone(),
        });
    }

    if cancelled() {
        return Err(BackupError::Cancelled);
    }
    let total_bytes: u64 = manifest
        .libraries
        .iter()
        .flat_map(|l| &l.originals)
        .map(|f| f.size)
        .sum();
    let mut done_bytes = 0;
    progress(PackageProgress {
        done_bytes,
        total_bytes,
    });
    // 取消从写原图的回调里冒出来时是一个 I/O 错误；记下它，撤回后按取消报告。
    let stopped = std::cell::Cell::new(false);

    fs::create_dir_all(into)?;
    let mut report = RestoredBatch {
        id: String::new(),
        snapshot_id: manifest.id.clone(),
        libraries: Vec::new(),
        groups: Vec::new(),
        check: RoundTripCheck::default(),
    };
    let mut batch = crate::backup::restore::RestoreBatch::new(into, groups, &manifest.id)?;
    report.id = batch.id().to_owned();
    let outcome = (|| -> Result<(), BackupError> {
        let scratch = batch.stage().join(".read");
        let mut databases = Vec::new();
        for lib in &mut manifest.libraries {
            let mismatch = lib.mismatch();
            let db = match source.database(snapshot_id, lib, &scratch) {
                // 记录的身份或文件键指不到数据库快照。
                Err(BackupError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => {
                    return Err(mismatch.into());
                }
                db => db?,
            };
            if library::hash_file(&db).ok().as_deref() != Some(&lib.database_sha256) {
                return Err(mismatch.into());
            }
            databases.push(
                Library::verified_restore_database(
                    db,
                    &scratch,
                    &lib.database_sha256,
                    &mut lib.curation,
                )?
                .ok_or(mismatch)?,
            );
        }
        let mut definitions = Vec::new();
        for db in &databases {
            definitions.extend(Library::snapshot_tag_definitions(db)?);
        }
        catalog
            .validate_content_dependencies(&definitions)
            .map_err(|error| BackupError::from(RestoreProblem::DefinitionsConflict(error)))?;
        let mut group_bytes = Vec::new();
        let mut group_captures = Vec::new();
        for g in &manifest.groups {
            let bytes = source
                .snapshot_file(
                    snapshot_id,
                    &format!("groups/{}.json", g.id),
                    GROUP_FILE_LIMIT,
                )
                .map_err(|error| {
                    BackupError::from(RestoreProblem::GroupUnreadable {
                        name: g.name.clone(),
                        error,
                    })
                })?;
            if sha256(&bytes) != g.sha256 {
                return Err(RestoreProblem::GroupMismatch {
                    name: g.name.clone(),
                }
                .into());
            }
            let captures = group_captures::load(g, |rel| {
                source.snapshot_file(snapshot_id, rel, GROUP_FILE_LIMIT)
            })?;
            // 组依赖的库在快照里却没选上，或它的记录坏了：不恢复成连着别处的残缺组。
            for id in ReferenceGroups::snapshot_libraries(&bytes)? {
                let Some(lib) = whole.group_library(g, &id)? else {
                    continue;
                };
                if !manifest.libraries.iter().any(|m| m.id == lib.id) {
                    return Err(BackupError::GroupNeedsLibrary {
                        group: g.name.clone(),
                        library: lib.name.clone(),
                    });
                }
                if lib.id != id {
                    return Err(lib.mismatch().into());
                }
            }
            group_bytes.push((g, bytes));
            group_captures.push(captures);
        }

        let mut mapping: HashMap<String, String> = HashMap::new();
        let mut staged_libraries = Vec::new();
        let library_staging = batch.stage().join(".libraries");
        fs::create_dir(&library_staging)?;
        for ((lib, database), planned) in manifest.libraries.iter().zip(&databases).zip(&plan) {
            let (dest, stage) = reserve_library_dir(into, &library_staging, &planned.folder)?;
            let library_name = planned.name.clone();
            let provenance = RestoreProvenance {
                old_library_id: lib.id.clone(),
                backup_id: manifest.id.clone(),
                restored_at: at.unix_ms,
            };
            let mut info = Library::restore_at(
                database,
                &stage,
                &library_name,
                &provenance,
                &mut |file, target| {
                    if cancelled() {
                        stopped.set(true);
                        // 不上界面：取消由外层换成 BackupError::Cancelled
                        return Err(std::io::Error::other("恢复已取消"));
                    }
                    source.fetch_original(file, target)?;
                    done_bytes += file.size;
                    progress(PackageProgress {
                        done_bytes,
                        total_bytes,
                    });
                    Ok(())
                },
            )?;
            library::fault::storage("content_restore_library_unpacked")
                .map_err(library::Error::from)?;
            mapping.insert(lib.id.clone(), info.id.clone());
            info.root = std::path::absolute(&dest)?;
            staged_libraries.push(stage);
            report.libraries.push(RestoredLibrary {
                old_id: lib.id.clone(),
                library: info,
            });
        }
        let staged_groups = ReferenceGroups::open(&batch.stage().join("groups"))?;
        let mut ready_groups = Vec::new();
        for (g, bytes) in &group_bytes {
            let restored = staged_groups.restore(
                bytes,
                &mapping,
                RestoredFrom {
                    group_id: g.id.clone(),
                    backup_id: manifest.id.clone(),
                },
            )?;
            report.groups.push(RestoredGroup {
                old_id: g.id.clone(),
                id: restored.id.clone(),
                name: restored.name.clone(),
                created_at: restored.created_at,
            });
            ready_groups.push(restored);
        }
        // 发布前最后一次看取消：之后一次做完，不留半发布的状态。
        if cancelled() {
            stopped.set(true);
            return Err(BackupError::Cancelled);
        }
        committing();
        // Record every new identity before the first publication. Recovery can undo the
        // exact whole batch even if the process dies between individual filesystem commits.
        check_restore_destination(into)?;
        batch.prepare(&report.libraries, &ready_groups)?;
        for (stage, restored) in staged_libraries.iter().zip(&report.libraries) {
            if restored.library.root.exists() {
                return Err(library::Error::NotEmpty(restored.library.root.clone()).into());
            }
            publish::publish_dir(stage, &restored.library.root)?;
            library::fault::storage("content_restore_library_published")
                .map_err(library::Error::from)?;
        }
        for (group, captures) in ready_groups.into_iter().zip(&group_captures) {
            groups.publish_restored(&group, captures)?;
            library::fault::storage("content_restore_group_published")
                .map_err(library::Error::from)?;
        }
        report.check = check(&manifest, &report, &group_bytes, groups);
        if !report.check.passed() {
            return Err(RestoreProblem::RoundTripMismatch.into());
        }
        // 从这里起内容不再撤回，只等调用方登记到本设备。
        batch.commit()
    })();
    if let Err(error) = outcome {
        let error = if stopped.get() {
            BackupError::Cancelled
        } else {
            error
        };
        if let Err(rollback) = batch.rollback() {
            return Err(RestoreProblem::RollbackIncomplete {
                cause: Box::new(error),
                rollback: Box::new(rollback),
            }
            .into());
        }
        return Err(error);
    }
    Ok(report)
}

/// 往返检查的一个问题。
#[derive(Debug)]
pub(crate) enum RoundTripProblem {
    /// 恢复出的资料库 `name` 里有原图与快照不符。
    Original {
        name: String,
        problem: OriginalCheckProblem,
    },
    /// 恢复出的资料库 `name` 里有整理信息与快照不符。
    Curation {
        name: String,
        problem: TableCheckProblem,
    },
    /// 恢复出的资料库 `name` 核对不了。
    LibraryUnchecked { name: String, error: library::Error },
    /// 恢复出的资料库 `name` 打不开，取不到参考组成员的原图。
    LibraryUnreadable { name: String, error: library::Error },
    /// 快照里或恢复出的参考组 `name` 读不了。
    GroupUnreadable { name: String, error: GroupError },
    /// 参考组 `name` 的名称或成员数不一致。
    GroupMismatch { name: String },
    /// 参考组 `name` 的成员 `member` 不一致。
    MemberMismatch { name: String, member: String },
    /// 参考组 `name` 的成员 `member` 的截图与快照不一致。
    CaptureMismatch { name: String, member: String },
    /// 参考组 `name` 的成员 `member` 原图尺寸不符。
    MemberSizeMismatch { name: String, member: String },
    /// 参考组 `name` 的成员 `member` 取不到原图。
    MemberUnreadable {
        name: String,
        member: String,
        error: library::Error,
    },
}

// 不上界面：往返检查分项的诊断原文，界面使用错误代码
impl std::fmt::Display for RoundTripProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Original { name, problem } => write!(f, "{name}：{problem}"),
            Self::Curation { name, problem } => write!(f, "{name}：{problem}"),
            Self::LibraryUnchecked { name, error } => write!(f, "{name}：{error}"),
            Self::LibraryUnreadable { name, error } => {
                write!(f, "无法读取恢复出的资料库“{name}”：{error}")
            }
            Self::GroupUnreadable { name, error } => write!(f, "参考组“{name}”：{error}"),
            Self::GroupMismatch { name } => write!(f, "参考组“{name}”的名称或成员数不一致"),
            Self::MemberMismatch { name, member } => {
                write!(f, "参考组“{name}”的成员 {member} 不一致")
            }
            Self::CaptureMismatch { name, member } => {
                write!(f, "参考组“{name}”的成员 {member} 的截图与快照不一致")
            }
            Self::MemberSizeMismatch { name, member } => {
                write!(f, "参考组“{name}”的成员 {member} 原图尺寸不符")
            }
            Self::MemberUnreadable {
                name,
                member,
                error,
            } => write!(f, "参考组“{name}”的成员 {member} 取不到原图：{error}"),
        }
    }
}

/// 往返检查：原图哈希与整理信息由 Library 按快照核对；参考组与快照里的一致（成员改连恢复出的
/// 库），每个成员都能从恢复出的库取到原图。
fn check(
    manifest: &Manifest,
    report: &RestoredBatch,
    group_bytes: &[(&ManifestGroup, Vec<u8>)],
    groups: &ReferenceGroups,
) -> RoundTripCheck {
    let problem = |problem: RoundTripProblem| BackupProblem::from_error(problem);
    let mut out = RoundTripCheck::default();
    let mut lenses: HashMap<String, ReferenceLens> = HashMap::new();
    for (lib, restored) in manifest.libraries.iter().zip(&report.libraries) {
        let info = &restored.library;
        let name = || lib.name.clone();
        match Library::check_restored(&info.root, &info.id, &lib.originals, &lib.curation) {
            Ok(c) => {
                out.originals.checked += c.originals_checked;
                out.originals
                    .problems
                    .extend(c.original_problems.into_iter().map(|problem| {
                        BackupProblem::from_error(RoundTripProblem::Original {
                            name: name(),
                            problem,
                        })
                    }));
                out.curation.checked += c.curation_checked;
                out.curation
                    .problems
                    .extend(c.curation_problems.into_iter().map(|problem| {
                        BackupProblem::from_error(RoundTripProblem::Curation {
                            name: name(),
                            problem,
                        })
                    }));
            }
            Err(error) => {
                out.originals
                    .problems
                    .push(problem(RoundTripProblem::LibraryUnchecked {
                        name: name(),
                        error,
                    }))
            }
        }
        match ReferenceLens::open_detached(&info.root, &info.id) {
            Ok(lens) => {
                lenses.insert(info.id.clone(), lens);
            }
            Err(error) => out
                .groups
                .problems
                .push(problem(RoundTripProblem::LibraryUnreadable {
                    name: name(),
                    error,
                })),
        }
    }
    let mapping: HashMap<&str, &str> = report
        .libraries
        .iter()
        .map(|l| (l.old_id.as_str(), l.library.id.as_str()))
        .collect();
    for ((g, bytes), restored) in group_bytes.iter().zip(&report.groups) {
        out.groups.checked += 1;
        let name = || g.name.clone();
        let (before, after) = match (reference_groups::parse(bytes), groups.get(&restored.id)) {
            (Ok(b), Ok(a)) => (b, a),
            (_, Err(error)) | (Err(error), _) => {
                out.groups
                    .problems
                    .push(problem(RoundTripProblem::GroupUnreadable {
                        name: name(),
                        error,
                    }));
                continue;
            }
        };
        if after.name != before.name || after.members.len() != before.members.len() {
            out.groups
                .problems
                .push(problem(RoundTripProblem::GroupMismatch { name: name() }));
            continue;
        }
        for (b, a) in before.members.iter().zip(&after.members) {
            let expected_library = b.library_id().map(|l| mapping.get(l).copied().unwrap_or(l));
            if a.id != b.id
                || a.image_id() != b.image_id()
                || a.library_id() != expected_library
                || a.crop != b.crop
                || a.placement != b.placement
                || (a.source_width, a.source_height) != (b.source_width, b.source_height)
            {
                out.groups
                    .problems
                    .push(problem(RoundTripProblem::MemberMismatch {
                        name: name(),
                        member: b.id.clone(),
                    }));
                continue;
            }
            // 参考组自带的截图核对字节；引用的库不在这次备份里时成员原样保留，不在这里核对。
            let Some((library_id, image_id)) = a.source.library_image() else {
                out.groups
                    .problems
                    .extend(group_captures::check(groups, &restored.id, a, g).map(problem));
                continue;
            };
            let Some(lens) = lenses.get(library_id) else {
                continue;
            };
            match lens.image(image_id) {
                Ok(img) if (img.width, img.height) == (a.source_width, a.source_height) => {}
                Ok(_) => out
                    .groups
                    .problems
                    .push(problem(RoundTripProblem::MemberSizeMismatch {
                        name: name(),
                        member: a.id.clone(),
                    })),
                Err(error) => {
                    out.groups
                        .problems
                        .push(problem(RoundTripProblem::MemberUnreadable {
                            name: name(),
                            member: a.id.clone(),
                            error,
                        }))
                }
            }
        }
    }
    out
}
