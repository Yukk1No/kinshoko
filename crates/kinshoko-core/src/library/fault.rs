//! 故障注入点：只供崩溃恢复测试与 Eagle 检查工具在子进程里模拟崩溃，不在对外接口上。
//!
//! 环境变量 `KINSHOKO_FAULT=<注入点>@<第几次>`（省略 `@` 时为第 1 次）。进程第 n 次
//! 经过该注入点时立即以退出码 [`EXIT_CODE`] 结束，不运行析构、不提交事务，相当于断电或被杀。
//! 没有设置这个环境变量时注入点什么都不做。

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};

const ENV: &str = "KINSHOKO_FAULT";
const EXIT_CODE: i32 = 99;

/// 导入：暂存文件已写入并校验，还没有 pending 记录。
pub(super) const IMPORT_AFTER_STAGING: &str = "import_after_staging";
/// 导入：pending 记录已提交，原文件还没有发布。
pub(super) const IMPORT_AFTER_PENDING: &str = "import_after_pending";
/// 导入：原文件已发布，参考图还没有提交。
pub(super) const IMPORT_AFTER_PUBLISH: &str = "import_after_publish";
/// 导入：提交事务里已写入参考图与来源，COMMIT 之前。
pub(super) const IMPORT_BEFORE_COMMIT: &str = "import_before_commit";

/// 备份：复制了一个原文件之后（快照还没完成）。
pub(crate) const BACKUP_AFTER_COPY: &str = "backup_after_copy";
/// 恢复备份：内容已核对、日志已改成等登记，应用壳还没登记到本设备。
pub(crate) const RESTORE_AFTER_COMMIT: &str = "content_restore_committed";
/// 永久删除：参考图记录已删除并提交，原文件还没有清除。
pub(super) const PERMANENT_DELETE_AFTER_COMMIT: &str = "permanent_delete_after_commit";
/// 永久删除：待清记录已销账，撤回到暂存区的文件还没删。
pub(super) const PERMANENT_DELETE_BEFORE_UNLINK: &str = "permanent_delete_before_unlink";

/// 提交打标结果：事务里已写入模型标签，还没有写分级建议。
pub(super) const TAGGING_AFTER_TAGS: &str = "tagging_commit_after_tags";
/// 提交打标结果：事务里已写入分级建议，还没有记完成状态。
pub(super) const TAGGING_AFTER_RATING: &str = "tagging_commit_after_rating";
/// 提交打标结果：事务里已记完成状态，COMMIT 之前。
pub(super) const TAGGING_AFTER_STATE: &str = "tagging_commit_after_state";

struct Armed {
    point: String,
    nth: u32,
    hits: AtomicU32,
}

impl Armed {
    fn triggers(&self, point: &str) -> bool {
        self.point == point && self.hits.fetch_add(1, Ordering::SeqCst) + 1 == self.nth
    }
}

fn triggered(point: &str) -> bool {
    static ARMED: OnceLock<Option<Armed>> = OnceLock::new();
    ARMED
        .get_or_init(|| {
            let spec = std::env::var(ENV).ok()?;
            let (point, nth) = match spec.split_once('@') {
                Some((p, n)) => (p, n.parse().ok()?),
                None => (spec.as_str(), 1),
            };
            Some(Armed {
                point: point.to_owned(),
                nth,
                hits: AtomicU32::new(0),
            })
        })
        .as_ref()
        .is_some_and(|armed| armed.triggers(point))
}

#[cfg(test)]
type Interleaving = (&'static str, Box<dyn FnOnce()>);
#[cfg(test)]
thread_local! {
    static NEXT: std::cell::RefCell<Option<Interleaving>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
pub(super) fn once(point: &'static str, f: impl FnOnce() + 'static) {
    NEXT.set(Some((point, Box::new(f))));
}

#[cfg(test)]
pub(super) fn interleave(point: &str) {
    if let Some((_, action)) = NEXT.with_borrow_mut(|slot| slot.take_if(|(at, _)| *at == point)) {
        action();
    }
}

/// 经过注入点 `point`。
pub(crate) fn hit(point: &str) {
    if triggered(point) {
        std::process::exit(EXIT_CODE);
    }
}

/// A fallible operation may simulate failure instead of terminating the subprocess.
pub(super) fn fail(point: &str) -> bool {
    if !triggered(point) {
        return false;
    }
    if std::env::var("KINSHOKO_FAULT_ACTION").as_deref() == Ok("error") {
        return true;
    }
    std::process::exit(EXIT_CODE)
}

/// A transactional storage boundary. KINSHOKO_FAULT_ACTION=error returns SQLITE_FULL.
pub(crate) fn storage(point: &str) -> rusqlite::Result<()> {
    if fail(point) {
        return Err(rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
            Some("injected storage write failure".into()),
        ));
    }
    Ok(())
}

#[test]
fn only_matching_hits_count_towards_the_requested_occurrence() {
    let fault = Armed {
        point: IMPORT_AFTER_PENDING.into(),
        nth: 2,
        hits: AtomicU32::new(0),
    };
    assert!(!fault.triggers(IMPORT_AFTER_STAGING));
    assert!(!fault.triggers(IMPORT_AFTER_PENDING));
    assert!(fault.triggers(IMPORT_AFTER_PENDING));
    assert!(!fault.triggers(IMPORT_AFTER_PENDING));
}
