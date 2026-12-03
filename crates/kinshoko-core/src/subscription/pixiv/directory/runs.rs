//! 读取的运行状态与写事务。
//!
//! 运行状态的锁也是目录的“可见性锁”：读目录、每一次写事务与每一次结束一轮，都从开始拿到提交之后。
//! 所以读到的版本号与“有没有一轮在读、上一轮为什么没读完”总是同一时刻的——一轮结束时，
//! 版本号加一、清掉这一轮的登记在同一段锁里做完，推出去的版本号一定对应已经结束的状态。

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::Ordering;

use rusqlite::{Transaction, TransactionBehavior};

use super::scan::{discard_candidate, failure, is_candidate};
use super::{ArtistDirectory, DirectoryError, Run};
use crate::error_projection::Failure;
use crate::subscription::SourceError;
use crate::subscription::pixiv::RequestEpoch;

/// 正在读的一轮与上一轮没读完的原因。只能经 [`ArtistDirectory::runs`] 拿到（拿着锁）。
#[derive(Default)]
pub(super) struct Runs {
    pub(super) flight: Option<Run>,
    /// 上一轮没读完的原因，按账号记。
    pub(super) failed: Option<(String, Failure)>,
}

impl Runs {
    /// `run` 还是登记着的这一轮。
    pub(super) fn is_current(&self, run: &Run) -> bool {
        self.flight
            .as_ref()
            .is_some_and(|flight| Arc::ptr_eq(&flight.inner, &run.inner))
    }

    /// 这个账号正在进行的一轮与上一轮没读完的原因。
    pub(super) fn state_of(&self, owner: &str) -> (Option<Run>, Option<Failure>) {
        let running = self
            .flight
            .as_ref()
            .filter(|run| run.inner.owner == owner && !run.cancelled())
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

    /// 停下登记着的一轮：丢掉它读到的页、版本号加一，与清掉登记在同一段锁里。
    /// `reason` 给了时记成这个账号上一轮没读完的原因。
    pub(super) fn stop_flight(
        &self,
        runs: &mut Runs,
        reason: Option<SourceError>,
    ) -> Result<(), DirectoryError> {
        let Some(run) = runs.flight.take() else {
            return Ok(());
        };
        run.inner.cancel.store(true, Ordering::SeqCst);
        if let Some(reason) = reason {
            runs.failed = Some((run.inner.owner.clone(), failure(reason)));
        }
        self.write(runs, None, |tx| {
            if is_candidate(tx, &run)? {
                discard_candidate(tx, &run.inner.owner)?;
            }
            Self::bump(tx)?;
            Ok(())
        })
    }

    /// 结束一轮（读完整、只核对了第一页、失败或取消）。`finish` 在同一段锁里的写事务里落盘，
    /// 只在这一轮仍是数据库里记的那一轮、且没被取消时做；做不成时按 `Cancelled` 收尾。
    /// 失败时只丢这一轮读到的页，已提交的一代不动。版本号加一与清掉登记一起做完才放锁。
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
        if let Err(reason) = ended {
            // 在锁里停：锁外先停的话，读的人会在旧版本号下看到“没在读”。
            run.inner.cancel.store(true, Ordering::SeqCst);
            // 换过号也照样丢：这些页只属于这一轮。
            let _ = self.write(&runs, None, |tx| {
                let mine = is_candidate(tx, run)?;
                if mine {
                    discard_candidate(tx, &run.inner.owner)?;
                }
                if mine || current {
                    Self::bump(tx)?;
                }
                Ok(())
            });
            if current {
                runs.failed = Some((run.inner.owner.clone(), failure(reason)));
            }
        }
        if current {
            runs.flight = None;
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
        // 丢不掉时也不要紧：只认登记着的一轮读到的页，下一轮开始时还会再清。
        let _ = self.stop_flight(&mut runs, None);
        runs.failed = None;
    }

    /// 只留下 `owner` 的关注记录，别的账号的全部删掉（退出登录时 `owner` 为空，全删）。
    /// 订阅名单不分账号，不动。
    pub fn retain_only(&self, owner: Option<&str>) -> Result<(), DirectoryError> {
        let mut runs = self.runs();
        if runs
            .flight
            .as_ref()
            .is_some_and(|run| Some(run.inner.owner.as_str()) != owner)
        {
            self.stop_flight(&mut runs, None)?;
        }
        if runs
            .failed
            .as_ref()
            .is_some_and(|(failed, _)| Some(failed.as_str()) != owner)
        {
            runs.failed = None;
        }
        let owner = owner.unwrap_or_default();
        self.write(&runs, None, |tx| {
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

impl ArtistDirectory {
    /// 删掉 `owner` 以外的账号的关注记录（退出登录时 `owner` 为空，全删；其中有非公开关注）。
    /// 动手前先留下记号文件 `marker`，删完才去掉：删不掉时报错，记号留着，
    /// 下次启动（[`Self::finish_forgetting`]）或下次登录、退出登录时再删。
    pub fn forget_others(&self, owner: Option<&str>, marker: &Path) -> Result<(), DirectoryError> {
        // 记号写不下时照样删：删成了就不需要它。
        let _ = std::fs::write(marker, b"");
        self.retain_only(owner)?;
        let _ = std::fs::remove_file(marker);
        Ok(())
    }

    /// 上次没删完（还留着记号）时再删一次。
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
