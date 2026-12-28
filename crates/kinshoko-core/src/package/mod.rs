//! 单文件包的共用容器（ADR 0020、0021）：备份包与分享包都是一个 ZIP64 文件，扩展名
//! [`PACKAGE_EXTENSION`]，类型只看包内根清单 [`ROOT_MANIFEST`]，不看文件名。
//!
//! - 原图与截图按 Store 逐字节写入、写出时算 SHA-256（[`PackageWriter::add_stored`]）；清单与文本
//!   索引按 Deflate（[`PackageWriter::add_deflated`]）。
//! - 根清单带 `formatVersion`、`requiredFeatures` 与段列表。读到更新的格式版本、不认识的包类型或
//!   必需能力时是 [`PackageError::NeedsUpdate`]（「无法打开：请更新 Kinshoko」），不读残缺内容；
//!   不认识的可选段列出来，主体照常读取（[`RootManifest::unknown_optional_sections`]）。
//! - 写出先写同卷临时文件，写完核对后才改名发布（[`PackageWriter::publish`]）；取消、出错或
//!   中途丢弃时清理临时文件，原有的同名文件不动。清理失败记入运行日志。
//! - 读取时条目名只用来查找，从不当写出路径；名字不安全或重复的包整个拒绝。
//!
//! 包类型由调用方分派：[`PackageReader::kind`] 给出 [`PackageKind`]，每种类型的读写在各自的领域
//! 模块（备份包在 `backup`）。

pub(crate) mod cleanup;
mod manifest;
mod reader;
mod writer;

pub use manifest::{PackageKind, RootManifest, Section};
pub(crate) use reader::{Exactly, buffer};
pub use reader::{PackageReader, looks_like_package};
pub use writer::{PackageWriter, VolumeLimits, WriteProgress};

use std::fmt;
use std::io;

/// 单文件包的扩展名（不带点）。换名只改这里。
pub const PACKAGE_EXTENSION: &str = "ksk";
/// 包内根清单的条目名。
pub const ROOT_MANIFEST: &str = "manifest.json";
/// 根清单的 `format`。
pub const FORMAT: &str = "kinshoko.package";
/// 这个版本写出、也能读的最高容器格式版本。
pub const FORMAT_VERSION: u32 = 1;
/// FAT32 等卷的单文件上限（4 GiB − 1）。
pub const FAT32_MAX_FILE: u64 = u32::MAX as u64;

/// 读写单文件包的失败。交给界面时转成错误代码；`Display` 是日志里的中文说明。
#[derive(Debug)]
pub enum PackageError {
    /// 不是 Kinshoko 单文件包（不是 ZIP，或没有根清单）。
    NotAPackage,
    /// 由更新的 Kinshoko 写成：格式版本、包类型或必需能力不认识。
    NeedsUpdate,
    /// 包已损坏：`detail` 说明哪里（条目缺失、大小或哈希不符、清单读不懂、条目名不安全）。
    Damaged(String),
    /// 目标卷剩余空间不够：还需要 `needed` 字节，只有 `free`。
    NoSpace { needed: u64, free: u64 },
    /// 目标卷放不下这么大的单个文件（如 FAT32 的 4 GiB 上限）。
    TooLargeForVolume { size: u64, limit: u64 },
    /// 画师取消了。
    Cancelled,
    /// 写包时的文件错误。
    Write(io::Error),
    /// 读包时的文件错误。
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for PackageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAPackage => f.write_str("不是 Kinshoko 单文件包"),
            Self::NeedsUpdate => f.write_str("由更新版本的 Kinshoko 写成，请更新 Kinshoko"),
            Self::Damaged(detail) => write!(f, "单文件包已损坏：{detail}"),
            Self::NoSpace { needed, free } => {
                write!(f, "剩余空间不够：需要 {needed} 字节，只有 {free} 字节")
            }
            Self::TooLargeForVolume { size, limit } => {
                write!(f, "目标盘放不下 {size} 字节的单个文件（上限 {limit} 字节）")
            }
            Self::Cancelled => f.write_str("已取消"),
            Self::Write(e) => write!(f, "写入单文件包失败：{e}"),
            Self::Io(e) => write!(f, "读取单文件包失败：{e}"),
        }
    }
}

impl std::error::Error for PackageError {}

impl From<io::Error> for PackageError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

fn damaged(detail: impl Into<String>) -> PackageError {
    PackageError::Damaged(detail.into())
}

pub(crate) fn sha256_hex(digest: &[u8]) -> String {
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests;
