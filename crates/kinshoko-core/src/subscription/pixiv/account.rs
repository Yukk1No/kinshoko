//! 本机保存的 pixiv 登录：只存 refresh token 与账号显示信息，放在本设备数据目录，
//! 不进程序设置备份。refresh token 用 Windows DPAPI 按当前用户加密；退出登录时删掉。

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::auth::{Account, Session};
use crate::error_projection::Failure;
use crate::subscription::SourceError;

const FILE: &str = "pixiv-account.json";
const FORMAT: &str = "kinshoko.pixiv-account";
const FORMAT_VERSION: u32 = 2;

/// 订阅页显示的登录状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum LoginState {
    LoggedOut,
    LoggedIn {
        account: Account,
    },
    /// 登录失效（例如在 pixiv 改了密码，或本机凭据解不开）：检查暂停，重新登录后继续。
    Expired {
        account: Account,
    },
}

struct Saved {
    /// 解密后的 refresh token 只在内存里；写盘时经过 [`write`] 加密，序列化类型里没有这个字段。
    refresh_token: String,
    account: Account,
    expired: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProtectedSaved<'a> {
    format: &'static str,
    format_version: u32,
    protected_refresh_token: String,
    account: &'a Account,
    expired: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProtectedFile {
    format: String,
    format_version: u32,
    protected_refresh_token: String,
    account: Account,
    #[serde(default)]
    expired: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LegacyFile {
    refresh_token: String,
    account: Account,
    #[serde(default)]
    expired: bool,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum SavedFile {
    Protected(ProtectedFile),
    Legacy(LegacyFile),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct RequestEpoch {
    account: u64,
    enabled: u64,
}

struct State {
    epoch: RequestEpoch,
    saved: Option<Saved>,
    /// 本次运行中换到的会话；access token 过期前复用。
    session: Option<Session>,
}

/// pixiv 登录。线程安全：订阅检查线程与界面命令共用一份。
///
/// 也是订阅开关在运行时唯一的状态：设置只负责保存，打开时和设置改了以后由应用壳同步进来。
pub struct PixivAccount {
    path: PathBuf,
    state: Mutex<State>,
    refreshing: Mutex<()>,
    /// 订阅开关关着时为真。只在 `state` 的锁里和 `epoch.enabled` 一起改（[`Self::set_enabled`]）；
    /// 节拍器排队时不拿锁轮询它（[`Self::off_flag`]）。
    switched_off: AtomicBool,
}

/// 打开 pixiv 登录时发生的本地清理问题；登录本身仍按可读状态继续。
pub struct OpenedAccount {
    pub account: PixivAccount,
    /// 旧明文临时文件删不掉。只带系统错误，不带文件内容；下一次打开会重试。
    pub temporary_cleanup_error: Option<Failure>,
    /// 卸载或退出留下的主文件待删标记还没消费完。只带系统错误；标记没清完时不会采用主文件里的登录。
    pub pending_removal_error: Option<Failure>,
}

impl PixivAccount {
    /// 读 `dir/pixiv-account.json`；没有或读不懂时为未登录。旧明文格式在这里迁移成加密格式。
    pub fn open(dir: &Path, enabled: bool) -> PixivAccount {
        Self::open_with_report(dir, enabled).account
    }

    /// 同 [`Self::open`]，同时把本地清理失败交给应用壳记录。
    pub fn open_with_report(dir: &Path, enabled: bool) -> OpenedAccount {
        let path = dir.join(FILE);
        // 旧版本崩溃可能留下明文临时文件；它不是可恢复的登录状态，打开时清掉。
        // 删不掉不读内容、不记 token：交出不含内容的系统错误，下一次打开再试。
        let tmp = tmp_path(&path);
        let temporary_cleanup_error = remove_if_present(&tmp).err().map(Failure::system);
        // 卸载或退出时主文件可能还被占用。只要待删标记还在，就先消费它：
        // 删不掉时不能拿这份本该作废的凭据恢复登录；删掉或本来就不在时才清标记。
        let removal_marker = removal_marker_path(&path);
        let mut pending_removal_error = None;
        let saved = if removal_marker.exists() {
            pending_removal_error = consume_pending_removal(&path).err().map(Failure::system);
            None
        } else {
            read(&path)
        };
        OpenedAccount {
            account: PixivAccount {
                path,
                state: Mutex::new(State {
                    epoch: RequestEpoch {
                        account: 0,
                        enabled: 0,
                    },
                    saved,
                    session: None,
                }),
                refreshing: Mutex::default(),
                switched_off: AtomicBool::new(!enabled),
            },
            temporary_cleanup_error,
            pending_removal_error,
        }
    }

    /// 消费卸载留在任意数据根里的主文件待删标记；没有标记时什么也不做。
    pub fn retry_pending_removal(dir: &Path) -> io::Result<bool> {
        let path = dir.join(FILE);
        if !removal_marker_path(&path).exists() {
            return Ok(false);
        }
        consume_pending_removal(&path).map(|()| true)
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
        let tmp_path = tmp_path(&self.path);
        let account = remove_with_pending_marker(&self.path);
        let tmp = remove_if_present(&tmp_path);
        combine_removals([(&self.path, account), (&tmp_path, tmp)])
    }

    /// 打开或关掉订阅开关。改了时作废之前拿到的请求代次。
    pub fn set_enabled(&self, enabled: bool) {
        let mut state = self.lock();
        if enabled == self.enabled() {
            return;
        }
        self.switched_off.store(!enabled, Ordering::SeqCst);
        state.epoch.enabled += 1;
    }

    /// 订阅开关开着没有。
    pub fn enabled(&self) -> bool {
        !self.switched_off.load(Ordering::SeqCst)
    }

    /// 订阅开关关着时置位的标记，交给排队等节拍的请求当取消标记用。只读：改开关走 [`Self::set_enabled`]。
    pub fn off_flag(&self) -> &AtomicBool {
        &self.switched_off
    }

    /// CDN tests need an active epoch, not a Windows credential store.
    #[cfg(test)]
    pub(super) fn for_image_test(dir: &Path) -> Self {
        let account = Self::open(dir, true);
        account.lock().saved = Some(Saved {
            refresh_token: String::new(),
            account: Account {
                user_id: "1".into(),
                name: "Test".into(),
                explicit_allowed: false,
                avatar: String::new(),
            },
            expired: false,
        });
        account
    }

    pub fn request_epoch(&self) -> Result<RequestEpoch, SourceError> {
        let state = self.lock();
        self.verify(&state, state.epoch)?;
        Ok(state.epoch)
    }

    fn verify<'s>(&self, state: &'s State, epoch: RequestEpoch) -> Result<&'s Saved, SourceError> {
        if !self.enabled() || state.epoch != epoch {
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
        self.verify(&state, epoch)?;
        Ok(action())
    }

    pub(super) fn user_id(&self, epoch: RequestEpoch) -> Result<String, SourceError> {
        Ok(self.verify(&self.lock(), epoch)?.account.user_id.clone())
    }

    pub(super) fn session_for(
        &self,
        epoch: RequestEpoch,
        refresh: impl FnOnce(&str) -> Result<Session, SourceError>,
    ) -> Result<Session, SourceError> {
        {
            let state = self.lock();
            self.verify(&state, epoch)?;
            if let Some(session) = &state.session
                && !session.expired()
            {
                return Ok(session.clone());
            }
        }
        let _refreshing = self.refreshing.lock().unwrap_or_else(|e| e.into_inner());
        let refresh_token = {
            let state = self.lock();
            let saved = self.verify(&state, epoch)?;
            if let Some(session) = &state.session
                && !session.expired()
            {
                return Ok(session.clone());
            }
            saved.refresh_token.clone()
        };
        let result = refresh(&refresh_token);
        let mut state = self.lock();
        let saved = self.verify(&state, epoch)?;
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
        self.verify(&state, epoch)?;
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

fn tmp_path(path: &Path) -> PathBuf {
    path.with_extension("json.tmp")
}

fn removal_marker_path(path: &Path) -> PathBuf {
    path.with_extension("json.remove")
}

fn consume_pending_removal(path: &Path) -> io::Result<()> {
    let marker = removal_marker_path(path);
    remove_if_present(path).and_then(|()| remove_if_present(&marker))
}

/// 主文件删除失败时留下待删标记；成功或本来就不在时清掉旧标记。标记是下次打开前不采用这份凭据的唯一持久状态。
fn remove_with_pending_marker(path: &Path) -> io::Result<()> {
    let marker = removal_marker_path(path);
    match remove_if_present(path) {
        Ok(()) => remove_if_present(&marker),
        Err(e) => {
            if let Err(marker_error) = fs::write(&marker, b"") {
                return Err(io::Error::other(format!(
                    "{e}; pending removal marker could not be written: {marker_error}"
                )));
            }
            Err(e)
        }
    }
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 退出登录时主文件与临时文件各自尝试；两个都失败时把两个原因都带回去。
fn combine_removals<const N: usize>(removals: [(&Path, io::Result<()>); N]) -> io::Result<()> {
    let failed: Vec<String> = removals
        .into_iter()
        .filter_map(|(path, result)| result.err().map(|e| format!("{}: {e}", path.display())))
        .collect();
    match failed.len() {
        0 => Ok(()),
        1 => Err(io::Error::other(failed.into_iter().next().unwrap())),
        _ => Err(io::Error::other(failed.join("; "))),
    }
}

fn read(path: &Path) -> Option<Saved> {
    let file: SavedFile = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    match file {
        SavedFile::Legacy(legacy) => {
            let saved = Saved {
                refresh_token: legacy.refresh_token,
                account: legacy.account,
                expired: legacy.expired,
            };
            // 写不成时仍用读到的登录继续运行，下次启动再迁移；临时文件只有密文，不写明文副本。
            let _ = write(path, &saved);
            Some(saved)
        }
        SavedFile::Protected(protected) => {
            if protected.format != FORMAT || protected.format_version != FORMAT_VERSION {
                return None;
            }
            let (refresh_token, expired) = if protected.expired {
                (String::new(), true)
            } else {
                match unprotect_token(&protected.protected_refresh_token) {
                    Some(token) => (token, false),
                    // 换了 Windows 用户或复制到别的电脑后 DPAPI 解不开：账号状态还在，要求重新登录。
                    None => (String::new(), true),
                }
            };
            Some(Saved {
                refresh_token,
                account: protected.account,
                expired,
            })
        }
    }
}

fn protect_token(refresh_token: &str) -> io::Result<String> {
    Ok(STANDARD.encode(kinshoko_dpapi::protect(refresh_token.as_bytes())?))
}

fn unprotect_token(protected: &str) -> Option<String> {
    let protected = STANDARD.decode(protected).ok()?;
    let plain = kinshoko_dpapi::unprotect(&protected).ok()?;
    String::from_utf8(plain).ok()
}

#[cfg(test)]
thread_local! {
    static FAIL_NEXT_REPLACE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
fn fail_next_replace_for_test() {
    FAIL_NEXT_REPLACE.with(|fail| fail.set(true));
}

fn replace(tmp: &Path, path: &Path) -> io::Result<()> {
    #[cfg(test)]
    if FAIL_NEXT_REPLACE.with(|fail| fail.replace(false)) {
        return Err(io::Error::other("injected replace failure"));
    }
    fs::rename(tmp, path)
}

fn write(path: &Path, saved: &Saved) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let protected = ProtectedSaved {
        format: FORMAT,
        format_version: FORMAT_VERSION,
        protected_refresh_token: protect_token(&saved.refresh_token)?,
        account: &saved.account,
        expired: saved.expired,
    };
    let bytes = serde_json::to_vec(&protected).map_err(io::Error::other)?;
    let tmp = tmp_path(path);
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        replace(&tmp, path)?;
        remove_if_present(&removal_marker_path(path))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[cfg(test)]
mod tests;
