//! 备份包交给应用壳与界面的数据：导出进度、打开时的预览与取出的偏好设置。

use std::path::PathBuf;

use serde::Serialize;
use ts_rs::TS;

use super::PackagePreview;
use crate::backup::{ScopeItem, Uncovered};
use crate::package::WriteProgress;

/// 正在导出备份包时的进度：已写入与预计的字节数。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PackageProgress {
    #[ts(type = "number")]
    pub done_bytes: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
}

impl From<WriteProgress> for PackageProgress {
    fn from(p: WriteProgress) -> Self {
        PackageProgress {
            done_bytes: p.done_bytes,
            total_bytes: p.total_bytes,
        }
    }
}

/// 打开备份包时给恢复对话框的内容：包里有什么、本机已有的副本、偏好设置默认勾不勾。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct BackupPackageView {
    pub path: PathBuf,
    pub preview: PackagePreview,
    pub copies: crate::backup::RestoredCopies,
    /// 本机的偏好还和新装时一样时为真（ADR 0019）；有没有登记图库不影响。
    pub settings_default: bool,
}

/// 打开一个 Kinshoko 文件：按根清单的包类型分派（ADR 0019）。备份包带上恢复对话框的内容；
/// 分享包只给路径，内容由导入确认去读，读不了的原因也在那里说。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum OpenedPackage {
    Backup { view: Box<BackupPackageView> },
    Library { path: PathBuf },
}

/// 从备份包取出的偏好设置包：交给偏好设置的恢复流程，`fingerprint` 防止确认后换包。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ExtractedSettings {
    pub path: PathBuf,
    pub fingerprint: String,
}

/// 导出的结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PackageExportReport {
    pub path: PathBuf,
    pub package_id: String,
    pub snapshot_id: String,
    /// 包文件的字节数。
    #[ts(type = "number")]
    pub bytes: u64,
    pub originals: u32,
    pub libraries: Vec<ScopeItem>,
    pub groups: Vec<ScopeItem>,
    pub settings: bool,
    /// 范围算出时就没包含的内容（读不懂的参考组、引用的图库不在本机）：导出照常完成，界面要说出来。
    pub uncovered: Vec<Uncovered>,
}
