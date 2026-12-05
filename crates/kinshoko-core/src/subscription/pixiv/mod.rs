//! pixiv 订阅来源：登录、客户端接口与原图下载，以及应用内浏览（#461）的读取接口与图片转发。都是非官方接口（#366），请求一律放慢。

mod account;
mod api;
mod artist;
mod auth;
mod bookmarks;
mod browse;
pub mod directory;
mod images;
mod parse;
mod profiles;
mod ranking;
mod requests;
#[cfg(test)]
mod test_server;

pub use account::{LoginState, PixivAccount, RequestEpoch};
pub use api::PixivSource;
pub use artist::{Artist, artist_id};
pub use auth::{Account, AuthError, LoginRequest, Session, callback_code};
pub use browse::{ArtistsPage, Feed, PixivArtist, PixivPage, PixivWork, WorksPage};
pub use images::{IMAGE_HOST, Image, PixivImages};
pub use parse::work_from_illust;
pub use profiles::{
    ArtistDetail, ArtistSummary, ProfileError, ProfileRead, ProfilesCommitted, normalize_user_id,
};
pub use requests::PixivRequests;
