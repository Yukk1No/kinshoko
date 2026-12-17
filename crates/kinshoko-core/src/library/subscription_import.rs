//! 订阅收进来的作品页（#368）：原图走普通导入的写入顺序，来源层按 `<订阅来源>:<作品 id>` 写入。
//!
//! - 来源链接指向作品页；作者与作品标签是来源名称（ADR-0012 的思路，来源名称记为 [`PIXIV`]），
//!   作者在「作者」命名空间。作者只来自来源与人工，不从文字推测。
//! - 来源标为成人的作品记为 explicit 分级事实；pixiv 的 R-18 标签只体现为分级，不作为标签进库
//!   （[`AdultMark`]）。热度标记（`オリジナル10000users入り`）不是作品内容，也不进库（[`is_popularity_mark`]）。
//! - 作品标签的简体中文译名（pixiv 的 `translated_name`）与内置翻译表的对齐见 [`work_tags`]。
//! - 不碰人工整理；同一页再次收进来只刷新这一层。

use rusqlite::{Transaction, params};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Error;
use super::rating::ContentRating;
use super::rating::adult_mark::AdultMark;
use super::tags::{self, FactSource, SourceTag, TagNamespace, TagRef};

mod upgrade;
mod work_tags;

pub(super) use upgrade::upgrade_existing;
pub(super) use work_tags::PIXIV_TRANSLATION;

/// pixiv 带来的来源名称。
pub(super) const PIXIV: &str = "pixiv";

/// 来源上的一个作品标签。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkTag {
    /// 原文。
    pub name: String,
    /// 来源给的简体中文译名（pixiv 的 `translated_name`）；没有时为空。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub translated_name: Option<String>,
}

/// 没有译名的标签。
impl From<&str> for WorkTag {
    fn from(name: &str) -> WorkTag {
        WorkTag {
            name: name.to_owned(),
            translated_name: None,
        }
    }
}

/// 订阅收进来的一页作品。多页作品每页一张参考图，各自一份。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubscriptionPage {
    /// 订阅来源，例如 `pixiv`。
    pub source: String,
    /// 作品在来源里的 id。
    pub work_id: String,
    /// 第几页，从 0 开始。
    pub page: u32,
    /// 原文件名，例如 `12345_p0.png`。
    pub original_name: String,
    /// 作品页链接。
    pub page_url: String,
    /// 作者名；来源没给时为空。
    pub author: Option<String>,
    /// 来源上的作品标签。
    pub tags: Vec<WorkTag>,
    /// 来源把作品标为成人内容（pixiv 的 R-18 / R-18G）。
    pub explicit: bool,
    /// 收集时间（Unix 毫秒）：来源上的发布时间。
    pub collected_at: i64,
}

impl SubscriptionPage {
    pub(super) fn fact_source(&self) -> FactSource {
        FactSource::subscription(&self.source, &self.work_id)
    }

    /// 来源记录的位置：作品页加页码，同一作品的各页各占一条。
    pub(super) fn location(&self) -> String {
        format!("{}#p{}", self.page_url, self.page)
    }
}

/// 作为标签进库的作品标签：去掉 R-18 与热度标记。
fn tags_to_keep(tags: &[WorkTag]) -> impl Iterator<Item = &WorkTag> {
    tags.iter().filter(|t| {
        AdultMark::of(&t.name).is_none_or(AdultMark::keeps_tag) && !is_popularity_mark(&t.name)
    })
}

/// pixiv 的热度标记：收藏数过了某个门槛的作品带的标签，如 `10000users入り`、`ブルーアーカイブ500users入り`。
/// 全角、大小写不论（`1000Users入り`、`１０００ｕｓｅｒｓ入り`），数字与 `users` 之间可以有空格。
// 不上界面：pixiv 标签的固定写法，只用来认出它。
pub(in crate::library) fn is_popularity_mark(name: &str) -> bool {
    use unicode_normalization::UnicodeNormalization;
    let folded = name.trim().nfkc().collect::<String>().to_lowercase();
    let Some(head) = folded
        .strip_suffix("users入り")
        .or_else(|| folded.strip_suffix("user入り"))
    else {
        return false;
    };
    head.trim_end().ends_with(|c: char| c.is_ascii_digit())
}

/// 写入（或刷新）这一页的来源层，仍处在原图的提交事务中；返回新的词表修订号。
pub(super) fn commit(
    tx: &Transaction,
    translations: &tags::TranslationIndex,
    page: &SubscriptionPage,
    image_id: &str,
    now: i64,
) -> Result<i64, Error> {
    let source = page.fact_source();
    tx.execute(
        "INSERT INTO image_source (image_id, source, location, recorded_at, url)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (image_id, source, location) DO UPDATE SET url = excluded.url",
        params![
            image_id,
            source.as_str(),
            page.location(),
            now,
            page.page_url
        ],
    )?;
    let mut source_tags = Vec::new();
    // 作者名不翻译，原文就是来源名称。
    let author = page
        .author
        .iter()
        .map(|a| tags::resolve_source_named(tx, TagNamespace::Artist, a, PIXIV));
    let general = tags_to_keep(&page.tags).map(|t| work_tags::resolve(tx, translations, t));
    for resolved in author.chain(general) {
        match resolved {
            Ok(id) => source_tags.push(SourceTag {
                tag: TagRef::Id { id },
                score: None,
            }),
            // 空白或不合规的原文、对上不止一个标签的叫法跳过，不拦整页。
            Err(Error::InvalidTagName | Error::AmbiguousTag(_)) => {}
            Err(e) => return Err(e),
        }
    }
    tags::replace_source_tags_in(tx, translations, &source, image_id, &source_tags)?;
    tx.execute(
        "DELETE FROM rating_fact WHERE image_id = ?1 AND source = ?2",
        params![image_id, source.as_str()],
    )?;
    if page.explicit {
        tx.execute(
            "INSERT INTO rating_fact (image_id, source, rating, score) VALUES (?1, ?2, ?3, NULL)",
            params![image_id, source.as_str(), ContentRating::Explicit.as_str()],
        )?;
    }
    tags::bump_revision(tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn popularity_marks_are_recognized_in_common_spellings() {
        for name in [
            "10000users入り",
            "500users入り",
            "ブルーアーカイブ10000users入り",
            "オリジナル5000users入り",
            "Fate/GO1000Users入り",
            "VOCALOID1000USERS入り",
            "１０００ｕｓｅｒｓ入り",
            "原神 100 users入り",
            " 50000users入り ",
        ] {
            assert!(is_popularity_mark(name), "{name}");
        }
        for name in [
            "users入り",
            "ブルーアーカイブusers入り",
            "10000users",
            "10000users入りの絵",
            "オリジナル",
            "1000",
            "R-18",
        ] {
            assert!(!is_popularity_mark(name), "{name}");
        }
    }

    #[test]
    fn r18_and_popularity_marks_are_left_out() {
        let tags: Vec<WorkTag> = ["R-18", "R-18G", "オリジナル10000users入り", "原神"]
            .map(WorkTag::from)
            .into();
        let kept: Vec<&str> = tags_to_keep(&tags).map(|t| t.name.as_str()).collect();
        assert_eq!(kept, ["R-18G", "原神"]);
    }
}
