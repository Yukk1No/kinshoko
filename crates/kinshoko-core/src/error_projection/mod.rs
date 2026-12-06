//! Serializable error codes and parameters for application data and backups.
//! Domain operations keep their own error types until a caller needs this projection.

mod convert;
mod failure;
mod family;
mod kind;
#[cfg(test)]
mod tests;

pub use failure::Failure;
pub use family::{ErrorFamily, ErrorMetadata};
pub use kind::ErrorKind;

/// 写进文件的原因（备份计划、备份清单）：新写的是错误代码；旧版本写下的是中文句子，读回来照原样显示。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize, ts_rs::TS)]
#[serde(untagged)]
#[ts(export)]
pub enum StoredReason {
    Code(ErrorKind),
    Text(String),
}
