//! 订阅（#366、#368）：画师订阅喜欢的画师、pixiv 收藏夹和榜单，新作品自动收进资料库。
//!
//! - **订阅**是 Kinshoko 自己维护的一条名单项：从哪个**订阅来源**（目前只有 pixiv）的什么对象
//!   收图、收进哪个资料库、收不收成人作品与漫画。
//! - **已收作品**按资料库记下：收过的作品（包括后来被画师删掉的）不再下载；动图跳过，也记下。
//! - 检查只在 Kinshoko 运行时进行（[`schedule`]）；请求放慢，遇到频率限制整体退避（[`pace`]）。
//! - 下载的图走资料库的普通导入（[`crate::library::Library::import_from_subscription`]）。
//!
//! 这一块不依赖 Tauri；登录窗口、定时线程和托盘在应用壳里。

mod by_hand;
mod check;
mod image_artist;
pub mod image_cache;
pub mod pace;
pub mod pixiv;
pub mod relocate;
pub mod schedule;
mod store;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub use by_hand::{CollectSelection, HandReport, collect_by_hand};
pub use check::{CheckReport, Destination, Source, SourceError, Work, WorkKind, check};
pub use image_artist::ImageArtistRequest;
pub use store::{
    Coverage, MovedPage, MovedWork, OldPage, PreviewImage, ReceiptLibrary, Received, ReceivedImage,
    Resolution, ResolveError, ResolveTarget, Store, StoreError, SubscriptionPreview,
    SubscriptionRead, WorkPages,
};

/// 订阅来源。以后加来源时在这里加一项，入口与开关不变。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SourceId {
    Pixiv,
}

impl SourceId {
    pub fn as_str(self) -> &'static str {
        match self {
            SourceId::Pixiv => "pixiv",
        }
    }

    fn parse(s: &str) -> Option<SourceId> {
        match s {
            "pixiv" => Some(SourceId::Pixiv),
            _ => None,
        }
    }
}

/// pixiv 榜单的周期。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum RankingPeriod {
    Day,
    Week,
    Month,
}

/// 订阅的对象：订阅来源里的一位画师、一个榜单或画师自己的收藏夹。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Target {
    /// pixiv 画师（#369）。
    #[serde(rename_all = "camelCase")]
    PixivArtist { user_id: String },
    /// pixiv 日榜、周榜或月榜的前若干名（#370）。`explicit` 为真时是 R-18 榜：pixiv 只有 R-18 日榜
    /// 与周榜，要登录且账号打开了 R-18 显示。
    #[serde(rename_all = "camelCase")]
    PixivRanking {
        period: RankingPeriod,
        top: u32,
        #[serde(default)]
        explicit: bool,
    },
    /// 登录账号的 pixiv 收藏夹，公开与非公开都收（#371）。不是 GLOSSARY 里的“收藏”。
    PixivBookmarks,
}

const HOUR_MS: i64 = 60 * 60 * 1000;

/// 榜单订阅可选的名次（#366：前 10／50／100）。
pub const RANKING_TOPS: [u32; 3] = [10, 50, 100];

impl Target {
    pub fn source(&self) -> SourceId {
        match self {
            Target::PixivArtist { .. } | Target::PixivRanking { .. } | Target::PixivBookmarks => {
                SourceId::Pixiv
            }
        }
    }

    /// 两次检查之间至少隔多久（#366）：画师与收藏夹每 6 小时，榜单每天一次。
    pub fn check_interval_ms(&self) -> i64 {
        match self {
            Target::PixivArtist { .. } | Target::PixivBookmarks => 6 * HOUR_MS,
            Target::PixivRanking { .. } => 24 * HOUR_MS,
        }
    }

    /// pixiv 画师订阅的画师 ID，按 pixiv 的写法（`"010"` 与 `"10"` 是同一位）；认不出的 ID 原样给出。
    /// 不是画师订阅时为空。查重、目录与写入都按它认画师。
    pub fn pixiv_artist(&self) -> Option<String> {
        match self {
            Target::PixivArtist { user_id } => {
                Some(pixiv::normalize_user_id(user_id).unwrap_or_else(|| user_id.clone()))
            }
            _ => None,
        }
    }

    /// 存下前的写法：画师 ID 按 [`Self::pixiv_artist`] 归一，别的对象不变。
    pub(crate) fn canonical(self) -> Target {
        match self.pixiv_artist() {
            Some(user_id) => Target::PixivArtist { user_id },
            None => self,
        }
    }

    /// 是不是同一个订阅对象：画师按画师（ID 归一后比），榜单按哪个榜（名次不同也算同一个），其余按整个对象。
    pub fn same_subscription(&self, other: &Target) -> bool {
        match (self, other) {
            (Target::PixivArtist { .. }, Target::PixivArtist { .. }) => {
                self.pixiv_artist() == other.pixiv_artist()
            }
            (
                Target::PixivRanking {
                    period: p,
                    explicit: e,
                    ..
                },
                Target::PixivRanking {
                    period: q,
                    explicit: f,
                    ..
                },
            ) => p == q && e == f,
            _ => self == other,
        }
    }

    /// 这个版本能订阅它：榜单的名次是可选的几档之一，R-18 榜没有月榜。
    pub fn is_valid(&self) -> bool {
        match self {
            Target::PixivRanking {
                period,
                top,
                explicit,
            } => RANKING_TOPS.contains(top) && !(*explicit && *period == RankingPeriod::Month),
            Target::PixivArtist { .. } | Target::PixivBookmarks => true,
        }
    }
}

/// 订阅时旧作收多少（#366）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[ts(export)]
pub enum Backlog {
    /// 只收订阅以后发的作品（默认）。
    NewOnly,
    /// 订阅时收最近若干张（按页计），之后只收新作。
    Recent { count: u32 },
    /// 旧作全部收。
    All,
}

/// 一条订阅。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Subscription {
    pub id: String,
    pub target: Target,
    /// 名单上显示的名字，例如画师名或“日榜前 50”。
    pub name: String,
    /// 收进哪个资料库。
    pub library_id: String,
    /// 收不收来源标为成人的作品（#366 默认收）。
    pub include_explicit: bool,
    /// 收不收漫画类型（#366 默认不收）。
    pub include_manga: bool,
    /// 订阅时选的旧作收多少。收藏夹（#371）时是已有的公开收藏收多少。
    pub backlog: Backlog,
    /// 收藏夹（#371）已有的非公开收藏收多少；为空时同 `backlog`。别的订阅没有它。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub private_backlog: Option<Backlog>,
    /// 发布时间早于它（Unix 毫秒）的作品不收：只收新作时是订阅的时间，最近若干张时是第一次检查
    /// 数到的最后一张。为空时还没定（最近若干张、还没查完第一次）或旧作全部收。
    #[ts(type = "number | null")]
    pub since: Option<i64>,
    /// 跳过的动图有几个（订阅页上标明“已跳过”）。
    pub skipped: u32,
    #[ts(type = "number")]
    pub created_at: i64,
    #[ts(type = "number | null")]
    pub last_checked_at: Option<i64>,
    /// 上次检查没完成的原因；成功后清空。
    pub last_error: Option<SourceError>,
    /// 上次检查没完成的时间；成功后清空。
    #[ts(type = "number | null")]
    pub last_failed_at: Option<i64>,
}

/// 一次批量改库的一条目标：先按 `library_id` 与两个收取开关认定还是调用方读到的那条，
/// 再改去 `to_library_id`。一整批在一个事务里做完。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SubscriptionLibraryWrite {
    pub id: String,
    pub library_id: String,
    pub include_explicit: bool,
    pub include_manga: bool,
    pub to_library_id: String,
}

/// 新建订阅时由画师决定的部分。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct NewSubscription {
    pub target: Target,
    pub name: String,
    pub library_id: String,
    pub include_explicit: bool,
    pub include_manga: bool,
    pub backlog: Backlog,
    /// 收藏夹已有的非公开收藏收多少（见 [`Subscription::private_backlog`]）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub private_backlog: Option<Backlog>,
}

/// 订阅入口与托盘要显示的状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SubscriptionStatus {
    /// 设置里的订阅开关；关掉后不显示入口、不检查、不联网。
    pub enabled: bool,
    pub login: pixiv::LoginState,
    /// pixiv 登录窗口开着，还没登录好。
    pub signing_in: bool,
    /// 正在检查。
    pub checking: bool,
    /// 新图数量（按页计）。安全模式开着时不计成人作品。
    pub new_count: u32,
    /// 遇到频率限制后，到这个时间（Unix 毫秒）之前不检查。
    #[ts(type = "number | null")]
    pub backoff_until: Option<i64>,
}
