//! 准备模型与导入模型包的失败，按阶段分开：下载、改写为分块注意力、准备（下载后校验）、导入。
//! 交给界面时换成错误代码（error_projection/convert/tagging.rs），`Display` 是运行日志里的说明。

use std::{fmt, io};

/// 下载模型文件失败。不写下载地址：仓库名与文件名带精度字样，画师用不上（#143）。
#[derive(Debug)]
pub enum DownloadError {
    /// 服务器拒绝了请求（HTTP 状态码）。
    Refused(u16),
    /// 网络库给的错误种类与说明（英文）。
    Failed(String),
    /// 暂停、取消或停止打断了下载。
    Stopped,
    Interrupted(io::Error),
    Incomplete {
        done: u64,
        total: u64,
    },
    /// 写本机文件失败。
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for DownloadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(status) => write!(f, "下载失败：服务器返回 {status}"),
            Self::Failed(detail) => write!(f, "下载失败：{detail}"),
            Self::Stopped => f.write_str("下载已停止"),
            Self::Interrupted(e) => write!(f, "下载中断：{e}"),
            Self::Incomplete { done, total } => {
                write!(f, "下载中断：只收到 {done} / {total} 字节")
            }
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for DownloadError {}

impl From<io::Error> for DownloadError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

/// 在本机把模型改写为分块注意力失败；下载后与导入后都要改写。`model` 是模型名称。
#[derive(Debug)]
pub enum RewriteError {
    Failed {
        model: String,
        detail: io::Error,
    },
    /// 改写结果与测过的改写不同；`sha` 是这次的结果，只进日志。
    Mismatch {
        model: String,
        sha: String,
    },
    /// 读写本机文件失败。
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for RewriteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Failed { model, detail } => write!(f, "改写 {model} 失败：{detail}"),
            Self::Mismatch { model, sha } => write!(f, "{model} 改写结果校验失败（{sha}）"),
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for RewriteError {}

impl From<io::Error> for RewriteError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

/// 准备模型（下载、校验、改写）失败。`model` 是模型名称。
#[derive(Debug)]
pub enum PrepareError {
    DirFailed(io::Error),
    Download(DownloadError),
    Unreadable(io::Error),
    /// 下载的模型与固定的哈希不符，已删除。
    ChecksumFailed {
        model: String,
    },
    /// 下载的词表与固定的哈希不符，已删除。
    TagsChecksumFailed {
        model: String,
    },
    Rewrite(RewriteError),
    Incomplete {
        model: String,
    },
    /// 写本机文件失败。
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for PrepareError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DirFailed(e) => write!(f, "无法建立模型目录：{e}"),
            Self::Download(e) => e.fmt(f),
            Self::Unreadable(e) => write!(f, "无法读取模型：{e}"),
            Self::ChecksumFailed { model } => {
                write!(f, "{model} 校验失败，已删除，稍后重新下载")
            }
            Self::TagsChecksumFailed { model } => {
                write!(f, "{model} 的词表校验失败，已删除，稍后重新下载")
            }
            Self::Rewrite(e) => e.fmt(f),
            Self::Incomplete { model } => write!(f, "{model} 准备后仍不完整"),
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for PrepareError {}

impl From<io::Error> for PrepareError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<DownloadError> for PrepareError {
    fn from(e: DownloadError) -> Self {
        Self::Download(e)
    }
}

impl From<RewriteError> for PrepareError {
    fn from(e: RewriteError) -> Self {
        Self::Rewrite(e)
    }
}

/// 从文件导入模型包失败。`file` 是包里的文件名，`model` 是模型名称。
#[derive(Debug)]
pub enum ImportError {
    Unopenable(io::Error),
    NotZip(zip::result::ZipError),
    /// 读包里的条目失败（zip 或文件读取的错误）。
    Unreadable(Box<dyn std::error::Error + Send + Sync>),
    ManyModels,
    NoModel,
    NoTags {
        file: &'static str,
    },
    TagsInvalid {
        file: &'static str,
    },
    /// 包里的模型文件大小对不上任何内置模型。
    Unsupported {
        file: String,
    },
    DirFailed(io::Error),
    UnpackFailed(io::Error),
    /// 大小对得上，哈希对不上。
    Damaged {
        file: String,
    },
    TagsMismatch {
        file: &'static str,
        model: String,
    },
    InstallFailed(io::Error),
    Rewrite(RewriteError),
    Incomplete {
        model: String,
    },
    /// 写本机文件失败。
    Io(io::Error),
}

// 不上界面：交给界面时转成错误代码（error_projection/convert/tagging.rs），Display 只进日志
impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unopenable(e) => write!(f, "无法打开模型包：{e}"),
            Self::NotZip(e) => write!(f, "无法读取模型包（不是 zip）：{e}"),
            Self::Unreadable(e) => write!(f, "无法读取模型包：{e}"),
            Self::ManyModels => f.write_str("模型包里有不止一个模型文件（.onnx）"),
            Self::NoModel => f.write_str("模型包里没有模型文件（.onnx）"),
            Self::NoTags { file } => write!(f, "模型包里没有词表 {file}"),
            Self::TagsInvalid { file } => write!(f, "模型包里的词表 {file} 格式不对"),
            Self::Unsupported { file } => {
                write!(f, "模型包里的 {file} 不是 Kinshoko 支持的模型")
            }
            Self::DirFailed(e) => write!(f, "无法建立模型目录：{e}"),
            Self::UnpackFailed(e) => write!(f, "解压模型失败：{e}"),
            Self::Damaged { file } => write!(
                f,
                "模型包校验失败：{file} 已损坏，或不是 Kinshoko 支持的版本"
            ),
            Self::TagsMismatch { file, model } => write!(
                f,
                "模型包里的词表 {file} 与 {model} 不配套（内容、顺序或行数不同）"
            ),
            Self::InstallFailed(e) => write!(f, "无法安装模型：{e}"),
            Self::Rewrite(e) => e.fmt(f),
            Self::Incomplete { model } => write!(f, "{model} 导入后仍不完整"),
            Self::Io(e) => e.fmt(f),
        }
    }
}

impl std::error::Error for ImportError {}

impl From<io::Error> for ImportError {
    fn from(e: io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<RewriteError> for ImportError {
    fn from(e: RewriteError) -> Self {
        Self::Rewrite(e)
    }
}
