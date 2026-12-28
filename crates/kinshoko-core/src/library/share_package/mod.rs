//! 分享包（ADR 0019）：整份资料库交给他人使用的单文件包。
//!
//! 包内只有可见参考图的原图与导出时的整理结果快照：标签、分级、文件夹、备注、来源链接。
//! 回收站、本机绝对路径、后台任务、其他资料库与应用偏好永远不进入这里；安全模式只管屏幕显示，
//! 不裁切导出内容。整理信息是快照，不带编辑历史。

use super::{Error, ImageSnapshot};
use crate::package::{PackageError, PackageKind, PackageReader};
use crate::tag_catalog::CatalogError;
use serde::{Deserialize, Serialize};
use std::fmt;
use std::io;
use std::path::PathBuf;
use ts_rs::TS;

mod export;
mod import;
mod smart_folders;
#[cfg(test)]
mod tests;

pub use import::{import_share_package, read_share_package};

const CONTENT: &str = "library/content.json";
const ORIGINALS: &str = "originals/";
const CONTENT_VERSION: u32 = 1;
const CONTENT_LIMIT: u64 = 256 << 20;
const SECTIONS: [&str; 3] = ["content", "originals", smart_folders::SECTION];

/// 分享包导出时的隐私选择。备注与来源链接默认带上，导出前可以取消。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShareExportOptions {
    pub include_notes: bool,
    pub include_source_links: bool,
}

impl Default for ShareExportOptions {
    fn default() -> Self {
        Self {
            include_notes: true,
            include_source_links: true,
        }
    }
}

/// 分享包预览：只有总张数与体积，不列图片。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SharePackagePreview {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub package_id: Option<String>,
    pub library_name: String,
    #[ts(type = "number")]
    pub image_count: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
    /// 这个版本不认识、会跳过的可选段。
    #[serde(default)]
    pub skipped_sections: Vec<String>,
    /// 只在导出前的预览里有：每个要带上备注或来源链接才能带上的智能文件夹一项，不带名字。
    #[serde(default)]
    pub smart_folder_needs: Vec<SmartFolderNeeds>,
}

/// 一个智能文件夹要原样带上，这次导出得带上什么（连同上面各级的条件）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SmartFolderNeeds {
    pub notes: bool,
    pub source_links: bool,
}

/// 分享包读写字节进度。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShareProgress {
    #[ts(type = "number")]
    pub done_bytes: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub done_files: u64,
    #[ts(type = "number")]
    pub total_files: u64,
}

/// 分享包读写的失败。交给界面时转成错误代码；`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum SharePackageError {
    Package(PackageError),
    Library(Error),
    Catalog(CatalogError),
    /// 内容清单或包内数据不符合分享包格式。
    Damaged(String),
    ContentTooLarge,
    /// 导出期间原图内容变了。
    OriginalChanged {
        path: PathBuf,
    },
    /// 导入的一张图没能进库。
    ImageNotImported {
        file: String,
        cause: Error,
    },
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for SharePackageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Package(e) => e.fmt(f),
            Self::Library(e) => e.fmt(f),
            Self::Catalog(e) => e.fmt(f),
            Self::ContentTooLarge => write!(f, "内容清单超过单个分享包的上限"),
            Self::Damaged(detail) => write!(f, "分享包已损坏：{detail}"),
            Self::OriginalChanged { path } => {
                write!(f, "导出期间原图内容变了：{}", path.display())
            }
            Self::ImageNotImported { file, cause } => {
                write!(f, "分享包里的 {file} 没能进库：{cause}")
            }
            Self::Io(e) => write!(f, "读写分享包失败：{e}"),
        }
    }
}
impl std::error::Error for SharePackageError {}
impl From<PackageError> for SharePackageError {
    fn from(error: PackageError) -> Self {
        Self::Package(error)
    }
}
impl From<Error> for SharePackageError {
    fn from(error: Error) -> Self {
        Self::Library(error)
    }
}
impl From<CatalogError> for SharePackageError {
    fn from(error: CatalogError) -> Self {
        Self::Catalog(error)
    }
}
impl From<io::Error> for SharePackageError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

fn entry_error(name: &str, error: io::Error) -> SharePackageError {
    // PackageReader synthesizes NotFound for a missing entry and InvalidData
    // for size/CRC errors. Deflate reports malformed streams as InvalidInput.
    use io::ErrorKind::{InvalidData, InvalidInput, NotFound, UnexpectedEof};
    match error.kind() {
        InvalidData | InvalidInput | NotFound | UnexpectedEof if error.raw_os_error().is_none() => {
            damaged(format!("{name}: {error}"))
        }
        _ => SharePackageError::Io(error),
    }
}

fn damaged(detail: impl Into<String>) -> SharePackageError {
    SharePackageError::Damaged(detail.into())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ShareFolder {
    id: String,
    name: String,
    parent_id: Option<String>,
    ord: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ShareImage {
    id: String,
    file: String,
    #[serde(default)]
    size: u64,
    folders: Vec<String>,
    snapshot: ImageSnapshot,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ShareContent {
    content_version: u32,
    library_id: String,
    library_name: String,
    exported_at: i64,
    images: Vec<ShareImage>,
    folders: Vec<ShareFolder>,
    /// 可选段（ADR-0021）：旧版不认识这个字段，读包时忽略它。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    smart_folders: Option<serde_json::Value>,
}

struct ReadContent {
    content: ShareContent,
    smart_folders: Option<smart_folders::SharedSmartFolders>,
    skipped: Vec<String>,
}

// 不上界面：detail 只进日志，界面只显示「图库文件已损坏」
fn read_content(reader: &PackageReader) -> Result<ReadContent, SharePackageError> {
    if reader.kind()? != PackageKind::Library {
        return Err(PackageError::NotAPackage.into());
    }
    reader.manifest().require(&[], &SECTIONS)?;
    let mut skipped = reader.manifest().unknown_optional_sections(&SECTIONS);
    let bytes = reader
        .read(CONTENT, CONTENT_LIMIT)
        .map_err(|e| entry_error(CONTENT, e))?;
    let content: ShareContent =
        serde_json::from_slice(&bytes).map_err(|e| damaged(format!("{CONTENT}: {e}")))?;
    if content.content_version > CONTENT_VERSION {
        return Err(PackageError::NeedsUpdate.into());
    }
    // library_name 只是来源图库的显示名：它可以合法地带 '/' 等字符，
    // 能不能当文件夹名由接收方建库时校验，这里不拒绝。
    if content.content_version == 0 {
        return Err(damaged("content.json: 内容版本无效"));
    }
    let mut ids = std::collections::BTreeSet::new();
    let mut files = std::collections::BTreeSet::new();
    for image in &content.images {
        if !ids.insert(image.id.as_str()) || !files.insert(image.file.as_str()) {
            return Err(damaged("content.json: 参考图或原文件重复"));
        }
        if !image.file.starts_with(ORIGINALS) || !reader.contains(&image.file) {
            return Err(damaged(format!("{}: 原文件不在包里", image.file)));
        }
        if reader.size(&image.file) != Some(image.size) {
            return Err(damaged(format!("{}: 原文件大小不符", image.file)));
        }
        if image.snapshot.sha256.len() != 64 {
            return Err(damaged(format!("{}: 原图校验值无效", image.file)));
        }
    }
    let folder_ids: std::collections::BTreeSet<_> = content
        .folders
        .iter()
        .map(|folder| folder.id.as_str())
        .collect();
    if folder_ids.len() != content.folders.len()
        || content.folders.iter().any(|folder| {
            folder.id.trim().is_empty()
                || folder.name.trim().is_empty()
                || folder
                    .parent_id
                    .as_deref()
                    .is_some_and(|parent| !folder_ids.contains(parent) || parent == folder.id)
        })
        || content.images.iter().any(|image| {
            image
                .folders
                .iter()
                .any(|folder| !folder_ids.contains(folder.as_str()))
        })
    {
        return Err(damaged("content.json: 文件夹结构无效"));
    }
    let smart_folders = match &content.smart_folders {
        Some(value) => {
            let parsed = smart_folders::parse(value, &content.folders)?;
            if parsed.is_none() && !skipped.iter().any(|name| name == smart_folders::SECTION) {
                skipped.push(smart_folders::SECTION.into());
            }
            parsed
        }
        None => None,
    };
    Ok(ReadContent {
        content,
        smart_folders,
        skipped,
    })
}
