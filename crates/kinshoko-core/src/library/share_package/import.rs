//! 导入：预览读取、原图核对与写入新图库。

use super::*;
use crate::library::{ImageEdit, Library, PackageOrigin, edit};
use crate::tag_catalog::CatalogInspection;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// 只读分享包预览；不核对每份原图的字节。
pub fn read_share_package(path: &Path) -> Result<SharePackagePreview, SharePackageError> {
    let reader = PackageReader::open(path)?;
    let ReadContent {
        content, skipped, ..
    } = read_content(&reader)?;
    let package_id = reader.manifest().package_id.clone();
    if package_id.trim().is_empty() {
        return Err(damaged("manifest.json: empty packageId"));
    }
    Ok(SharePackagePreview {
        package_id: Some(package_id),
        library_name: content.library_name,
        image_count: content.images.len() as u64,
        total_bytes: content.images.iter().map(|image| image.size).sum(),
        skipped_sections: skipped,
        smart_folder_needs: Vec::new(),
    })
}

impl ShareImage {
    fn copy_original(
        &self,
        reader: &PackageReader,
        out: &mut dyn io::Write,
        check: impl FnMut() -> Result<(), PackageError>,
    ) -> Result<(), SharePackageError> {
        reader
            .copy_checked(&self.file, out, self.size, check)
            .map_err(|error| match error {
                PackageError::Io(error) => entry_error(&self.file, error),
                other => other.into(),
            })
    }
}

// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
fn verify_originals(
    reader: &PackageReader,
    content: &ShareContent,
    mut progress: impl FnMut(u64) -> Result<(), PackageError>,
) -> Result<(), SharePackageError> {
    let mut done_bytes = 0u64;
    for image in &content.images {
        let mut hash = Sha256::new();
        image.copy_original(reader, &mut hash, || progress(done_bytes))?;
        if format!("{:x}", hash.finalize()) != image.snapshot.sha256 {
            return Err(damaged(format!("{}: 原图校验不符", image.file)));
        }
        done_bytes = done_bytes.saturating_add(image.size);
        progress(done_bytes)?;
    }
    Ok(())
}

// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
fn create_folders(
    library: &Library,
    content: &ShareContent,
    mut check: impl FnMut() -> Result<(), PackageError>,
) -> Result<HashMap<String, String>, SharePackageError> {
    let mut by_parent: BTreeMap<Option<String>, Vec<&ShareFolder>> = BTreeMap::new();
    for folder in &content.folders {
        by_parent
            .entry(folder.parent_id.clone())
            .or_default()
            .push(folder);
    }
    for folders in by_parent.values_mut() {
        folders.sort_by_key(|folder| folder.ord);
    }
    let mut mapped = HashMap::new();
    let mut queue: Vec<(Option<String>, Option<String>)> = vec![(None, None)];
    while let Some((source_parent, new_parent)) = queue.pop() {
        let Some(children) = by_parent.get(&source_parent) else {
            continue;
        };
        for folder in children {
            check()?;
            let id = library.create_folder(&folder.name, new_parent.as_deref())?;
            mapped.insert(folder.id.clone(), id.clone());
            queue.push((Some(folder.id.clone()), Some(id)));
        }
    }
    if mapped.len() != content.folders.len() {
        return Err(damaged("content.json: 文件夹结构有环"));
    }
    Ok(mapped)
}

/// 把分享包导入到已经建好的空资料库。先核对全部原图；任一损坏时什么都不写。
/// 文件夹、标签、分级、备注与来源链接按包内快照恢复；安全模式不筛掉恢复过程。
pub fn import_share_package(
    path: &Path,
    library: &Library,
    catalog: Option<&CatalogInspection>,
    progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
) -> Result<(), SharePackageError> {
    PackageReader::open(path)?.import_share_into(path, library, catalog, progress)
}

impl PackageReader {
    /// 在建库前复核预览身份。文件已换时返回 None，匹配时保留这次打开的文件。
    pub fn open_confirmed_share(
        path: &Path,
        package_id: &str,
    ) -> Result<Option<Self>, SharePackageError> {
        let reader = Self::open(path)?;
        if package_id.trim().is_empty() || reader.manifest().package_id != package_id {
            return Ok(None);
        }
        Ok(Some(reader))
    }

    /// path 只用于记录来源，读取和校验都使用同一份已打开的文件。
    pub fn import_share_into(
        self,
        path: &Path,
        library: &Library,
        catalog: Option<&CatalogInspection>,
        progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
    ) -> Result<(), SharePackageError> {
        import_from_reader(self, path, library, catalog, progress, false)
    }

    /// Only for an unpublished library that will be discarded on any failure.
    pub fn import_staged_share(
        self,
        path: &Path,
        library: &Library,
        catalog: Option<&CatalogInspection>,
        progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
    ) -> Result<(), SharePackageError> {
        import_from_reader(self, path, library, catalog, progress, true)
    }
}

fn import_from_reader(
    reader: PackageReader,
    path: &Path,
    library: &Library,
    catalog: Option<&CatalogInspection>,
    progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
    staged: bool,
) -> Result<(), SharePackageError> {
    let ReadContent {
        content,
        smart_folders,
        ..
    } = read_content(&reader)?;
    if let Some(catalog) = catalog {
        let definitions = content
            .images
            .iter()
            .flat_map(|image| image.snapshot.tags.iter())
            .filter_map(|tag| tag.definition.clone())
            .chain(
                smart_folders
                    .iter()
                    .flat_map(|section| section.tags().iter().cloned()),
            )
            .collect::<Vec<_>>();
        catalog.validate_content_dependencies(&definitions)?;
    }
    let mut state = ShareProgress {
        done_bytes: 0,
        total_bytes: content.images.iter().map(|image| image.size).sum(),
        done_files: 0,
        total_files: content.images.len() as u64,
    };
    progress(state)?;
    // Keep the displayed total equal to the package size. Count files as written.
    verify_originals(&reader, &content, |verified| {
        state.done_bytes = verified / 2;
        progress(state)
    })?;
    let folders = create_folders(library, &content, || progress(state))?;
    let package_id = reader.manifest().package_id.clone();
    let location = std::path::absolute(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned();
    let mut written = 0;
    let mut by_folder: HashMap<String, Vec<String>> = HashMap::new();
    let limit = if staged {
        Library::SHARE_BATCH_ITEMS
    } else {
        1
    };
    let mut remaining = content.images.as_slice();
    while !remaining.is_empty() {
        let mut batch = Vec::new();
        let mut size = 0u64;
        for image in remaining.iter().take(limit) {
            if !batch.is_empty() && size.saturating_add(image.size) > 32 << 20 {
                break;
            }
            if staged {
                progress(state)?;
            }
            let mut bytes = crate::package::buffer(image.size);
            image.copy_original(&reader, &mut bytes, || progress(state))?;
            let origin = PackageOrigin {
                package_id: package_id.clone(),
                source_library_id: content.library_id.clone(),
                source_image_id: image.id.clone(),
                // package_import 的参考组字段在分享包里记来源图库：它不是参考组包。
                group_id: content.library_id.clone(),
                group_name: content.library_name.clone(),
                exported_at: content.exported_at,
                location: location.clone(),
            };
            size += image.size;
            batch.push((origin, bytes, image.snapshot.clone()));
        }
        let (images, rest) = remaining.split_at(batch.len());
        remaining = rest;
        let results = if staged {
            library.commit_share_batch(batch)
        } else {
            let (origin, bytes, snapshot) = &batch[0];
            vec![library.import_from_package(origin, bytes, snapshot)]
        };
        for (image, result) in images.iter().zip(results) {
            let imported = result.map_err(|cause| SharePackageError::ImageNotImported {
                file: image.file.clone(),
                cause,
            })?;
            written += image.size;
            state.done_files += 1;
            // Reserve the final percent until memberships and smart folders are committed.
            state.done_bytes = state.total_bytes / 2 + written * 49 / 100;
            progress(state)?;
            for folder in &image.folders {
                if let Some(new_folder) = folders.get(folder) {
                    by_folder
                        .entry(new_folder.clone())
                        .or_default()
                        .push(imported.clone());
                }
            }
        }
    }
    for (folder, ids) in by_folder {
        progress(state)?;
        edit::edit_in(
            &library.inner,
            &ids,
            &[ImageEdit::AddToFolder { folder_id: folder }],
            true,
        )?;
    }
    // 图片的标签已经按定义建好：智能文件夹按同一套定义找到同一个本库标签。
    if let Some(section) = smart_folders {
        progress(state)?;
        section.import(library, folders)?;
    }
    state.done_bytes = state.total_bytes;
    progress(state)?;
    Ok(())
}
