//! 把模型的原始结果变成标签建议与分级建议：按类别阈值取标签，分级取分级类别中最高分的一项。
//! 标签按外部名称写入（ADR-0003），首次进库时由翻译表给出各语言的初始名称。

use crate::library::{ContentRating, RatingFact, SourceTag, TagNamespace, TagRef, TaggingResult};

use super::models::ModelSpec;
use super::port::RawTag;

/// Danbooru 类别对应的建议命名空间。作者来自来源或人工填写，类别 1 不产生建议。
fn namespace(category: u8) -> Option<TagNamespace> {
    match category {
        0 | 5 => Some(TagNamespace::General),
        3 => Some(TagNamespace::Work),
        4 => Some(TagNamespace::Character),
        _ => None,
    }
}

pub(super) fn interpret(spec: &ModelSpec, raw: &[RawTag]) -> TaggingResult {
    let tags = raw
        .iter()
        .filter(|t| Some(t.category) != spec.rating_category)
        .filter(|t| spec.threshold(t.category).is_some_and(|thr| t.score >= thr))
        .filter_map(|t| {
            Some(SourceTag {
                tag: TagRef::External {
                    namespace: namespace(t.category)?,
                    name: t.name.clone(),
                },
                score: Some(t.score),
            })
        })
        .collect();
    let rating = spec.rating_category.and_then(|cat| {
        raw.iter()
            .filter(|t| t.category == cat)
            .filter_map(|t| Some((ContentRating::parse(&t.name)?, t.score)))
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(rating, score)| RatingFact {
                rating,
                score: Some(score),
            })
    });
    TaggingResult { tags, rating }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_artist_category_is_ignored_even_if_the_model_sets_a_threshold() {
        let mut spec = super::super::models::catalog().remove(0);
        spec.thresholds.push((1, 0.15));
        let result = interpret(
            &spec,
            &[
                RawTag {
                    name: "bkub".into(),
                    category: 1,
                    score: 0.99,
                },
                RawTag {
                    name: "blue_eyes".into(),
                    category: 0,
                    score: 0.9,
                },
            ],
        );
        assert_eq!(
            result.tags,
            [SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "blue_eyes".into()
                },
                score: Some(0.9),
            }]
        );
    }
}
