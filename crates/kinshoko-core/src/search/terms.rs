use super::RatingLabel;
use crate::approx::ApproxSource;
use crate::library::{ContentRating, TagLabel};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 搜索框里的一项：点选的标签、点选的内容分级，或直接输入的文字。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum TermInput {
    /// 从候选中点选的标签。
    Tag {
        id: String,
        /// “只这次”不展开的相近标签（`tag_id`）。
        #[serde(default)]
        dismissed: Vec<String>,
    },
    /// 直接输入的文字。
    Text {
        text: String,
        /// “只这次”不展开的相近标签（`tag_id`）。
        #[serde(default)]
        dismissed: Vec<String>,
    },
    /// 从候选中点选的内容分级（#161）：有效分级是其中任一档。内容分级不是标签，只是在搜索框里
    /// 用起来像标签。
    Rating {
        ratings: Vec<ContentRating>,
    },
    /// 自动标签未完成的图（#475）：从自动标签的状态进来，不在候选里。
    TaggingUnfinished,
    Group {
        id: String,
    },
    Folder {
        id: String,
    },
    SourceLink {
        text: String,
    },
    /// The collection time, with an inclusive lower bound and an exclusive upper bound.
    Collected {
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        after: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        before: Option<i64>,
        #[serde(rename = "withinDays", skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        within_days: Option<u32>,
    },
}

/// 搜索框里的一个条件：各项任一满足；`negate` 时排除满足的图。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConditionInput {
    pub any: Vec<TermInput>,
    #[serde(default)]
    pub negate: bool,
}

/// 画师在搜索框里组织的全部条件，各条件同时满足。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SearchInput {
    pub conditions: Vec<ConditionInput>,
    /// 精确查找：不展开相近标签。默认展开（近似查找）。
    #[serde(default)]
    pub exact: bool,
}

/// 条件树中的一项，带显示用的标签名，界面照此显示条件。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Term {
    /// 有这个有效标签，或有任一相近标签。
    Tag {
        tag: TagLabel,
        /// 近似查找展开的相近标签，与 `tag` 一起作为任一；精确查找时为空。
        #[serde(default)]
        similar: Vec<SimilarTag>,
    },
    /// 直接输入的文字：有名称或别名含这段文字的任一标签、任一相近标签、有效分级是名称含这段
    /// 文字的分级，或参考图自身的文字含它。
    Text {
        text: String,
        /// 名称或别名含这段文字的标签，按命名空间与名称排序。
        tags: Vec<TagLabel>,
        /// 近似查找展开的这些标签的相近标签（不含 `tags` 中已有的）；精确查找时为空。
        #[serde(default)]
        similar: Vec<SimilarTag>,
        /// 名称或其他叫法含这段文字的内容分级（#161）；安全模式开启时不含成人内容的分级。
        #[serde(default)]
        ratings: Vec<RatingLabel>,
    },
    /// 有效分级是其中任一档；还没有分级的图不满足。
    Rating {
        rating: RatingLabel,
    },
    /// 打不上标的图（#475）。
    TaggingUnfinished,
    /// Any current member of the referenced shared tag group.
    Group {
        id: String,
        tags: Vec<TagLabel>,
    },
    /// A folder and its descendants. Resolved workspace terms carry the owning library.
    Folder {
        id: String,
        #[serde(rename = "libraryId", skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        library_id: Option<String>,
    },
    SourceLink {
        text: String,
    },
    /// Absolute collection-time bounds in Unix milliseconds.
    Collected {
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        after: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "number")]
        before: Option<i64>,
    },
}

/// 近似查找展开出的一个相近标签。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SimilarTag {
    pub tag: TagLabel,
    /// 来自哪份近似对应表；同时有两份来源时记个人。
    pub source: ApproxSource,
    /// 这一项中与它相近的标签（`tag_id`）。“以后都不展开”把其中每一对记为“不相近”。
    pub of: Vec<String>,
}

/// 条件树中的一个条件：各项任一满足；`negate` 时排除。`any` 为空的条件谁都不满足
/// （例如点选的标签已被删除）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Condition {
    pub any: Vec<Term>,
    #[serde(default)]
    pub negate: bool,
}

/// 可见的条件树：各条件同时满足。没有条件时是全部参考图。
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ConditionTree {
    pub conditions: Vec<Condition>,
}
