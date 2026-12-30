//! 认出图集（#418）：同一来源作品的多张参考图。只看来源记录与原文件名，浏览时现算，不建表。
//!
//! - 订阅：来源层 `pixiv:<作品 id>`，位置 `作品页#p<页码>`。
//! - Eagle 迁入、参考组包：来源链接是 pixiv 作品页或 X 推文时，同一作品就是同一图集；
//!   页序取原文件名里的 `_p<n>`（X 的图片链接带 `/photo/<n>` 时取它）。泛链接不认。

use serde::{Deserialize, Serialize};

/// 一张参考图在图集里的位置。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ImageSetPage {
    /// 图集键，例如 `pixiv:123`、`x:456`。同一作品经不同途径收进来，键相同。
    pub key: String,
    /// 第几页，从 0 开始；认不出页序时为空，排在认出页序的后面。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<u32>,
}

/// 一条来源记录：来源层、位置与来源链接。
pub(crate) struct SourceRecord<'a> {
    pub source: &'a str,
    pub location: &'a str,
    pub url: Option<&'a str>,
}

/// 从一张图的全部来源记录认出它所在的图集。订阅的来源层优先，其次按链接排序取第一个认得的。
pub(crate) fn recognize(records: &[SourceRecord], original_name: &str) -> Option<ImageSetPage> {
    if let Some(found) = records.iter().find_map(subscription) {
        return Some(found);
    }
    let mut best = None;
    for url in records.iter().filter_map(|r| r.url) {
        if best.as_ref().is_none_or(|(first, _)| url < *first)
            && let Some(work) = work_link(url)
        {
            best = Some((url, work));
        }
    }
    let (_, (key, page)) = best?;
    Some(ImageSetPage {
        key,
        page: page.or_else(|| file_page(original_name)),
    })
}

/// 订阅的来源层：`pixiv:<作品 id>`，位置末尾 `#p<页码>`。
fn subscription(record: &SourceRecord) -> Option<ImageSetPage> {
    let id = record.source.strip_prefix("pixiv:")?;
    digits(id)?;
    let page = record
        .location
        .rsplit_once("#p")
        .and_then(|(_, n)| n.parse().ok());
    Some(ImageSetPage {
        key: format!("pixiv:{id}"),
        page,
    })
}

/// 作品页链接认出的图集键，以及链接本身带的页码。
fn work_link(url: &str) -> Option<(String, Option<u32>)> {
    let (host, path, query) = link_parts(url)?;
    let segments: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    match host.as_str() {
        "pixiv.net" => {
            let id = pixiv_id(&segments, query, false)?;
            Some((format!("pixiv:{}", digits(id)?), None))
        }
        "x.com" | "twitter.com" => {
            let (id, photo) = match segments[..] {
                [_, "status", id] => (id, None),
                [_, "status", id, "photo", n] => (id, n.parse::<u32>().ok()),
                _ => return None,
            };
            Some((
                format!("x:{}", digits(id)?),
                photo.and_then(|n| n.checked_sub(1)),
            ))
        }
        _ => None,
    }
}

fn link_parts(url: &str) -> Option<(String, &str, &str)> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host.to_ascii_lowercase();
    let host = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("mobile."))
        .unwrap_or(&host);
    let (path, query) = path.split_once('?').unwrap_or((path, ""));
    let path = path.split('#').next().unwrap_or("");
    Some((host.to_owned(), path, query))
}

// Stacking historically accepts arbitrary prefixes and the first query value.
fn pixiv_id<'a>(segments: &[&'a str], query: &'a str, strict: bool) -> Option<&'a str> {
    match segments {
        ["artworks", id] | ["i", id] => Some(id),
        [lang, "artworks", id]
            if !strict || (lang.len() == 2 && lang.bytes().all(|b| b.is_ascii_alphabetic())) =>
        {
            Some(id)
        }
        ["member_illust.php"] => {
            // Do not let an encoded key hide a second illust_id.
            if strict
                && query.split('&').any(|pair| {
                    pair == "illust_id"
                        || pair.split('=').next().is_some_and(|key| key.contains('%'))
                })
            {
                return None;
            }
            let mut ids = query
                .split('&')
                .filter_map(|pair| pair.strip_prefix("illust_id="));
            let id = ids.next()?;
            (!strict || !ids.any(|other| other != id)).then_some(id)
        }
        _ => None,
    }
}

pub(super) fn unique_pixiv_work<'a>(
    rows: impl Iterator<Item = (&'a str, Option<&'a str>)>,
) -> Option<String> {
    let mut work = None;
    for (source, url) in rows {
        let mut linked = None;
        if let Some((_, path, query)) = url
            .and_then(|u| link_parts(u.split('#').next()?))
            .filter(|(h, _, _)| h == "pixiv.net")
        {
            let path = path.strip_suffix('/').unwrap_or(path);
            let segments: Vec<_> = path.split('/').collect();
            linked = pixiv_id(&segments, query, true);
            if linked.is_none()
                && path == "member_illust.php"
                && query.split('&').any(|p| p.starts_with("illust_id="))
            {
                return None;
            }
        }
        for raw in [source.strip_prefix("pixiv:"), linked]
            .into_iter()
            .flatten()
        {
            if raw.len() > 20 {
                return None;
            }
            let id = digits(raw)?.parse::<u64>().ok()?;
            if id == 0 || work.is_some_and(|w| w != id) {
                return None;
            }
            work = Some(id);
        }
    }
    work.map(|id| id.to_string())
}

/// 原文件名里的页码：`12345_p3.png` → 3。
fn file_page(name: &str) -> Option<u32> {
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    let (_, n) = stem.rsplit_once("_p")?;
    digits(n)?.parse().ok()
}

fn digits(text: &str) -> Option<&str> {
    (!text.is_empty() && text.bytes().all(|b| b.is_ascii_digit())).then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record<'a>(source: &'a str, location: &'a str, url: Option<&'a str>) -> SourceRecord<'a> {
        SourceRecord {
            source,
            location,
            url,
        }
    }

    fn page(key: &str, page: Option<u32>) -> Option<ImageSetPage> {
        Some(ImageSetPage {
            key: key.into(),
            page,
        })
    }

    #[test]
    fn subscription_pages_use_the_work_id_and_page_number() {
        let url = "https://www.pixiv.net/artworks/123";
        let records = [record(
            "pixiv:123",
            "https://www.pixiv.net/artworks/123#p2",
            Some(url),
        )];
        assert_eq!(
            recognize(&records, "123_p2.png"),
            page("pixiv:123", Some(2))
        );
    }

    #[test]
    fn eagle_and_package_links_to_a_pixiv_work_take_the_page_from_the_file_name() {
        for url in [
            "https://www.pixiv.net/artworks/123",
            "https://www.pixiv.net/en/artworks/123",
            "http://pixiv.net/artworks/123/",
            "https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123",
            "https://pixiv.net/i/123",
        ] {
            let records = [record("eagle", "D:/a.library/images/X.info", Some(url))];
            assert_eq!(
                recognize(&records, "123_p4.jpg"),
                page("pixiv:123", Some(4)),
                "{url}"
            );
        }
        let records = [record(
            "eagle",
            "x",
            Some("https://www.pixiv.net/artworks/123"),
        )];
        assert_eq!(recognize(&records, "cover.jpg"), page("pixiv:123", None));
    }

    #[test]
    fn tweets_are_recognized_with_the_photo_number_when_given() {
        let records = [record(
            "eagle",
            "x",
            Some("https://x.com/someone/status/456/photo/2"),
        )];
        assert_eq!(recognize(&records, "a.jpg"), page("x:456", Some(1)));
        let records = [record(
            "eagle",
            "x",
            Some("https://twitter.com/someone/status/456"),
        )];
        assert_eq!(recognize(&records, "a_p3.jpg"), page("x:456", Some(3)));
    }

    #[test]
    fn other_links_and_plain_imports_are_not_recognized() {
        for url in [
            "https://www.pixiv.net/users/9",
            "https://www.pixiv.net/artworks/abc",
            "https://x.com/someone",
            "https://example.com/artworks/123",
            "pixiv.net/artworks/123",
        ] {
            let records = [record("eagle", "x", Some(url))];
            assert_eq!(recognize(&records, "123_p0.png"), None, "{url}");
        }
        assert_eq!(
            recognize(&[record("import", "C:/a.png", None)], "a_p0.png"),
            None
        );
        assert_eq!(recognize(&[], "a_p0.png"), None);
    }

    #[test]
    fn image_set_uses_the_first_recognized_url_in_lexical_order() {
        let records = [
            record("file", "", Some("https://x.com/a/status/3")),
            record("file", "", Some("https://invalid.example/")),
            record("file", "", Some("https://pixiv.net/i/2")),
            record("file", "", Some("https://x.com/a/status/1")),
        ];
        assert_eq!(recognize(&records, "a_p4.png"), page("pixiv:2", Some(4)));
    }

    #[test]
    fn subscription_records_win_over_links() {
        let records = [
            record("eagle", "x", Some("https://x.com/a/status/1")),
            record("pixiv:7", "https://www.pixiv.net/artworks/7#p1", None),
        ];
        assert_eq!(recognize(&records, "z.png"), page("pixiv:7", Some(1)));
    }
}

#[cfg(test)]
mod unique_tests {
    use super::*;
    fn unique(rows: &[(&str, Option<&str>)]) -> Option<String> {
        unique_pixiv_work(rows.iter().copied())
    }
    #[test]
    fn all_sources_must_agree() {
        assert_eq!(
            unique(&[("pixiv:42", None), ("pixiv:42", None)]).as_deref(),
            Some("42")
        );
        for link in [
            "https://www.pixiv.net/en/artworks/42#p2",
            "http://pixiv.net/i/42/",
            "https://mobile.pixiv.net/member_illust.php?mode=medium&illust_id=42#p1",
        ] {
            assert_eq!(
                unique(&[
                    ("eagle", Some(link)),
                    ("package", Some("https://pixiv.net/artworks/042"))
                ])
                .as_deref(),
                Some("42")
            );
        }
        assert_eq!(unique(&[("file", None)]), None);
        assert_eq!(
            unique(&[("pixiv:42", Some("https://pixiv.net/artworks/43"))]),
            None
        );
        for link in [
            "https://pixiv.net.fake/artworks/42",
            "https://pixiv.net@evil.net/i/42",
            "ftp://pixiv.net/i/42",
            "https://pixiv.net/member_illust.php?illust_id=42&illust_id=43",
            "https://pixiv.net/member_illust.php?illust_id=42&illust_id",
            "https://pixiv.net/member_illust.php?illust_id=42&%69llust_id=43",
            "https://pixiv.net/member_illust.php#?illust_id=42",
            "https://pixiv.net/users/42",
            "https://pixiv.net/foo/artworks/42",
        ] {
            assert_eq!(unique(&[("eagle", Some(link))]), None, "{link}");
        }
        for id in [
            "",
            "0",
            "-1",
            "42x",
            "18446744073709551616",
            "000000000000000000042",
        ] {
            assert_eq!(unique(&[(&format!("pixiv:{id}"), None)]), None);
            assert_eq!(
                unique(&[("eagle", Some(&format!("https://pixiv.net/i/{id}")))]),
                None
            );
        }
    }
}
