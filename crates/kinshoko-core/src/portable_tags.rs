//! Content dependencies explain identities without carrying application preferences.
use std::fmt;

use crate::library::{LocalizedName, TagAlias, TagNamespace};
use crate::tag_catalog::ExternalTagIdentity;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A shared identity's content definition. Resolved display preferences never belong here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PortableTagDefinition {
    pub id: String,
    pub namespace: TagNamespace,
    pub default_names: Vec<LocalizedName>,
    pub aliases: Vec<TagAlias>,
    pub external: Vec<ExternalTagIdentity>,
}

/// A library's explicit local correspondence. Initial local definitions may still acquire an
/// external correspondence during first enrollment; published application choices are authoritative.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PortableTagBinding {
    pub local_tag_id: String,
    pub definition: PortableTagDefinition,
    pub authoritative: bool,
}

/// 一份内容定义哪里不对（#872）。交给界面时由 `error_projection` 换成错误代码。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InvalidTagDefinition {
    /// 统一标签身份为空、过长或含有字母数字、`-`、`_` 以外的字符。
    Identity,
    /// 默认名称或语言为空，或同一语言出现两次。
    DefaultNames,
    /// 别名为空，或标了空的语言。
    Alias,
    /// 外部对应的词表或名称为空。
    ExternalMapping,
}

// 不上界面：原因交给界面时转成错误代码（error_projection），Display 只进日志
impl fmt::Display for InvalidTagDefinition {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Identity => "统一标签身份无效",
            Self::DefaultNames => "标签默认名称无效或语言重复",
            Self::Alias => "标签别名无效",
            Self::ExternalMapping => "标签外部对应无效",
        })
    }
}

impl std::error::Error for InvalidTagDefinition {}

impl PortableTagDefinition {
    pub fn validate(&self) -> Result<(), InvalidTagDefinition> {
        if self.id.is_empty()
            || self.id.len() > 128
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(InvalidTagDefinition::Identity);
        }
        let mut languages = std::collections::BTreeSet::new();
        for name in &self.default_names {
            if name.lang.trim().is_empty()
                || name.name.trim().is_empty()
                || !languages.insert(&name.lang)
            {
                return Err(InvalidTagDefinition::DefaultNames);
            }
        }
        for alias in &self.aliases {
            if alias.name.trim().is_empty()
                || alias.lang.as_ref().is_some_and(|l| l.trim().is_empty())
            {
                return Err(InvalidTagDefinition::Alias);
            }
        }
        if self
            .external
            .iter()
            .any(|e| e.vocabulary.trim().is_empty() || e.name.trim().is_empty())
        {
            return Err(InvalidTagDefinition::ExternalMapping);
        }
        Ok(())
    }
}
