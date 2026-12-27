//! 有决定的向前做完、没决定的撤回，以及启动时的恢复（#149）。

use super::*;

impl CaptureMoves {
    /// 按日志向前做完；做不完时日志留着，回执为 `pending`。
    pub(super) fn complete(&self, host: &impl MoveHost, journal: &Journal) -> MoveOutcome {
        match self.forward(host, journal) {
            Ok(done) => done,
            Err(error) => MoveOutcome::Pending {
                reason: reason(error),
            },
        }
    }

    pub(super) fn forward(
        &self,
        host: &impl MoveHost,
        journal: &Journal,
    ) -> Result<MoveOutcome, CaptureMoveError> {
        let source = host
            .library(&journal.source_library)
            .map_err(CaptureMoveError::Unavailable)?;
        let target = host
            .library(&journal.destination.library_id)
            .map_err(CaptureMoveError::Unavailable)?;
        let old = CollectedCapture {
            library_id: journal.source_library.clone(),
            image_id: journal.source.image_id.clone(),
        };
        let fallback = journal.original(&self.root);
        // 两库都已做完、只差删日志：不再改连或释放，仍在用的目标图要先核实原图。
        if let Some(row) = target.capture_move_row(&journal.request_id, "target")?
            && row.finished
        {
            target.publish_moving_target(&journal.request_id, &fallback)?;
            journal::remove(&self.root, &journal.request_id)?;
            return Ok(MoveOutcome::Moved {
                destination: journal.destination.clone(),
                reference: CollectedCapture {
                    library_id: journal.destination.library_id.clone(),
                    image_id: row.image_id,
                },
                capture_id: journal.capture_id.clone(),
                converted: Vec::new(),
                groups: Vec::new(),
            });
        }
        let hold = barrier::hold([
            journal.source_library.as_str(),
            journal.destination.library_id.as_str(),
        ]);
        let image = target.publish_moving_target(&journal.request_id, &fallback)?;
        let new = CollectedCapture {
            library_id: journal.destination.library_id.clone(),
            image_id: image,
        };
        crate::library::fault::hit(faults::AFTER_TARGET);
        let swapped =
            host.with_desk(|desk| desk.swap_library_source(&journal.members, &old, &new))?;
        host.with_history(|h| h.replace_collected(&journal.capture_id, &old, &new))?;
        crate::library::fault::hit(faults::AFTER_HISTORY);
        crate::library::fault::hit(faults::BEFORE_SOURCE);
        // 最后一次核对引用与立起标记在同一段桌面锁里：之后参考组再也加不进指着 A 那张的成员，
        // 直到 A 回收完（标记放下）。这时参考组里已有的引用都不是这次收藏的（这次的已改到 B）。
        // 等撤销的记录也在这段锁里核对（应用壳在桌面锁里登记与取出它们）。
        let (refs, held, mark) = host.with_desk(|desk| {
            desk.library_references(&old).map(|refs| {
                let held = host.undo_references(&old);
                let mark = moving::mark(&old, &refs);
                (refs, held, mark)
            })
        })?;
        let still = !refs.is_empty()
            || held
            || host.with_history(|h| h.collected_elsewhere(&old, &journal.capture_id));
        target.verify_moving_target(
            &journal.request_id,
            &new.image_id,
            &journal.source.sha256,
            &fallback,
        )?;
        source.release_moving_source(&journal.request_id, still)?;
        drop(mark);
        target.finish_moving_target(&journal.request_id)?;
        drop(hold);
        crate::library::fault::hit(faults::BEFORE_NOTIFY);
        journal::remove(&self.root, &journal.request_id)?;
        let mut groups: Vec<String> = swapped
            .members
            .iter()
            .filter(|(_, s)| *s == crate::reference_groups::SourceSwap::Replaced)
            .map(|(m, _)| m.group_id.clone())
            .collect();
        groups.dedup();
        Ok(MoveOutcome::Moved {
            destination: journal.destination.clone(),
            reference: new,
            capture_id: journal.capture_id.clone(),
            converted: swapped.converted,
            groups,
        })
    }

    pub(super) fn roll_back(
        &self,
        host: &impl MoveHost,
        journal: &Journal,
    ) -> Result<(), CaptureMoveError> {
        let source = host
            .library(&journal.source_library)
            .map_err(CaptureMoveError::Unavailable)?;
        let target = host
            .library(&journal.destination.library_id)
            .map_err(CaptureMoveError::Unavailable)?;
        self.roll_back_with(&source, &target, journal)
    }

    /// 没有决定：撤回两库的准备行与预留、暂存，最后删日志。
    pub(super) fn roll_back_with(
        &self,
        source: &Library,
        target: &Library,
        journal: &Journal,
    ) -> Result<(), CaptureMoveError> {
        source.abandon_capture_move(&journal.request_id)?;
        target.abandon_capture_move(&journal.request_id)?;
        journal::remove(&self.root, &journal.request_id)?;
        Ok(())
    }

    /// 启动时（显示受影响的读模型之前）处理留下的移动：有决定的做完，没决定的撤回，
    /// 图库不在的留到下次，不认识的日志原样保留。没有留下的移动时什么都不扫。
    pub fn recover(&self, host: &impl MoveHost) -> Vec<Recovered> {
        let ids = match journal::list(&self.root) {
            Ok(ids) => ids,
            Err(error) => {
                return vec![Recovered::Pending {
                    request_id: String::new(),
                    reason: reason(error),
                }];
            }
        };
        let mut out = Vec::new();
        for request_id in ids {
            let _running = self.claim(&request_id);
            let loaded = match journal::load(&self.root, &request_id) {
                Ok(loaded) => loaded,
                Err(error) => {
                    out.push(Recovered::Pending {
                        request_id,
                        reason: reason(error),
                    });
                    continue;
                }
            };
            out.push(match loaded {
                // 日志还没写下：只有原图副本与暂存，没有参与者记过它。
                None => match journal::remove(&self.root, &request_id) {
                    Ok(()) => Recovered::RolledBack { request_id },
                    Err(error) => Recovered::Pending {
                        request_id,
                        reason: reason(error),
                    },
                },
                Some(Loaded::Unknown) => Recovered::Unknown { request_id },
                Some(Loaded::Known(journal)) => match journal.decision {
                    Decision::Prepared => match self.roll_back(host, &journal) {
                        Ok(()) => Recovered::RolledBack { request_id },
                        Err(error) => Recovered::Pending {
                            request_id,
                            reason: reason(error),
                        },
                    },
                    Decision::Committed => match self.complete(host, &journal) {
                        MoveOutcome::Pending { reason } => {
                            Recovered::Pending { request_id, reason }
                        }
                        _ => Recovered::Completed { request_id },
                    },
                },
            });
        }
        out
    }

    /// 启动时、恢复之前：为留下的移动涉及的资料库立起读屏障，恢复做完放下之前，这些库的读取
    /// 等着（最多 [`barrier::WAIT_LIMIT`]）。没有留下的移动时为 `None`。
    pub fn hold_pending(&self) -> Option<barrier::BarrierHold> {
        let mut libraries = Vec::new();
        for request_id in journal::list(&self.root).ok()? {
            if let Ok(Some(Loaded::Known(journal))) = journal::load(&self.root, &request_id) {
                libraries.push(journal.source_library.clone());
                libraries.push(journal.destination.library_id.clone());
            }
        }
        (!libraries.is_empty()).then(|| barrier::hold(libraries.iter().map(String::as_str)))
    }

    /// 还有没做完的移动（日志目录里有东西）。
    pub fn has_pending(&self) -> bool {
        journal::list(&self.root).is_ok_and(|ids| !ids.is_empty())
    }
}
