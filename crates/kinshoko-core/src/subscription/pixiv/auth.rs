//! pixiv 登录（#367 原型的结论）：PKCE。登录窗口打开 [`LoginRequest::url`]，画师照常登录，
//! 应用壳在跳到回调地址时截住 code（[`callback_code`]），再换成 refresh token。
//!
//! 走的是仿 pixiv 客户端的非官方接口；client id 与 secret 是 pixiv 客户端公开内置的值，
//! 与 gallery-dl、pixivpy 相同。日志与错误里从不出现 code、token 或账号。

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use md5::Md5;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use ts_rs::TS;

const CLIENT_ID: &str = "MOBrBDS8blbauoSck0ZfDbtuzpyT";
const CLIENT_SECRET: &str = "lsACyCD94FhDUtGTXi3QzcFE2uU1hqtDaKeqrdwj";
const HASH_SECRET: &str = "28c1fdd170a5204386cb1313c7077b34f83e4aaf4aa829ce78c231e05b0bae2c";
const REDIRECT_URI: &str = "https://app-api.pixiv.net/web/v1/users/auth/pixiv/callback";
const TOKEN_URL: &str = "https://oauth.secure.pixiv.net/auth/token";
const AUTH_UA: &str = "PixivAndroidApp/5.0.234 (Android 11; Pixel 5)";

/// 登录的 pixiv 账号。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Account {
    /// pixiv 用户 ID（读关注时用）。#368 存下的登录里没有，下次换会话时补上。
    #[serde(default)]
    pub user_id: String,
    /// 显示名。
    pub name: String,
    /// 账号打开了 R-18 显示（`user.x_restrict` 大于 0）；没打开时不出现成人内容的选项。
    pub explicit_allowed: bool,
    /// 头像（`user.profile_image_urls.px_170x170`，`i.pximg.net` 上的地址）。以前存下的登录里没有，下次换会话时补上；
    /// 没有时为空，界面用名字的首字。
    #[serde(default)]
    pub avatar: String,
}

/// 一次登录的会话：access token 一小时过期，过期前用 refresh token 换新的。
#[derive(Clone)]
pub struct Session {
    pub(super) access_token: String,
    pub(super) expires_at: SystemTime,
    pub refresh_token: String,
    pub account: Account,
}

impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Session")
            .field("account", &self.account)
            .finish_non_exhaustive()
    }
}

impl Session {
    /// 还剩不到一分钟就算过期，提前换。
    pub(super) fn expired(&self) -> bool {
        SystemTime::now() + Duration::from_secs(60) >= self.expires_at
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    /// pixiv 不认这个 refresh token 或 code：要重新登录。
    Rejected,
    /// 频率限制。
    RateLimited,
    Network,
    Status(u16),
    Unreadable,
}

/// 一次登录：随机的 code verifier 与对应的登录页地址。
pub struct LoginRequest {
    verifier: String,
}

impl Default for LoginRequest {
    fn default() -> Self {
        Self::new()
    }
}

impl LoginRequest {
    pub fn new() -> LoginRequest {
        let mut raw = [0u8; 32];
        raw[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        raw[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        LoginRequest {
            verifier: URL_SAFE_NO_PAD.encode(raw),
        }
    }

    /// 登录窗口要打开的地址。
    pub fn url(&self) -> String {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(self.verifier.as_bytes()));
        format!(
            "https://app-api.pixiv.net/web/v1/login?code_challenge={challenge}&code_challenge_method=S256&client=pixiv-android"
        )
    }

    /// 用截到的 code 换登录会话。
    pub fn finish(&self, code: &str) -> Result<Session, AuthError> {
        token(&[
            ("client_id", CLIENT_ID),
            ("client_secret", CLIENT_SECRET),
            ("code", code),
            ("code_verifier", &self.verifier),
            ("grant_type", "authorization_code"),
            ("include_policy", "true"),
            ("redirect_uri", REDIRECT_URI),
        ])
    }
}

/// 登录窗口将要跳去的地址是回调时，取出其中的 code。不是回调时为空。
pub fn callback_code(url: &str) -> Option<String> {
    let is_callback = url.starts_with(REDIRECT_URI) || url.starts_with("pixiv://");
    if !is_callback {
        return None;
    }
    let query = url.split_once('?')?.1;
    query.split(['&', '#']).find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == "code" && !v.is_empty()).then(|| v.to_owned())
    })
}

/// 用 refresh token 换新的会话。
pub fn refresh(refresh_token: &str) -> Result<Session, AuthError> {
    token(&[
        ("client_id", CLIENT_ID),
        ("client_secret", CLIENT_SECRET),
        ("grant_type", "refresh_token"),
        ("include_policy", "true"),
        ("refresh_token", refresh_token),
    ])
}

fn client_time() -> (String, String) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let time = super::parse::format_utc(secs);
    let hash = Md5::digest(format!("{time}{HASH_SECRET}").as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    (time, hash)
}

fn token(form: &[(&str, &str)]) -> Result<Session, AuthError> {
    let (time, hash) = client_time();
    use super::api;
    let response = api::app_headers(api::agent().post(TOKEN_URL), AUTH_UA, "android")
        .set("X-Client-Time", &time)
        .set("X-Client-Hash", &hash)
        .send_form(form)
        .map_err(|error| match error {
            // pixiv 对作废的 refresh token 与 code 回 400（invalid_grant）。
            ureq::Error::Status(400, _) => AuthError::Rejected,
            other => api::http_error(other),
        })?;
    session(&api::json(response).ok_or(AuthError::Unreadable)?)
}

fn session(v: &Value) -> Result<Session, AuthError> {
    let token = |key: &str| {
        v[key]
            .as_str()
            .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_graphic()))
            .ok_or(AuthError::Unreadable)
    };
    let expires_in = match v.get("expires_in") {
        None => 3600,
        Some(value) => value
            .as_u64()
            .filter(|n| *n > 0)
            .ok_or(AuthError::Unreadable)?,
    };
    let user = &v["user"];
    let user_id = match &user["id"] {
        Value::Number(n) => n.as_u64().filter(|id| *id > 0).map(|id| id.to_string()),
        Value::String(s) => super::normalize_user_id(s),
        _ => None,
    }
    .ok_or(AuthError::Unreadable)?;
    Ok(Session {
        access_token: token("access_token")?.to_owned(),
        expires_at: SystemTime::now()
            .checked_add(Duration::from_secs(expires_in))
            .ok_or(AuthError::Unreadable)?,
        refresh_token: token("refresh_token")?.to_owned(),
        account: Account {
            user_id,
            name: user["name"].as_str().unwrap_or_default().to_owned(),
            explicit_allowed: user["x_restrict"].as_i64().unwrap_or(0) > 0,
            avatar: user["profile_image_urls"]["px_170x170"]
                .as_str()
                .unwrap_or_default()
                .to_owned(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_is_taken_only_from_the_callback() {
        assert_eq!(
            callback_code(&format!("{REDIRECT_URI}?state=x&code=abc-123")).as_deref(),
            Some("abc-123")
        );
        assert_eq!(
            callback_code("pixiv://account/login?code=xyz&via=login").as_deref(),
            Some("xyz")
        );
        assert_eq!(
            callback_code("https://accounts.pixiv.net/login?code=nope"),
            None
        );
        assert_eq!(callback_code(&format!("{REDIRECT_URI}?code=")), None);
    }

    #[test]
    fn login_url_carries_an_s256_challenge_of_the_verifier() {
        let request = LoginRequest::new();
        let url = request.url();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(request.verifier.as_bytes()));
        assert!(url.contains(&format!("code_challenge={challenge}&")));
        assert_ne!(request.verifier, LoginRequest::new().verifier);
    }

    #[test]
    fn invalid_session_fields_are_rejected_before_replacing_credentials() {
        for (field, value) in [
            ("access_token", serde_json::json!(" ")),
            ("refresh_token", serde_json::json!("")),
            ("user", serde_json::json!({"id": "0"})),
            ("expires_in", serde_json::json!(0)),
            ("expires_in", serde_json::json!(-1)),
            ("expires_in", serde_json::json!(u64::MAX)),
        ] {
            let mut body = serde_json::json!({
                "access_token": "a", "refresh_token": "r", "user": {"id": 1}
            });
            body[field] = value;
            assert!(
                matches!(session(&body), Err(AuthError::Unreadable)),
                "{field}"
            );
        }
    }

    #[test]
    fn session_reads_the_account_and_r18_permission() {
        let v = serde_json::json!({
            "access_token": "a", "refresh_token": "r", "expires_in": 3600,
            "user": { "id": "11", "name": "画师", "x_restrict": 1,
                "profile_image_urls": { "px_170x170": "https://i.pximg.net/user-profile/img/a_170.jpg" } }
        });
        let s = session(&v).unwrap();
        assert_eq!(s.account.name, "画师");
        assert_eq!(
            s.account.avatar,
            "https://i.pximg.net/user-profile/img/a_170.jpg"
        );
        assert_eq!(s.account.user_id, "11");
        assert!(s.account.explicit_allowed);
        assert!(!s.expired());
        assert!(!format!("{s:?}").contains("\"r\""));
    }
}
