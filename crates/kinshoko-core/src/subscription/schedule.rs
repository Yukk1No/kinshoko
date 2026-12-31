//! 什么时候检查（#366、#368）。
//!
//! 只在 Kinshoko 运行时（含托盘）检查，所以按“上次检查到现在隔了多久”判断：退出期间错过的检查，
//! 重新打开后立即补上，不会一次补多轮。遇到频率限制时，整个订阅来源退避到约定时间。

use super::{SourceError, SourceId, Subscription};

/// 第一次退避 15 分钟，连续再遇到时翻倍，最多 24 小时。
const FIRST_BACKOFF_MS: i64 = 15 * 60 * 1000;
const MAX_BACKOFF_MS: i64 = 24 * 60 * 60 * 1000;
/// 检查没完成（不是频率限制）后，至少隔这么久再试。
pub const RETRY_MS: i64 = 30 * 60 * 1000;

/// 这条订阅最早什么时候可以再查。
fn due_at(s: &Subscription, now: i64) -> i64 {
    let regular = match s.last_checked_at {
        None => now,
        Some(at) if at > now => now,
        Some(at) => at + s.target.check_interval_ms(),
    };
    match s.last_failed_at {
        Some(at) if at <= now && s.last_error != Some(SourceError::RateLimited) => {
            regular.max(at + RETRY_MS)
        }
        _ => regular,
    }
}

/// Due subscriptions, oldest check first (never checked comes first).
/// Source backoff gates rate limits. Other failures also wait for [`RETRY_MS`].
pub fn due(
    subscriptions: &[Subscription],
    now: i64,
    backed_off: impl Fn(SourceId) -> bool,
) -> Vec<&Subscription> {
    let mut due: Vec<&Subscription> = subscriptions
        .iter()
        .filter(|s| !backed_off(s.target.source()))
        .filter(|s| due_at(s, now) <= now)
        .collect();
    due.sort_by_key(|s| s.last_checked_at.unwrap_or(i64::MIN));
    due
}

/// 第 `level` 次连续遇到频率限制（从 0 起）后要退避多久。
pub fn backoff_ms(level: u32) -> i64 {
    FIRST_BACKOFF_MS
        .saturating_mul(1i64 << level.min(16))
        .min(MAX_BACKOFF_MS)
}

/// 下次最早什么时候有订阅到期；没有订阅时为空。应用壳据此决定睡多久。
pub fn next_due(subscriptions: &[Subscription], now: i64) -> Option<i64> {
    subscriptions.iter().map(|s| due_at(s, now)).min()
}
