//! 导入：预览读取、原图核对与写入新图库。

use super::*;
use crate::library::{ImageEdit, Library, PackageOrigin, edit};
use crate::tag_catalog::CatalogInspection;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::io;
use std::path::Path;

/// 只读分享包预览；不核对每份原图的字节。
pub fn read_share_package(path: &Path) -> Result<SharePackagePreview, SharePackageError> {
    let reader = PackageReader::open(path)?;
    let ReadContent {
        content, skipped, ..
    } = read_content(&reader)?;
    Ok(SharePackagePreview {
        library_name: content.library_name,
        image_count: content.images.len() as u64,
        total_bytes: content.images.iter().map(|image| image.size).sum(),
        skipped_sections: skipped,
        smart_folder_needs: Vec::new(),
    })
}

struct HashWriter {
    hasher: Sha256,
    written: u64,
}
impl io::Write for HashWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.hasher.update(buf);
        self.written += buf.len() as u64;
        Ok(buf.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
fn verify_originals(
    reader: &PackageReader,
    content: &ShareContent,
    progress: &mut dyn FnMut(ShareProgress) -> Result<(), PackageError>,
) -> Result<(), SharePackageError> {
    let total_bytes = content.images.iter().map(|image| image.size).sum();
    let total_files = content.images.len() as u64;
    let mut done_bytes = 0u64;
    for (index, image) in content.images.iter().enumerate() {
        let mut hash = HashWriter {
            hasher: Sha256::new(),
            written: 0,
        };
        // copy_into 一次写完整条目；逐字节哈希在此核对，失败时不写任何资料库内容。
        reader
            .copy_into(&image.file, &mut hash, image.size)
            .map_err(|e| damaged(format!("{}: {e}", image.file)))?;
        let sha = crate::package::sha256_hex(&hash.hasher.finalize());
        if hash.written != image.size || sha != image.snapshot.sha256 {
            return Err(damaged(format!("{}: 原图校验不符", image.file)));
        }
        done_bytes = done_bytes.saturating_add(image.size);
        progress(ShareProgress {
            done_bytes,
            total_bytes,
            done_files: index as u64 + 1,
            total_files,
        })?;
    }
    Ok(())
}

// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
fn create_folders(
    library: &Library,
    content: &ShareContent,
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
    let reader = PackageReader::open(path)?;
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
    progress(ShareProgress {
        done_bytes: 0,
        total_bytes: content.images.iter().map(|image| image.size).sum(),
        done_files: 0,
        total_files: content.images.len() as u64,
    })?;
    verify_originals(&reader, &content, progress)?;
    let folders = create_folders(library, &content)?;
    let package_id = reader.manifest().package_id.clone();
    let location = std::path::absolute(path)
        .unwrap_or_else(|_| path.to_path_buf())
        .to_string_lossy()
        .into_owned();
    let total_bytes = content.images.iter().map(|image| image.size).sum();
    let total_files = content.images.len() as u64;
    let mut by_folder: HashMap<String, Vec<String>> = HashMap::new();
    for image in &content.images {
        // 核对阶段结束后进度不再前进，但写库可能更慢：每写一张仍调一次回调，让取消能及时生效。
        progress(ShareProgress {
            done_bytes: total_bytes,
            total_bytes,
            done_files: total_files,
            total_files,
        })?;
        let bytes = reader
            .read(&image.file, image.size)
            .map_err(|e| damaged(format!("{}: {e}", image.file)))?;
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
        let imported = library
            .import_from_package(&origin, &bytes, &image.snapshot)
            .map_err(|cause| SharePackageError::ImageNotImported {
                file: image.file.clone(),
                cause,
            })?;
        for folder in &image.folders {
            if let Some(new_folder) = folders.get(folder) {
                by_folder
                    .entry(new_folder.clone())
                    .or_default()
                    .push(imported.clone());
            }
        }
    }
    for (folder, ids) in by_folder {
        edit::edit_in(
            &library.inner,
            &ids,
            &[ImageEdit::AddToFolder { folder_id: folder }],
            true,
        )?;
    }
    // 图片的标签已经按定义建好：智能文件夹按同一套定义找到同一个本库标签。
    if let Some(section) = smart_folders {
        section.import(library, folders)?;
    }
    Ok(())
}
