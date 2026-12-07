//! 换位置的凭据（#149）。

use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 换位置的凭据：只由本进程的收藏发出，闲置一段时间、用过或重启后失效。
#[derive(Default)]
pub struct MoveCredentials {
    issued: Mutex<Vec<(String, String, Instant)>>,
}

/// 凭据闲置这么久就失效（回执的提示早已消失，对话框也没再碰它）。
pub const CREDENTIAL_IDLE: Duration = Duration::from_secs(30 * 60);
const CREDENTIALS_KEPT: usize = 256;

impl MoveCredentials {
    /// 收藏完成：`placement_id` 在 `library_id` 里，可以换位置。
    pub fn issue(&self, placement_id: &str, library_id: &str) {
        let mut issued = self.issued.lock().unwrap_or_else(|e| e.into_inner());
        issued.retain(|(p, ..)| p != placement_id);
        issued.push((
            placement_id.to_owned(),
            library_id.to_owned(),
            Instant::now(),
        ));
        let excess = issued.len().saturating_sub(CREDENTIALS_KEPT);
        issued.drain(..excess);
    }

    /// 仍有效的凭据所在的资料库；用一次就刷新闲置时间。
    pub(super) fn library_of(&self, placement_id: &str) -> Option<String> {
        let mut issued = self.issued.lock().unwrap_or_else(|e| e.into_inner());
        issued.retain(|(.., at)| at.elapsed() < CREDENTIAL_IDLE);
        let found = issued.iter_mut().find(|(p, ..)| p == placement_id)?;
        found.2 = Instant::now();
        Some(found.1.clone())
    }

    /// 对话框关掉、提示过期：这张凭据不再能发起移动。
    pub fn release(&self, placement_id: &str) {
        self.issued
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|(p, ..)| p != placement_id);
    }
}
