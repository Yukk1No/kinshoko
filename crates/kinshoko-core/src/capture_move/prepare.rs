//! 跨库移动的备料与准备：独占与引用核对、原图副本、日志与各参与者的准备行（#149）。

use super::*;
use crate::atomic_file;

impl CaptureMoves {
    /// 各参与者此刻有没有本次收藏以外的引用：参考组（含回收位置）、等撤销的移出与拆分、别的截图。
    pub(super) fn referenced_elsewhere(
        host: &impl MoveHost,
        old: &CollectedCapture,
        capture_id: &str,
        ours: &[GroupMemberRef],
    ) -> Result<bool, CaptureMoveError> {
        // 等撤销的记录与参考组在同一段桌面锁里核对：应用壳在桌面锁里登记与取出撤销记录，
        // 撤销做到一半时不会两头都看不到。
        let (refs, held) = host.with_desk(|desk| {
            desk.library_references(old)
                .map(|refs| (refs, host.undo_references(old)))
        })?;
        if refs.iter().any(|m| !ours.contains(m)) || held {
            return Ok(true);
        }
        Ok(host.with_history(|h| h.collected_elsewhere(old, capture_id)))
    }

    pub(super) fn prepare(
        &self,
        host: &impl MoveHost,
        request: &CaptureMoveRequest,
        source: &Library,
        target: &Library,
        placement: PlacementRecord,
        old: CollectedCapture,
    ) -> Result<Journal, CaptureMoveError> {
        let capture_id = capture_of(&placement);
        let members = members_of(&placement).ok_or(CaptureMoveError::Conflict)?;
        let facts = source
            .moving_source(&placement)?
            .ok_or(CaptureMoveError::Conflict)?;
        if Self::referenced_elsewhere(host, &old, &capture_id, &members)? {
            return Err(CaptureMoveError::Conflict);
        }
        let plan =
            target.moving_target_plan(&facts.sha256, &placement.location, &request.destination)?;

        // 备料：锁外读原图、核哈希，写日志目录里的安全副本与目标库同卷的暂存。
        let bytes = std::fs::read(source.moving_original(&facts))?;
        if sha256_hex(&bytes) != facts.sha256 {
            return Err(CaptureMoveError::Conflict);
        }
        let journal = Journal {
            format: "kinshoko.capture-move".into(),
            version: journal::VERSION,
            request_id: request.request_id.clone(),
            placement_id: request.placement_id.clone(),
            destination: request.destination.clone(),
            decision: Decision::Prepared,
            capture_id: capture_id.clone(),
            source_library: old.library_id.clone(),
            source: facts.clone(),
            placement: placement.clone(),
            plan: plan.clone(),
            members: members.clone(),
        };
        // 日志先写下（未决定），再写副本与暂存：任何一步停下，撤回都知道该清哪个库的暂存。
        journal.save(&self.root)?;
        let prepared = (|| -> Result<crate::library::MovedSource, CaptureMoveError> {
            atomic_file::replace(&journal.original(&self.root), &bytes)?;
            if plan.created {
                let staging = target.moving_target_staging(&request.request_id);
                std::fs::create_dir_all(&staging)?;
                atomic_file::replace(&moving_staged_file(&staging, &facts), &bytes)?;
            }
            crate::library::fault::hit(faults::BEFORE_PREPARED);
            // 预留时在同一个写事务里重读的事实为准：之后它不再变（分级、整理都被预留挡住），
            // 目标库照它写，日志也记它。
            let frozen = source.reserve_moving_source(&request.request_id, &placement)?;
            if frozen.sha256 != facts.sha256 || frozen.rel_path != facts.rel_path {
                return Err(CaptureMoveError::Conflict);
            }
            target.reserve_moving_target(
                &request.request_id,
                &frozen,
                &placement,
                &request.destination,
                &plan,
            )?;
            // 预留之后再核一遍引用：扫描与预留之间新加的参考组成员、别的收藏不会被漏掉。
            if Self::referenced_elsewhere(host, &old, &capture_id, &members)? {
                return Err(CaptureMoveError::Conflict);
            }
            Ok(frozen)
        })();
        let frozen = match prepared {
            Ok(frozen) => frozen,
            Err(error) => {
                // 撤回没做完时日志留着（仍是未决定），下次启动或同一请求重试时再撤回。
                let _ = self.roll_back_with(source, target, &journal);
                return Err(error);
            }
        };
        crate::library::fault::hit(faults::AFTER_PREPARED);

        crate::library::fault::hit(faults::BEFORE_COMMIT);
        let committed = Journal {
            decision: Decision::Committed,
            source: frozen,
            ..journal
        };
        if let Err(error) = committed.save(&self.root) {
            let _ = self.roll_back_with(source, target, &committed);
            return Err(error.into());
        }
        crate::library::fault::hit(faults::AFTER_COMMIT);
        Ok(committed)
    }
}
