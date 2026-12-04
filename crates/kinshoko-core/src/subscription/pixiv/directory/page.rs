//! 关注名单的一页：读懂 pixiv 的回应，认出下一页地址与可作预览的作品。

use serde_json::Value;

use super::DirectoryPreview;
use crate::library::ContentRating;
use crate::subscription::SourceError;
use crate::subscription::pixiv::{IMAGE_HOST, images, normalize_user_id};

/// 一位画师最多存几个预览作品。
const MAX_PREVIEWS: usize = 3;
const API_ORIGIN: &str = "https://app-api.pixiv.net/";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Visibility {
    Public,
    Private,
}

impl Visibility {
    pub(super) const BOTH: [Visibility; 2] = [Visibility::Public, Visibility::Private];

    pub(super) fn as_str(self) -> &'static str {
        match self {
            Visibility::Public => "public",
            Visibility::Private => "private",
        }
    }
}

#[derive(Debug)]
pub(super) struct Member {
    pub(super) id: String,
    pub(super) name: String,
    pub(super) avatar: Option<String>,
    pub(super) previews: Vec<DirectoryPreview>,
}

#[derive(Debug)]
pub(super) struct Page {
    pub(super) members: Vec<Member>,
    pub(super) next: Option<String>,
}

pub(super) fn first_path(owner: &str, visibility: Visibility) -> String {
    format!(
        "/v1/user/following?user_id={owner}&restrict={}",
        visibility.as_str()
    )
}

fn numeric_id(value: &Value) -> Option<String> {
    match value {
        Value::Number(n) => normalize_user_id(&n.to_string()),
        Value::String(s) => normalize_user_id(s),
        _ => None,
    }
}

fn image(value: &Value) -> Option<String> {
    images::image_url(value.as_str()?.strip_prefix(IMAGE_HOST)?)
}

/// 页里附的作品：要是这位画师的、pixiv 标了分级、图片地址合法，才作预览。
fn preview(work: &Value, artist: &str) -> Option<DirectoryPreview> {
    if numeric_id(&work["user"]["id"])? != artist
        || work["visible"] == Value::Bool(false)
        || work["is_muted"] == Value::Bool(true)
    {
        return None;
    }
    let rating = match work["x_restrict"].as_u64()? {
        0 => ContentRating::General,
        1 | 2 => ContentRating::Explicit,
        _ => return None,
    };
    let urls = &work["image_urls"];
    let url = image(&urls["square_medium"]).or_else(|| image(&urls["medium"]))?;
    Some(DirectoryPreview {
        work_id: numeric_id(&work["id"])?,
        page: 0,
        url,
        rating,
    })
}

impl Page {
    /// 读懂一页。下一页地址要是同一个账号、同一组的关注名单，否则当作读不懂，不当作读完。
    pub(super) fn parse(
        value: &Value,
        owner: &str,
        visibility: Visibility,
    ) -> Result<Page, SourceError> {
        let next = match value.get("next_url") {
            None | Some(Value::Null) => None,
            Some(Value::String(url)) => {
                let query = url
                    .strip_prefix(API_ORIGIN)
                    .and_then(|rest| rest.strip_prefix("v1/user/following?"))
                    .ok_or(SourceError::Unreadable)?;
                for (key, expected) in [("user_id", owner), ("restrict", visibility.as_str())] {
                    let mut values = query
                        .split('&')
                        .filter_map(|pair| pair.split_once('='))
                        .filter(|(k, _)| *k == key);
                    if values.next().map(|(_, v)| v) != Some(expected) || values.next().is_some() {
                        return Err(SourceError::Unreadable);
                    }
                }
                Some(url.clone())
            }
            Some(_) => return Err(SourceError::Unreadable),
        };
        let previews = value["user_previews"]
            .as_array()
            .ok_or(SourceError::Unreadable)?;
        let mut members = Vec::with_capacity(previews.len());
        for entry in previews {
            let user = &entry["user"];
            let id = numeric_id(&user["id"]).ok_or(SourceError::Unreadable)?;
            let name = user["name"]
                .as_str()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or(&id)
                .to_owned();
            let previews = entry["illusts"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|work| preview(work, &id))
                .take(MAX_PREVIEWS)
                .collect();
            members.push(Member {
                avatar: image(&user["profile_image_urls"]["medium"]),
                id,
                name,
                previews,
            });
        }
        Ok(Page { members, next })
    }

    /// 第一页的指纹：画师的先后与下一页地址。
    pub(super) fn fingerprint(&self) -> String {
        let ids: Vec<&str> = self.members.iter().map(|m| m.id.as_str()).collect();
        serde_json::to_string(&(ids, &self.next)).expect("page fingerprint serializes")
    }
}
