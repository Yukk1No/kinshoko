//! 从快照恢复出独立的资料库与参考组，恢复后做往返检查。

use super::*;
use crate::library::{OriginalCheckProblem, TableCheckProblem};

impl BackupTarget {
    /// 从快照恢复出独立的资料库与参考组：资料库放在 `into` 下（新的资料库身份，记下恢复来源），
    /// 参考组恢复成 `groups` 里的新参考组并连接恢复出的库；不覆盖现有的任何资料库与参考组。
    /// 恢复后自动运行往返检查。恢复出的资料库由调用方登记到本设备。
    pub fn restore(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
    ) -> Result<RestoreReport, BackupError> {
        self.restore_content(snapshot_id, into, groups, at, None)
    }

    /// Validate against the current complete application definitions before publishing content.
    /// Existing preferences, aliases and personal settings are never replaced by this action.
    pub fn restore_with_catalog(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
        catalog: &crate::tag_catalog::CatalogInspection,
    ) -> Result<RestoreReport, BackupError> {
        self.restore_content(snapshot_id, into, groups, at, Some(catalog))
    }

    fn restore_content(
        &self,
        snapshot_id: &str,
        into: &Path,
        groups: &ReferenceGroups,
        at: Stamp,
        catalog: Option<&crate::tag_catalog::CatalogInspection>,
    ) -> Result<RestoreReport, BackupError> {
        let _gate = crate::backup::restore::lock();
        crate::backup::restore::recover(groups)?;
        let root = self.root()?;
        if snapshot_id.ends_with(INCOMPLETE) {
            return Err(unfinished());
        }
        if !valid_id(snapshot_id) {
            return Err(BackupError::UnknownSnapshot);
        }
        let dir = root.join(SNAPSHOTS).join(snapshot_id);
        if !dir.is_dir() {
            return if root
                .join(SNAPSHOTS)
                .join(format!("{snapshot_id}{INCOMPLETE}"))
                .is_dir()
            {
                Err(unfinished())
            } else {
                Err(BackupError::UnknownSnapshot)
            };
        }
        let manifest = read_manifest(&dir)?;
        // 先核对快照本身，有问题就不动本设备。
        for lib in &manifest.libraries {
            let db = dir.join("libraries").join(&lib.id).join(&lib.database_key);
            if library::hash_file(&db).ok().as_deref() != Some(&lib.database_sha256) {
                return Err(RestoreProblem::LibraryMismatch {
                    name: lib.name.clone(),
                }
                .into());
            }
        }
        if let Some(catalog) = catalog {
            let mut definitions = Vec::new();
            for lib in &manifest.libraries {
                definitions.extend(Library::snapshot_tag_definitions(
                    &dir.join("libraries").join(&lib.id).join(&lib.database_key),
                )?);
            }
            catalog
                .validate_content_dependencies(&definitions)
                .map_err(|error| BackupError::from(RestoreProblem::DefinitionsConflict(error)))?;
        }
        let mut group_bytes = Vec::new();
        let mut group_captures = Vec::new();
        for g in &manifest.groups {
            let bytes =
                fs::read(dir.join("groups").join(format!("{}.json", g.id))).map_err(|error| {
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
            group_bytes.push((g, bytes));
            group_captures.push(group_captures::load(&dir.join("groups"), g)?);
        }

        fs::create_dir_all(into)?;
        let mut report = RestoreReport {
            snapshot_id: manifest.id.clone(),
            libraries: Vec::new(),
            groups: Vec::new(),
            check: RoundTripCheck::default(),
        };
        let mut batch = crate::backup::restore::RestoreBatch::new(into, groups, &manifest.id)?;
        let outcome = (|| -> Result<(), BackupError> {
            let mut mapping: HashMap<String, String> = HashMap::new();
            let mut staged_libraries = Vec::new();
            let library_staging = batch.stage().join(".libraries");
            fs::create_dir(&library_staging)?;
            for lib in &manifest.libraries {
                let lang = crate::interface_lang::current();
                let dir_name = |n| {
                    crate::written_names::restored_library_dir(lang, &lib.name, &at.local_date(), n)
                };
                let (dest, stage) = reserve_library_dir(into, &library_staging, dir_name)?;
                let provenance = RestoreProvenance {
                    old_library_id: lib.id.clone(),
                    backup_id: manifest.id.clone(),
                    restored_at: at.unix_ms,
                };
                let mut info = Library::restore_at(
                    &dir.join("libraries").join(&lib.id).join(&lib.database_key),
                    &stage,
                    &crate::written_names::restored_library_name(lang, &lib.name),
                    &provenance,
                    &mut |file, target| {
                        fs::copy(self.stored(&root, &file.sha256), target).map(|_| ())
                    },
                )?;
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
                });
                ready_groups.push(restored);
            }
            // Record every new identity before the first publication. Recovery can undo the
            // exact whole batch even if the process dies between individual filesystem commits.
            batch.prepare(&report.libraries, &ready_groups)?;
            for (stage, restored) in staged_libraries.iter().zip(&report.libraries) {
                if restored.library.root.exists() {
                    return Err(library::Error::NotEmpty(restored.library.root.clone()).into());
                }
                fs::rename(stage, &restored.library.root)?;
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
            Ok(())
        })();
        if let Err(error) = outcome {
            if let Err(rollback) = batch.rollback() {
                return Err(RestoreProblem::RollbackIncomplete {
                    cause: Box::new(error),
                    rollback: Box::new(rollback),
                }
                .into());
            }
            return Err(error);
        }
        batch.finish()?;
        Ok(report)
    }
}

fn unfinished() -> BackupError {
    RestoreProblem::Unfinished.into()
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
    report: &RestoreReport,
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
