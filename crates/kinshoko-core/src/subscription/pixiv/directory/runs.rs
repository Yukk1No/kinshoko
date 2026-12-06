//! 读取的运行状态与写事务。
//!
//! 运行状态的锁也是目录的“可见性锁”：读目录、每一次写事务与每一次结束一轮，都从开始拿到提交之后。
//! 所以读到的版本号与“有没有一轮在读、上一轮为什么没读完”总是同一时刻的——一轮结束时，
//! 版本号加一、清掉这一轮的登记在同一段锁里做完，推出去的版本号一定对应已经结束的状态。
//!
//! 内存里的登记只在版本号加一的那个事务提交之后才改：清理事务回滚时（例如磁盘写不进），
//! 这一轮照样登记着、照样显示在读（它读到的页也还在库里），停下它的原因记着，
//! 下一次拿锁停它（再开始、取消、退出登录或读取线程自己收尾）时重做清理。

use std::io::Write;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use rusqlite::{Transaction, TransactionBehavior};

use super::scan::{discard_candidate, failure, is_candidate};
use super::{ArtistDirectory, DirectoryError, Run};
use crate::error_projection::Failure;
use crate::subscription::pixiv::RequestEpoch;
use crate::subscription::{SourceError, StoreError};

/// 正在读的一轮与上一轮没读完的原因。只能经 [`ArtistDirectory::runs`] 拿到（拿着锁）。
#[derive(Default)]
pub(super) struct Runs {
    pub(super) flight: Option<Run>,
    /// 上一轮没读完的原因，按账号记。
    pub(super) failed: Option<(String, Failure)>,
    /// 清理没提交成、`flight` 还登记着时，第一次停它时给的原因（可能没有）；清理做成时记进 `failed`。
    stopping: Option<Option<SourceError>>,
}

impl Runs {
    /// `run` 还是登记着的这一轮。
    pub(super) fn is_current(&self, run: &Run) -> bool {
        self.flight
            .as_ref()
            .is_some_and(|flight| Arc::ptr_eq(&flight.inner, &run.inner))
    }

    /// 这个账号正在进行的一轮与上一轮没读完的原因。已经叫停、清理还没提交成的一轮也算在读：
    /// 它读到的页还在库里，版本号也还没变。
    pub(super) fn state_of(&self, owner: &str) -> (Option<Run>, Option<Failure>) {
        let running = self
            .flight
            .as_ref()
            .filter(|run| run.inner.owner == owner)
            .cloned();
        let failed = self
            .failed
            .as_ref()
            .filter(|(failed, _)| failed == owner)
            .map(|(_, failure)| failure.clone());
        (running, failed)
    }
}

impl ArtistDirectory {
    /// 写事务：调用方拿着运行状态的锁（`_runs` 是凭证）。`epoch` 给了时提交前再看一次账号还是这一个，
    /// 换过号时整个作废；收尾清理（丢掉这一轮的页）不看账号。
    ///
    /// 用 IMMEDIATE 事务：先拿写锁再读，读到的订阅与写下的改动之间插不进别的写入。
    pub(super) fn write<T>(
        &self,
        _runs: &Runs,
        epoch: Option<RequestEpoch>,
        f: impl FnOnce(&Transaction) -> Result<T, DirectoryError>,
    ) -> Result<T, DirectoryError> {
        let mut conn = self.store.conn();
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let value = f(&tx)?;
        match epoch {
            Some(epoch) => self.account.while_active(epoch, || tx.commit())??,
            None => tx.commit()?,
        }
        Ok(value)
    }

    /// 拿着运行状态的锁做一个按账号作废的写事务。
    pub(super) fn transaction<T>(
        &self,
        epoch: RequestEpoch,
        f: impl FnOnce(&Transaction) -> Result<T, DirectoryError>,
    ) -> Result<T, DirectoryError> {
        let runs = self.runs();
        self.write(&runs, Some(epoch), f)
    }

    /// 停下登记着的一轮：丢掉它读到的页、版本号加一，提交之后才清掉登记。
    /// `reason` 给了时记成这个账号上一轮没读完的原因（上次没停成时记着的原因优先）。
    ///
    /// 清理没提交成时报错，登记与读到的页都不动、版本号不变，原因留着等下次重做。
    pub(super) fn stop_flight(
        &self,
        runs: &mut Runs,
        reason: Option<SourceError>,
    ) -> Result<(), DirectoryError> {
        let Some(run) = runs.flight.clone() else {
            return Ok(());
        };
        // 不管清理成不成都要停下读取线程；读到的页由登记着的这一轮的清理负责丢。
        run.inner.cancel.store(true, Ordering::SeqCst);
        // 上次没停成时以那一次的意图为准（包括“不记原因”）。
        let reason = runs.stopping.take().unwrap_or(reason);
        let cleaned = self.write(runs, None, |tx| {
            if is_candidate(tx, &run)? {
                discard_candidate(tx, &run.inner.owner)?;
            }
            Self::bump(tx)?;
            Ok(())
        });
        if let Err(error) = cleaned {
            runs.stopping = Some(reason);
            return Err(error);
        }
        runs.flight = None;
        if let Some(reason) = reason {
            runs.failed = Some((run.inner.owner.clone(), failure(reason)));
        }
        Ok(())
    }

    /// 结束一轮（读完整、只核对了第一页、失败或取消）。`finish` 在同一段锁里的写事务里落盘，
    /// 只在这一轮仍是数据库里记的那一轮、且没被取消时做；做不成时按 `Cancelled` 收尾。
    /// 失败时只丢这一轮读到的页，已提交的一代不动。版本号加一的事务提交之后才清掉登记；
    /// 丢页的事务回滚时按 [`Self::stop_flight`] 留着登记，等下次重做。
    pub(super) fn settle(
        &self,
        run: &Run,
        ending: Result<impl FnOnce(&Transaction) -> Result<(), DirectoryError>, SourceError>,
    ) {
        let mut runs = self.runs();
        let current = runs.is_current(run);
        let ended = ending.and_then(|finish| {
            self.write(&runs, Some(run.inner.epoch), |tx| {
                if !is_candidate(tx, run)? || run.cancelled() {
                    return Err(SourceError::Cancelled.into());
                }
                finish(tx)?;
                Self::bump(tx)?;
                Ok(())
            })
            .map_err(source_reason)
        });
        match ended {
            Ok(()) => {
                if current {
                    runs.flight = None;
                }
            }
            // 换过号也照样丢：这些页只属于这一轮。丢不成时登记留着，下次拿锁停它时重做。
            Err(reason) if current => {
                let _ = self.stop_flight(&mut runs, Some(reason));
            }
            // 已经不是登记着的这一轮（被停下或被新的一轮换掉）：库里还记着它时只丢它的页。
            Err(_) => {
                run.inner.cancel.store(true, Ordering::SeqCst);
                let _ = self.write(&runs, None, |tx| {
                    if is_candidate(tx, run)? {
                        discard_candidate(tx, &run.inner.owner)?;
                        Self::bump(tx)?;
                    }
                    Ok(())
                });
            }
        }
    }

    /// 这一轮没能开始（例如建不了读取线程）：按 `run` 收尾。已经不是登记着的这一轮时什么也不做。
    pub fn abort(&self, run: &Run, reason: SourceError) {
        self.settle(
            run,
            Err::<fn(&Transaction) -> Result<(), DirectoryError>, _>(reason),
        );
    }

    /// 停下正在进行的一轮（关掉订阅功能、退出登录时）。
    pub fn cancel_all(&self) {
        let mut runs = self.runs();
        // 丢不掉时登记留着，下次开始、退出登录或读取线程收尾时再丢；那之前上一轮的原因也不动。
        if self.stop_flight(&mut runs, None).is_ok() {
            runs.failed = None;
        }
    }

    /// 只留下 `owner` 的关注记录，别的账号的全部删掉（退出登录时 `owner` 为空，全删）。
    /// 订阅名单不分账号，不动。
    pub fn retain_only(&self, owner: Option<&str>) -> Result<(), DirectoryError> {
        let mut runs = self.runs();
        self.retain_only_locked(&mut runs, owner)
    }

    fn retain_only_locked(
        &self,
        runs: &mut Runs,
        owner: Option<&str>,
    ) -> Result<(), DirectoryError> {
        if runs
            .flight
            .as_ref()
            .is_some_and(|run| Some(run.inner.owner.as_str()) != owner)
        {
            self.stop_flight(runs, None)?;
        }
        if runs
            .failed
            .as_ref()
            .is_some_and(|(failed, _)| Some(failed.as_str()) != owner)
        {
            runs.failed = None;
        }
        let owner = owner.unwrap_or_default();
        self.write(runs, None, |tx| {
            tx.execute(
                "DELETE FROM pixiv_first_page WHERE owner_user_id != ?1",
                [owner],
            )?;
            let mut removed = 0;
            for table in [
                "pixiv_follow_member",
                "pixiv_follow_write",
                "pixiv_follow_sync",
            ] {
                removed += tx.execute(
                    &format!("DELETE FROM {table} WHERE owner_user_id != ?1"),
                    [owner],
                )?;
            }
            if removed > 0 {
                Self::bump(tx)?;
            }
            Ok(())
        })
    }
}

/// 记号文件里写的意图：只留这个账号的关注时是 `keep:<账号>`，全删时是空的。
/// 旧版本写下的记号都是空的，按全删认：宁可多删本机记着的关注，下次读关注名单时会再读回来。
fn marker_intent(owner: Option<&str>) -> String {
    owner
        .map(|owner| format!("keep:{owner}"))
        .unwrap_or_default()
}

/// 记号里的待清理意图。认不出的内容按全删认。
fn pending_marker_intent(pending: &[u8]) -> Option<Option<&str>> {
    if pending.is_empty() {
        return Some(None);
    }
    pending
        .strip_prefix(b"keep:")
        .and_then(|owner| std::str::from_utf8(owner).ok())
        .map(Some)
}

/// 合并上次没做完的与这次请求的删除范围：只有两次都只留同一个账号时才只留它，
/// 其余组合都升格成全删。删除范围只能变严，不能被后到的“只留某账号”放宽。
fn merged_marker_intent(pending: Option<&[u8]>, owner: Option<&str>) -> String {
    let Some(pending) = pending else {
        return marker_intent(owner);
    };
    let strictest = match (pending_marker_intent(pending), owner) {
        (Some(Some(pending)), Some(owner)) if pending == owner => Some(owner),
        _ => None,
    };
    marker_intent(strictest)
}

/// 读出上次没做完的意图，与这次请求的删除范围按最严格的范围合并，原子替换记号文件。
/// 写不下时报错，旧记号不动（原子的替换要么整块换上，要么留旧文件）。
fn persist_marker_intent(owner: Option<&str>, marker: &Path) -> Result<String, DirectoryError> {
    let pending = match std::fs::read(marker) {
        Ok(pending) => Some(pending),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        // 读不出时按全删合并；写记号失败会在下面拦住删除。
        Err(_) => Some(Vec::new()),
    };
    let intent = merged_marker_intent(pending.as_deref(), owner);
    let dir = marker.parent().ok_or_else(|| {
        StoreError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "follow forget marker has no parent",
        ))
    })?;
    let temporary = dir.join(format!(
        ".pixiv-follow.forget.{}.tmp",
        uuid::Uuid::new_v4().simple()
    ));
    let written = (|| {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(intent.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temporary, marker)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written.map_err(StoreError::Io)?;
    Ok(intent)
}

impl ArtistDirectory {
    /// 只把这次删除范围合并进记号并落盘，还不动关注记录。退出登录先在退出提交前做这一步：
    /// 记号写不下时退出不能生效，免得旧 `keep:<账号>` 在退出后继续放行上一代非公开关注。
    pub fn prepare_forgetting(
        &self,
        owner: Option<&str>,
        marker: &Path,
    ) -> Result<(), DirectoryError> {
        let _runs = self.runs();
        persist_marker_intent(owner, marker)?;
        Ok(())
    }

    /// 删掉 `owner` 以外的账号的关注记录（退出登录时 `owner` 为空，全删；其中有非公开关注）。
    /// 动手前先读出上次没做完的意图，与这次请求的意图按最严格的删除范围合并，写进记号文件
    /// `marker`，然后才删除；删完才去掉记号。删不掉时报错，记号留着，下次启动
    /// （[`Self::finish_forgetting`]）或下次登录、退出登录时再删。
    ///
    /// 退出登录（全删）没删完又登回同一个账号时，上一次登录留下的非公开关注也要删掉；
    /// 换号清理（只留某账号）没删完又退出登录时，记号也立刻升格成全删，不能停在只留那个账号。
    /// 记号写不下时不删除：否则清理再失败就没有可靠的最严格意图可恢复。
    /// 读写记号与删除都拿着运行状态的锁，两次同时来的退出与登录不会交错改记号。
    pub fn forget_others(&self, owner: Option<&str>, marker: &Path) -> Result<(), DirectoryError> {
        let mut runs = self.runs();
        let intent = persist_marker_intent(owner, marker)?;
        let cleanup_owner = intent.strip_prefix("keep:").map(str::to_owned);
        self.retain_only_locked(&mut runs, cleanup_owner.as_deref())?;
        let _ = std::fs::remove_file(marker);
        Ok(())
    }

    /// 上次没删完（还留着记号）时再删一次；记号里的意图按 [`Self::forget_others`] 先做。
    pub fn finish_forgetting(
        &self,
        owner: Option<&str>,
        marker: &Path,
    ) -> Result<(), DirectoryError> {
        if !marker.exists() {
            return Ok(());
        }
        self.forget_others(owner, marker)
    }
}

/// 读取线程只报来源的原因：记录写不进时是 `Store`。
pub(super) fn source_reason(error: DirectoryError) -> SourceError {
    match error {
        DirectoryError::Source(reason) => reason,
        _ => SourceError::Store,
    }
}
