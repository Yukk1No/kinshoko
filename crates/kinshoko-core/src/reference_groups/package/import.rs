//! 读参考组包：核对清单与原文件，导入到资料库。

use super::*;
use crate::library::ImportFailure;

/// 清单的最大解压字节数（与 `PackageReader::MANIFEST_LIMIT` 一致）。
const MANIFEST_LIMIT: u64 = 16 << 20;
/// 单个组内截图的最大解压字节数。
const CAPTURE_LIMIT: u64 = 1 << 30;
/// 单张原图的最大解压字节数。
const ORIGINAL_LIMIT: u64 = 1 << 30;
/// 预分配缓冲区上限，避免伪造的清单或 ZIP 头触发过大分配。
const MAX_PREALLOC: u64 = 1 << 20;

fn read_bounded(mut reader: impl Read, hint: u64, limit: u64) -> io::Result<Option<Vec<u8>>> {
    let mut bytes = Vec::with_capacity(hint.min(limit).min(MAX_PREALLOC) as usize);
    reader
        .by_ref()
        .take(limit.saturating_add(1))
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Ok(None);
    }
    Ok(Some(bytes))
}

/// 读出参考组包的清单（不核对原文件）。
pub fn read_package(path: &Path) -> Result<PackageManifest, GroupError> {
    let mut zip = open(path)?;
    read_manifest(&mut zip)
}

fn open(path: &Path) -> Result<ZipArchive<fs::File>, GroupError> {
    let file = fs::File::open(path)?;
    ZipArchive::new(file).map_err(|_| GroupError::NotAPackage)
}

fn read_manifest(zip: &mut ZipArchive<fs::File>) -> Result<PackageManifest, GroupError> {
    let entry = zip.by_name(MANIFEST).map_err(|_| GroupError::NotAPackage)?;
    let hint = entry.size();
    if hint > MANIFEST_LIMIT {
        return Err(archive("manifest exceeds size limit"));
    }
    let Some(bytes) = read_bounded(entry, hint, MANIFEST_LIMIT)? else {
        return Err(archive("manifest exceeds size limit"));
    };
    let header: Header = serde_json::from_slice(&bytes).map_err(|_| GroupError::NotAPackage)?;
    if header.format.as_deref() != Some(FORMAT) {
        return Err(GroupError::NotAPackage);
    }
    match header.format_version {
        Some(1 | FORMAT_VERSION | CAPTURE_FORMAT_VERSION | UNNAMED_FORMAT_VERSION) => {}
        Some(v) if v > UNNAMED_FORMAT_VERSION => return Err(GroupError::UnsupportedVersion(v)),
        _ => return Err(damaged(PackageDamage::WrongFormatVersion)),
    }
    // 第 2 版起标签带身份定义与来源本地标签对应。
    let defined_tags = header.format_version >= Some(FORMAT_VERSION);
    let unnamed_allowed = header.format_version >= Some(UNNAMED_FORMAT_VERSION);
    let file: ManifestFile = serde_json::from_slice(&bytes).map_err(archive)?;
    let manifest = file.manifest;
    let mut definitions = BTreeMap::new();
    for image in &manifest.images {
        for tag in &image.snapshot.tags {
            if defined_tags && tag.definition.is_none() {
                return Err(damaged(PackageDamage::NoDefinitions));
            }
            if defined_tags
                && tag
                    .local_tag_id
                    .as_ref()
                    .is_none_or(|id| id.trim().is_empty())
            {
                return Err(damaged(PackageDamage::NoLocalMappings));
            }
            if let Some(definition) = &tag.definition {
                definition
                    .validate()
                    .map_err(|problem| damaged(PackageDamage::InvalidDefinition(problem)))?;
                if definition.namespace != tag.namespace {
                    return Err(damaged(PackageDamage::DefinitionNamespace));
                }
                if let Some(previous) = definitions.insert(&definition.id, definition)
                    && previous != definition
                {
                    return Err(damaged(PackageDamage::ConflictingDefinitions));
                }
            }
        }
    }
    manifest
        .group
        .validate(unnamed_allowed)
        .map_err(|e| match e {
            GroupError::Invalid(why) => damaged(PackageDamage::Group(why)),
            other => other,
        })?;
    // 每个截图文件名都要核对，成员没用到的也一样：导入时按它写进新参考组的目录。
    let mut capture_files = std::collections::BTreeSet::new();
    for capture in &manifest.captures {
        if !super::super::member::valid_capture_file(&capture.file) {
            return Err(damaged(PackageDamage::CaptureFileInvalid {
                file: capture.file.clone(),
            }));
        }
        if !capture_files.insert(capture.file.as_str()) {
            return Err(damaged(PackageDamage::CaptureDuplicate {
                file: capture.file.clone(),
            }));
        }
    }
    for m in &manifest.group.members {
        if manifest.image(m).is_none() && manifest.capture(m).is_none() {
            return Err(damaged(PackageDamage::MemberNoImage {
                member: m.id.clone(),
            }));
        }
    }
    Ok(manifest)
}

/// 包内一份组内截图的全部字节；与清单记录的大小或 SHA-256 不符时为损坏。
fn read_capture(
    zip: &mut ZipArchive<fs::File>,
    capture: &PackageCapture,
) -> Result<Vec<u8>, GroupError> {
    if capture.size > CAPTURE_LIMIT {
        return Err(damaged(PackageDamage::CaptureMismatch {
            file: capture.entry(),
        }));
    }
    let entry = zip.by_name(&capture.entry()).map_err(|_| {
        damaged(PackageDamage::CaptureMissing {
            file: capture.entry(),
        })
    })?;
    let Some(bytes) = read_bounded(entry, capture.size, capture.size).map_err(archive)? else {
        return Err(damaged(PackageDamage::CaptureMismatch {
            file: capture.entry(),
        }));
    };
    if bytes.len() as u64 != capture.size || sha256_hex(&bytes) != capture.sha256 {
        return Err(damaged(PackageDamage::CaptureMismatch {
            file: capture.entry(),
        }));
    }
    Ok(bytes)
}

/// 包内一份原文件的全部字节；与清单记录的大小或 SHA-256 不符时为损坏。
fn read_original(
    zip: &mut ZipArchive<fs::File>,
    image: &PackageImage,
) -> Result<Vec<u8>, GroupError> {
    if image.size > ORIGINAL_LIMIT {
        return Err(image_mismatch(&image.file));
    }
    let entry = zip
        .by_name(&image.file)
        .map_err(|_| image_missing(&image.file))?;
    let Some(bytes) = read_bounded(entry, image.size, image.size).map_err(archive)? else {
        return Err(image_mismatch(&image.file));
    };
    if bytes.len() as u64 != image.size || sha256_hex(&bytes) != image.snapshot.sha256 {
        return Err(image_mismatch(&image.file));
    }
    Ok(bytes)
}

/// 导入参考组包到 `library`，另存为新的参考组（由 [`super::ReferenceGroups::import_package`] 写入）。
/// 一并返回参考组自带的截图（文件名与字节），随新参考组写入，不进资料库。
pub(in super::super) fn import(
    path: &Path,
    library: &Library,
    catalog: Option<&crate::tag_catalog::CatalogInspection>,
) -> Result<(ReferenceGroup, CaptureFiles), GroupError> {
    let mut zip = open(path)?;
    let manifest = read_manifest(&mut zip)?;
    if let Some(catalog) = catalog {
        let definitions = manifest
            .images
            .iter()
            .flat_map(|image| image.snapshot.tags.iter())
            .filter_map(|tag| tag.definition.clone())
            .collect::<Vec<_>>();
        catalog
            .validate_content_dependencies(&definitions)
            .map_err(GroupError::library)?;
    }
    // 先核对全部原图，包有损坏时资料库里什么都不写。
    for image in &manifest.images {
        if image.size > ORIGINAL_LIMIT {
            return Err(image_mismatch(&image.file));
        }
        let entry = zip
            .by_name(&image.file)
            .map_err(|_| image_missing(&image.file))?;
        let mut hasher = Sha256::new();
        let size = io::copy(&mut entry.take(image.size.saturating_add(1)), &mut hasher)
            .map_err(archive)?;
        let sha = hex(&hasher.finalize());
        if size != image.size || sha != image.snapshot.sha256 {
            return Err(image_mismatch(&image.file));
        }
    }
    let captures = manifest
        .captures
        .iter()
        .map(|c| Ok((c.file.clone(), read_capture(&mut zip, c)?)))
        .collect::<Result<Vec<_>, GroupError>>()?;

    // 来源库中的“资料库＋参考图” → 本库的参考图。
    let mut imported: HashMap<(String, String), String> = HashMap::new();
    for image in &manifest.images {
        let origin = PackageOrigin {
            package_id: manifest.package_id.clone(),
            source_library_id: image.library_id.clone(),
            source_image_id: image.image_id.clone(),
            group_id: manifest.group.id.clone(),
            group_name: manifest.group.name.clone(),
            exported_at: manifest.exported_at,
            location: std::path::absolute(path)
                .unwrap_or_else(|_| path.to_path_buf())
                .to_string_lossy()
                .into_owned(),
        };
        let bytes = read_original(&mut zip, image)?;
        let id = library
            .import_from_package(&origin, &bytes, &image.snapshot)
            .map_err(|e| GroupError::PackageImportStopped {
                done: imported.len(),
                total: manifest.images.len(),
                cause: ImportFailure::project(e),
            })?;
        imported.insert((image.library_id.clone(), image.image_id.clone()), id);
    }

    let library_id = library.info().id.clone();
    let now = crate::library::now_ms();
    let members = manifest
        .group
        .members
        .iter()
        .map(|m| match m.source.library_image() {
            Some((source_library, source_image)) => GroupMember {
                source: MemberSource::Library {
                    library_id: library_id.clone(),
                    image_id: imported[&(source_library.to_owned(), source_image.to_owned())]
                        .clone(),
                },
                ..m.clone()
            },
            None => m.clone(),
        })
        .collect();
    let group = ReferenceGroup {
        id: new_id(),
        name: manifest.group.name.clone(),
        created_at: now,
        updated_at: now,
        members,
        imported_from_package: Some(PackageProvenance {
            package_id: manifest.package_id,
            group_id: manifest.group.id,
            exported_at: manifest.exported_at,
        }),
        restored_from: None,
    };
    // 名称已随清单核对过（read_manifest）：没有名称的包只能是允许它的版本。
    group.validate(true)?;
    Ok((group, captures))
}
