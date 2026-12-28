//! 应用内浏览（#461）：读 pixiv 上的作品流（关注的新作、推荐、相关作品、画师作品、按标签查找、榜单、
//! 我的 pixiv 收藏）和按名字查找画师，一次一页。这些作品不在资料库里，只给界面显示，收进资料库另走。
//! 接口请求由调用方给（`get`），这里只管拼路径与读回应，测试用假回应。

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use super::artist::{Artist, Get, next_url, user};
use super::parse::{image_url, parse_rfc3339, source_pages};
use super::{images, normalize_user_id, ranking};
use crate::library::WorkTag;
use crate::subscription::{RankingPeriod, SourceError, Work, WorkKind};

/// 一条作品流。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Feed {
    /// 关注的画师的新作，公开与非公开关注都算（pixivpy `illust_follow`）。
    Following,
    /// 给登录账号的推荐（`illust_recommended`）。
    Recommended,
    /// 和一个作品相关的作品（`illust_related`）。
    #[serde(rename_all = "camelCase")]
    Related { illust_id: String },
    /// 一位画师的插画（含动图）或漫画，从新到旧（`user_illusts`）。
    #[serde(rename_all = "camelCase")]
    Artist { user_id: String, manga: bool },
    /// 按标签找作品，部分一致，从新到旧（`search_illust`）。
    Search { word: String },
    /// 当前的日榜、周榜、月榜；`explicit` 为真时是 R-18 榜（`illust_ranking`）。
    Ranking {
        period: RankingPeriod,
        explicit: bool,
    },
    /// 登录账号的 pixiv 收藏，公开或非公开（`user_bookmarks_illust`）。
    Bookmarks { private: bool },
}

/// pixiv 上的一个作品，不在资料库里。图片地址都在 `i.pximg.net` 上，要经后端转发才能显示。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PixivWork {
    pub id: String,
    pub kind: WorkKind,
    pub title: String,
    pub artist: Artist,
    /// 作品标签：原文与简体中文译名。
    pub tags: Vec<WorkTag>,
    /// pixiv 标为 R-18 或 R-18G（`x_restrict > 0`）。安全模式开着时不显示。
    pub explicit: bool,
    /// 第一页的像素尺寸，瀑布流按它留位置。
    pub width: u32,
    pub height: u32,
    /// 各页，按页序。动图只有一页，没有原图。
    pub pages: Vec<PixivPage>,
    pub page_count: u32,
    pub pages_complete: bool,
    /// 发布时间（Unix 毫秒）。
    #[ts(type = "number")]
    pub posted_at: i64,
    /// 登录账号已经 pixiv 收藏了它。
    pub bookmarked: bool,
    /// 登录账号已经在 pixiv 上关注了这位画师。
    pub followed: bool,
    /// 作品页链接。
    pub page_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub display_tags: Option<Vec<String>>,
}

/// 作品的一页。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PixivPage {
    pub source_page: u32,
    /// 不裁切、长边约 540 的预览，给瀑布流。
    pub preview: String,
    /// 不裁切、较大的预览，给原地展开。
    pub large: String,
    /// 原图。动图没有。
    pub original: Option<String>,
}

impl PixivWork {
    /// 收进资料库用的作品（#461 第 3 步）：每页的原图，作者与标签同订阅收进来的图。
    /// 页序不变；没有原图的页（例如动图）地址为空，收的时候算没收成。
    pub fn to_work(&self) -> Work {
        Work {
            id: self.id.clone(),
            kind: self.kind,
            explicit: self.explicit,
            author: Some(self.artist.name.clone()).filter(|name| !name.trim().is_empty()),
            tags: self.tags.clone(),
            page_url: self.page_url.clone(),
            page_count: self.page_count,
            pages_complete: self.pages_complete,
            pages: {
                let mut pages = Vec::new();
                for page in &self.pages {
                    if page.source_page >= self.page_count || page.source_page >= 65_536 {
                        continue;
                    }
                    let index = page.source_page as usize;
                    if index >= pages.len() {
                        pages.resize(index + 1, String::new());
                    }
                    pages[index] = page.original.clone().unwrap_or_default();
                }
                pages
            },
            posted_at: self.posted_at,
        }
    }
}

/// 作品流的一页。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorksPage {
    pub works: Vec<PixivWork>,
    /// 下一页；原样交回 [`super::PixivSource::browse`]。到底时为空。
    pub next: Option<String>,
}

/// 按名字找到的一位画师。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PixivArtist {
    pub user_id: String,
    pub name: String,
    /// 头像。
    pub avatar: Option<String>,
    /// 登录账号已经在 pixiv 上关注了这位画师。
    pub followed: bool,
    /// pixiv 一并给的几个近作。
    pub works: Vec<PixivWork>,
}

/// 查找画师的一页。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ArtistsPage {
    pub artists: Vec<PixivArtist>,
    pub next: Option<String>,
}

/// 作品流第一页的接口路径。收藏要登录账号的 ID（`self_id`）。R-18 榜没有月榜，这时报不支持。
pub(super) fn first_page(feed: &Feed, self_id: &str) -> Result<String, SourceError> {
    Ok(match feed {
        Feed::Following => "/v2/illust/follow?restrict=all".to_owned(),
        Feed::Recommended => {
            "/v1/illust/recommended?content_type=illust&include_ranking_label=true&filter=for_ios"
                .to_owned()
        }
        Feed::Related { illust_id } => {
            format!(
                "/v2/illust/related?illust_id={}&filter=for_ios",
                id(illust_id)?
            )
        }
        Feed::Artist { user_id, manga } => format!(
            "/v1/user/illusts?user_id={}&type={}&filter=for_ios",
            id(user_id)?,
            if *manga { "manga" } else { "illust" }
        ),
        Feed::Search { word } => format!(
            "/v1/search/illust?word={}&search_target=partial_match_for_tags&sort=date_desc&filter=for_ios",
            query(word)?
        ),
        Feed::Ranking { period, explicit } => {
            let mode = ranking::mode(*period, *explicit).ok_or(SourceError::Unsupported)?;
            format!("/v1/illust/ranking?mode={mode}&filter=for_ios")
        }
        Feed::Bookmarks { private } => format!(
            "/v1/user/bookmarks/illust?user_id={}&restrict={}&filter=for_ios",
            id(self_id)?,
            if *private { "private" } else { "public" }
        ),
    })
}

/// 按名字找画师第一页的接口路径。
pub(super) fn first_artists_page(word: &str) -> Result<String, SourceError> {
    Ok(format!(
        "/v1/search/user?word={}&filter=for_ios",
        query(word)?
    ))
}

/// 界面交回的下一页：只能是接口给过的那种客户端接口地址，免得带着登录凭据请求别处。
pub(super) fn checked_next(next: &str) -> Result<String, SourceError> {
    let page = serde_json::json!({ "next_url": next });
    next_url(&page).ok_or(SourceError::Unsupported)
}

/// 读一页作品。读不懂的作品（已删除、看不到、小说）略过。
pub(super) fn works_page(get: &mut Get<'_>, path: &str) -> Result<WorksPage, SourceError> {
    let page = get(path)?;
    let illusts = page["illusts"].as_array().ok_or(SourceError::Unreadable)?;
    Ok(WorksPage {
        works: illusts.iter().filter_map(pixiv_work).collect(),
        next: next_url(&page),
    })
}

/// 按 ID 读一个作品（搜索框认出作品链接或数字 ID 时直接打开）。
pub(super) fn work_detail(
    get: &mut Get<'_>,
    illust_id: &str,
) -> Result<Option<PixivWork>, SourceError> {
    let page = get(&format!("/v1/illust/detail?illust_id={}", id(illust_id)?))?;
    Ok(pixiv_work(&page["illust"]))
}

/// 搜索附带的作品和画师目录一样，必须能确认归属、分级与预览地址。
fn artist_preview(value: &Value, artist: &str) -> Option<PixivWork> {
    if value["visible"] == false
        || value["is_muted"] == true
        || !matches!(value["x_restrict"].as_u64(), Some(0..=2))
    {
        return None;
    }
    let mut work = pixiv_work(value)?;
    work.artist.user_id = normalize_user_id(&work.artist.user_id)?;
    if work.artist.user_id != artist {
        return None;
    }
    let url = &work.pages.first()?.preview;
    images::image_url(url.strip_prefix(images::IMAGE_HOST)?)?;
    work.id = normalize_user_id(&work.id)?;
    Some(work)
}

/// 读一页画师。
pub(super) fn artists_page(get: &mut Get<'_>, path: &str) -> Result<ArtistsPage, SourceError> {
    let page = get(path)?;
    let previews = page["user_previews"]
        .as_array()
        .ok_or(SourceError::Unreadable)?;
    let artists = previews
        .iter()
        .filter_map(|preview| {
            let v = &preview["user"];
            let artist = user(v)?;
            let user_id = normalize_user_id(&artist.user_id)?;
            let mut seen = std::collections::HashSet::new();
            // 保留同一回应里的后续候选，供安全模式过滤和坏图补位。
            let works = preview["illusts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|work| artist_preview(work, &user_id))
                .filter(|work| seen.insert(work.id.clone()))
                .collect();
            Some(PixivArtist {
                user_id,
                name: artist.name,
                avatar: v["profile_image_urls"]["medium"]
                    .as_str()
                    .filter(|u| is_image(u))
                    .map(str::to_owned),
                followed: v["is_followed"].as_bool().unwrap_or(false),
                works,
            })
        })
        .collect();
    Ok(ArtistsPage {
        artists,
        next: next_url(&page),
    })
}

/// pixiv 客户端接口里的一个作品（`illusts[]`）。字段缺失（接口变了）时为空。
pub(super) fn pixiv_work(v: &Value) -> Option<PixivWork> {
    let id = match &v["id"] {
        Value::Number(n) => n.to_string(),
        Value::String(s) if !s.is_empty() => s.clone(),
        _ => return None,
    };
    let kind = match v["type"].as_str()? {
        "illust" => WorkKind::Illustration,
        "manga" => WorkKind::Manga,
        "ugoira" => WorkKind::Animation,
        _ => return None,
    };
    let (page_count, pages_complete, source_pages) = source_pages(v);
    let mut pages = Vec::new();
    for page in source_pages {
        let mut preview = image_url(page.urls, "medium");
        if preview.is_none() && page_count > 1 {
            preview = image_url(page.urls, "large").or_else(|| page.original.clone());
        }
        let Some(preview) = preview else {
            continue;
        };
        pages.push(PixivPage {
            source_page: page.number,
            large: image_url(page.urls, "large").unwrap_or_else(|| preview.clone()),
            preview,
            original: if kind == WorkKind::Animation {
                None
            } else {
                page.original
            },
        });
    }
    if pages.is_empty() {
        return None;
    }
    let size = |key: &str| v[key].as_u64().and_then(|n| u32::try_from(n).ok());
    let tags = super::parse::tags(v);
    let mut seen = std::collections::HashSet::new();
    let index = crate::library::TranslationIndex::bundled();
    let names: Vec<_> = tags
        .iter()
        .filter(|t| {
            seen.insert(index.owner(&t.name).map_or_else(
                || (None, t.name.clone()),
                |(ns, name)| (Some(*ns), name.clone()),
            ))
        })
        .map(|t| t.name.clone())
        .collect();
    Some(PixivWork {
        page_url: format!("https://www.pixiv.net/artworks/{id}"),
        id,
        kind,
        title: v["title"].as_str().unwrap_or_default().trim().to_owned(),
        artist: user(&v["user"])?,
        display_tags: (names.len() != tags.len()).then_some(names),
        tags,
        explicit: v["x_restrict"].as_i64().unwrap_or(0) > 0,
        width: size("width").unwrap_or(0),
        height: size("height").unwrap_or(0),
        pages,
        page_count,
        pages_complete,
        posted_at: v["create_date"]
            .as_str()
            .and_then(parse_rfc3339)
            .unwrap_or(0),
        bookmarked: v["is_bookmarked"].as_bool().unwrap_or(false),
        followed: v["user"]["is_followed"].as_bool().unwrap_or(false),
    })
}

/// 一次写进 pixiv 的请求：接口路径与表单。只由画师亲手点出（#409）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Write {
    pub path: &'static str,
    pub form: Vec<(&'static str, String)>,
}

/// pixiv 收藏或取消收藏一个作品。`private` 只在收藏时有用（非公开收藏）。
pub(super) fn bookmark_write(
    illust_id: &str,
    on: bool,
    private: bool,
) -> Result<Write, SourceError> {
    let illust_id = id(illust_id)?.to_owned();
    Ok(if on {
        Write {
            path: "/v2/illust/bookmark/add",
            form: vec![
                ("illust_id", illust_id),
                ("restrict", restrict(private).to_owned()),
            ],
        }
    } else {
        Write {
            path: "/v1/illust/bookmark/delete",
            form: vec![("illust_id", illust_id)],
        }
    })
}

/// 在 pixiv 上关注或取消关注一位画师。
pub(super) fn follow_write(user_id: &str, on: bool, private: bool) -> Result<Write, SourceError> {
    let user_id = id(user_id)?.to_owned();
    Ok(if on {
        Write {
            path: "/v1/user/follow/add",
            form: vec![
                ("user_id", user_id),
                ("restrict", restrict(private).to_owned()),
            ],
        }
    } else {
        Write {
            path: "/v1/user/follow/delete",
            form: vec![("user_id", user_id)],
        }
    })
}

fn restrict(private: bool) -> &'static str {
    if private { "private" } else { "public" }
}

/// pixiv 图片地址都在这个主机上（`super::images` 只转发这里的图）。
pub(super) fn is_image(url: &str) -> bool {
    url.starts_with(super::images::IMAGE_HOST)
}

/// pixiv 的数字 ID。
fn id(s: &str) -> Result<&str, SourceError> {
    if !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()) {
        Ok(s)
    } else {
        Err(SourceError::Unsupported)
    }
}

/// 查找词，百分号编码。空的报不支持。
fn query(word: &str) -> Result<String, SourceError> {
    let word = word.trim();
    if word.is_empty() {
        return Err(SourceError::Unsupported);
    }
    let mut out = String::new();
    for b in word.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests;
