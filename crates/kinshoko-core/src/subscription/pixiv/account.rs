//! 本机保存的 pixiv 登录：只存 refresh token 与账号显示信息，放在本设备数据目录，
//! 不进程序设置备份。退出登录时删掉。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::auth::{Account, Session};
use crate::subscription::SourceError;

const FILE: &str = "pixiv-account.json";

/// 订阅页显示的登录状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum LoginState {
    LoggedOut,
    LoggedIn {
        account: Account,
    },
    /// 登录失效（例如在 pixiv 改了密码）：检查暂停，重新登录后继续。
    Expired {
        account: Account,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    refresh_token: String,
    account: Account,
    #[serde(default)]
    expired: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RequestEpoch {
    account: u64,
    enabled: u64,
}

struct State {
    epoch: RequestEpoch,
    enabled: bool,
    saved: Option<Saved>,
    /// 本次运行中换到的会话；access token 过期前复用。
    session: Option<Session>,
}

/// pixiv 登录。线程安全：订阅检查线程与界面命令共用一份。
pub struct PixivAccount {
    path: PathBuf,
    state: Mutex<State>,
    refreshing: Mutex<()>,
}

impl PixivAccount {
    /// 读 `dir/pixiv-account.json`；没有或读不懂时为未登录。
    pub fn open(dir: &Path, enabled: bool) -> PixivAccount {
        let path = dir.join(FILE);
        let saved = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok());
        PixivAccount {
            path,
            state: Mutex::new(State {
                epoch: RequestEpoch {
                    account: 0,
                    enabled: 0,
                },
                enabled,
                saved,
                session: None,
            }),
            refreshing: Mutex::default(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn state(&self) -> LoginState {
        match &self.lock().saved {
            None => LoginState::LoggedOut,
            Some(s) if s.expired => LoginState::Expired {
                account: s.account.clone(),
            },
            Some(s) => LoginState::LoggedIn {
                account: s.account.clone(),
            },
        }
    }

    /// 登录窗口换到会话后记下它。
    pub fn logged_in(&self, session: Session) -> io::Result<()> {
        let mut state = self.lock();
        let saved = Saved {
            refresh_token: session.refresh_token.clone(),
            account: session.account.clone(),
            expired: false,
        };
        write(&self.path, &saved)?;
        state.epoch.account += 1;
        state.saved = Some(saved);
        state.session = Some(session);
        Ok(())
    }

    /// 退出登录：删掉本机保存的登录。
    pub fn log_out(&self) -> io::Result<()> {
        let mut state = self.lock();
        state.epoch.account += 1;
        state.saved = None;
        state.session = None;
        match fs::remove_file(&self.path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    pub fn set_enabled(&self, enabled: bool) {
        let mut state = self.lock();
        if enabled != state.enabled {
            state.enabled = enabled;
            state.epoch.enabled += 1;
        }
    }

    pub fn request_epoch(&self) -> Result<RequestEpoch, SourceError> {
        let state = self.lock();
        Self::verify(&state, state.epoch)?;
        Ok(state.epoch)
    }

    fn verify(state: &State, epoch: RequestEpoch) -> Result<&Saved, SourceError> {
        if !state.enabled || state.epoch != epoch {
            return Err(SourceError::Cancelled);
        }
        match &state.saved {
            Some(saved) if !saved.expired => Ok(saved),
            Some(_) => Err(SourceError::LoginExpired),
            None => Err(SourceError::LoginRequired),
        }
    }

    pub(super) fn while_active<T>(
        &self,
        epoch: RequestEpoch,
        action: impl FnOnce() -> T,
    ) -> Result<T, SourceError> {
        let state = self.lock();
        Self::verify(&state, epoch)?;
        Ok(action())
    }

    pub(super) fn user_id(&self, epoch: RequestEpoch) -> Result<String, SourceError> {
        Ok(Self::verify(&self.lock(), epoch)?.account.user_id.clone())
    }

    pub(super) fn session_for(
        &self,
        epoch: RequestEpoch,
        refresh: impl FnOnce(&str) -> Result<Session, SourceError>,
    ) -> Result<Session, SourceError> {
        {
            let state = self.lock();
            Self::verify(&state, epoch)?;
            if let Some(session) = &state.session
                && !session.expired()
            {
                return Ok(session.clone());
            }
        }
        let _refreshing = self.refreshing.lock().unwrap_or_else(|e| e.into_inner());
        let refresh_token = {
            let state = self.lock();
            let saved = Self::verify(&state, epoch)?;
            if let Some(session) = &state.session
                && !session.expired()
            {
                return Ok(session.clone());
            }
            saved.refresh_token.clone()
        };
        let result = refresh(&refresh_token);
        let mut state = self.lock();
        let saved = Self::verify(&state, epoch)?;
        match result {
            Ok(session) if session.account.user_id == saved.account.user_id => {
                let saved = Saved {
                    refresh_token: session.refresh_token.clone(),
                    account: session.account.clone(),
                    expired: false,
                };
                let _ = write(&self.path, &saved);
                state.saved = Some(saved);
                state.session = Some(session.clone());
                Ok(session)
            }
            Ok(_) => Err(SourceError::Unreadable),
            Err(SourceError::LoginExpired) => {
                Self::expire(&self.path, &mut state);
                Err(SourceError::LoginExpired)
            }
            Err(error) => Err(error),
        }
    }

    /// An OAuth rejection applies to the credentials that produced it.
    pub(super) fn reject_session(
        &self,
        epoch: RequestEpoch,
        token: &str,
        expire: bool,
    ) -> Result<(), SourceError> {
        let mut state = self.lock();
        Self::verify(&state, epoch)?;
        if state
            .session
            .as_ref()
            .is_some_and(|session| session.access_token == token)
        {
            if expire {
                Self::expire(&self.path, &mut state);
            } else {
                state.session = None;
            }
        }
        Ok(())
    }

    fn expire(path: &Path, state: &mut State) {
        state.session = None;
        if let Some(saved) = &mut state.saved {
            saved.expired = true;
            let _ = write(path, saved);
        }
    }
}

fn write(path: &Path, saved: &Saved) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec(saved).map_err(io::Error::other)?)?;
    fs::rename(tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_login_survives_reopen_and_log_out_removes_it() {
        let dir = tempfile::tempdir().unwrap();
        let account = PixivAccount::open(dir.path(), true);
        assert_eq!(account.state(), LoginState::LoggedOut);
        assert_eq!(account.request_epoch(), Err(SourceError::LoginRequired));

        let session = Session {
            access_token: "a".into(),
            expires_at: std::time::SystemTime::now() + std::time::Duration::from_secs(3600),
            refresh_token: "r".into(),
            account: Account {
                user_id: "11".into(),
                name: "画师".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
        };
        account.logged_in(session).unwrap();
        assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
        // 会话没过期时不联网就能拿到。
        assert_eq!(
            account
                .session_for(account.request_epoch().unwrap(), |_| panic!(
                    "session already present"
                ))
                .unwrap()
                .access_token,
            "a"
        );

        let reopened = PixivAccount::open(dir.path(), true);
        assert!(
            matches!(reopened.state(), LoginState::LoggedIn { account } if account.name == "画师")
        );

        reopened.log_out().unwrap();
        assert_eq!(reopened.state(), LoginState::LoggedOut);
        assert!(!dir.path().join(FILE).exists());
    }

    #[test]
    fn expired_login_does_not_touch_the_network() {
        let dir = tempfile::tempdir().unwrap();
        let saved = Saved {
            refresh_token: "r".into(),
            account: Account {
                user_id: "11".into(),
                name: "画师".into(),
                explicit_allowed: true,
                avatar: String::new(),
            },
            expired: true,
        };
        write(&dir.path().join(FILE), &saved).unwrap();
        let account = PixivAccount::open(dir.path(), true);
        assert!(matches!(account.state(), LoginState::Expired { .. }));
        assert_eq!(account.request_epoch(), Err(SourceError::LoginExpired));
    }

    #[test]
    fn old_oauth_refresh_rejection_does_not_touch_the_new_login() {
        fn session(id: &str, expires_at: std::time::SystemTime) -> Session {
            Session {
                access_token: id.into(),
                expires_at,
                refresh_token: id.into(),
                account: Account {
                    user_id: id.into(),
                    name: id.into(),
                    explicit_allowed: false,
                    avatar: String::new(),
                },
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let account = PixivAccount::open(dir.path(), true);
        account
            .logged_in(session("11", std::time::SystemTime::UNIX_EPOCH))
            .unwrap();
        let old = account.request_epoch().unwrap();
        assert_eq!(
            account
                .session_for(old, |_| {
                    account.log_out().unwrap();
                    account
                        .logged_in(session(
                            "22",
                            std::time::SystemTime::now() + std::time::Duration::from_secs(600),
                        ))
                        .unwrap();
                    Err(SourceError::LoginExpired)
                })
                .unwrap_err(),
            SourceError::Cancelled
        );
        assert_eq!(
            account.reject_session(old, "11", true),
            Err(SourceError::Cancelled)
        );
        let new = account.request_epoch().unwrap();
        assert_eq!(
            account
                .session_for(new, |_| panic!("the new login still has its session"))
                .unwrap()
                .access_token,
            "22"
        );
        account.set_enabled(false);
        account.set_enabled(true);
        assert_eq!(
            account.reject_session(new, "22", true),
            Err(SourceError::Cancelled)
        );
        assert!(matches!(account.state(), LoginState::LoggedIn { .. }));
    }
}
