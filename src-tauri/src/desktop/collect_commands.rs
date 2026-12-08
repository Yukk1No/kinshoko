//! 收藏截图（#149）：成批收藏 `collect_captures` 与旧的单项 `collect_capture` 共用一个内核。
//!
//! 顺序：认领 `requestId`（同一次重试拿回同一份回执）→ 固定一次目标（显式只核对，直存按截图收藏的
//! 记忆与登记顺序）→ 历史短锁取租约 → 锁外一次导入（放置与导入同一事务登记）→ 一次历史提交 →
//! 定义发布 → 一次按组聚合的改连与一次通知 → 登记放置的成员 → 显式目标写记忆。内容提交以后的
//! 失败都作为回执里的警告公开，这些项不给换位置用的凭据；动作没开始就失败时才返回命令错误。

use std::sync::LazyLock;

use kinshoko_core::CaptureDestinationBasis;
use kinshoko_core::desktop::{
    CaptureCollectReceipt, CollectFacts, CollectLedger, CollectLedgerClaim, CollectedCapture,
    CollectedItem, GroupMemberRef, PlaceLabelParts, ReceiptItem,
};
use kinshoko_core::error_projection::Failure;
use kinshoko_core::library::{FolderNode, SaveDestination};
use kinshoko_core::reference_groups::RelinkReport;
use tauri::AppHandle;

use super::{groups, history_changed, lock, pins, state};
use crate::blocking;
use crate::command_error::CommandError;
use crate::library;

/// 进程内最近几次收藏的事实，供同一 `requestId` 的重试；交出前都按当前安全视角投影。
static LEDGER: LazyLock<CollectLedger> = LazyLock::new(CollectLedger::default);

/// 成批收藏截图。`destination` 缺省为直存；`requestId` 是这次用户动作的标识。
#[tauri::command]
pub(super) async fn collect_captures(
    app: AppHandle,
    ids: Vec<String>,
    destination: Option<SaveDestination>,
    request_id: String,
) -> Result<CaptureCollectReceipt, CommandError> {
    blocking::command(move || {
        let facts = collect(&app, ids, destination, &request_id)?;
        Ok(receipt(&app, &facts))
    })
    .await
}

/// 旧入口：收藏一张截图到画师选定的位置（截图历史的“收藏到…”、钉图菜单转来的请求）。
#[tauri::command]
pub(super) async fn collect_capture(
    app: AppHandle,
    id: String,
    destination: SaveDestination,
) -> Result<CollectedCapture, CommandError> {
    blocking::command(move || {
        let request = uuid::Uuid::new_v4().simple().to_string();
        let facts = collect(&app, vec![id.clone()], Some(destination), &request)?;
        if let Some((_, reference)) = facts.collected().into_iter().find(|(c, _)| *c == id) {
            return Ok(reference);
        }
        Err(match facts.first_failure() {
            Some(failure) => CommandError::new(failure.kind.clone(), failure.to_string()),
            None => kinshoko_core::desktop::HistoryError::NotAccepted.into(),
        })
    })
    .await
}

type Collected = Vec<(String, CollectedCapture, String)>;

/// 按此刻的安全视角把事实投影成回执：首次与重试都走这里。整份回执在同一个安全模式代次里读出，
/// 中途切过安全模式就整份重读；资料库此刻打不开时一律给受保护的摘要。
fn receipt(app: &AppHandle, facts: &CollectFacts) -> CaptureCollectReceipt {
    library::under_one_generation(app, &facts.destination.library_id, |library| {
        facts.receipt(|collected| {
            let library = library?;
            (library.info().id == collected.library_id)
                .then(|| library.image(&collected.image_id).ok())
                .flatten()
                .map(|detail| detail.folders)
        })
    })
}

fn collect(
    app: &AppHandle,
    ids: Vec<String>,
    explicit: Option<SaveDestination>,
    request_id: &str,
) -> Result<CollectFacts, CommandError> {
    let run = match LEDGER.claim(request_id, (ids.clone(), explicit.clone()))? {
        CollectLedgerClaim::Done(facts) => return Ok(*facts),
        CollectLedgerClaim::Run(run) => run,
    };
    let fixed = library::fixed_capture_destination(app, explicit.as_ref())?;
    let (library, destination) = (fixed.library, fixed.destination);
    let (batch, early) = lock(&state(app).history).prepare_collect_batch(&ids);
    let order = batch.order().to_vec();
    let imported = batch.import(&library, &destination, request_id)?;
    let (mut items, history_failure) = lock(&state(app).history).finish_collect_batch(imported);
    items.extend(early);
    items.sort_by_key(|item| order.iter().position(|id| id == item.capture_id()));

    let mut warnings = Vec::new();
    let collected: Collected = items
        .iter()
        .filter_map(|item| match item {
            CollectedItem::Collected {
                capture_id,
                collected,
                placement_id,
                ..
            } => Some((capture_id.clone(), collected.clone(), placement_id.clone())),
            _ => None,
        })
        .collect();
    let mut settled = history_failure.is_none();
    if let Some(failure) = history_failure {
        crate::run_log::warn("截图已收进图库，但截图历史没记下", &failure);
        warnings.push(Failure::project(failure));
    }
    if !collected.is_empty() {
        if let Err(error) = library::publish_collected(app, &library) {
            crate::run_log::warn("截图已收进图库，但标签定义没发布", &error);
            warnings.push(warning(error));
            settled = false;
        }
        history_changed(app);
    }
    let members = relink(app, &library, &collected, &mut warnings);

    let receipt_items = items
        .into_iter()
        .map(|item| {
            let ready = match &item {
                CollectedItem::Collected {
                    capture_id,
                    placement_id,
                    ..
                } => {
                    settled
                        && members.get(capture_id).is_some_and(|members| {
                            settle(&library, placement_id, members, &mut warnings)
                        })
                }
                _ => false,
            };
            ReceiptItem { item, ready }
        })
        .collect();
    let place = place_label(&library, &destination);
    let mut facts = CollectFacts::new(
        request_id.to_owned(),
        destination.clone(),
        place,
        receipt_items,
    );
    if fixed.basis == CaptureDestinationBasis::Explicit && !collected.is_empty() {
        match library::remember_capture_destination(app, &destination) {
            Ok(memory) => facts.memory = Some(memory),
            Err(error) => {
                crate::run_log::warn("截图已收藏，但没记住这次的位置", &error);
                warnings.push(warning(error));
            }
        }
    }
    facts.warnings = warnings;
    run.finish(&facts);
    Ok(facts)
}

/// 每张收藏成功的截图改连了哪些参考组成员；改连没全部完成的不在表里。一次桌面锁、一次通知。
fn relink(
    app: &AppHandle,
    library: &kinshoko_core::Library,
    collected: &Collected,
    warnings: &mut Vec<Failure>,
) -> std::collections::HashMap<String, Vec<GroupMemberRef>> {
    let mut members = std::collections::HashMap::new();
    if collected.is_empty() {
        return members;
    }
    let results = super::desk_commands::with_desk(app, |desk, history| {
        Ok(collected
            .iter()
            .map(|(capture, reference, placement)| {
                (
                    capture.clone(),
                    desk.collected_with_placement(
                        history,
                        capture,
                        reference,
                        Some(library.placement_relinks(placement)),
                    ),
                )
            })
            .collect::<Vec<_>>())
    });
    let results = match results {
        Ok(results) => results,
        Err(error) => {
            crate::run_log::warn("桌面上的参考组未改连到收藏的参考图", &error);
            warnings.push(warning(error));
            return members;
        }
    };
    let mut converted = Vec::new();
    for (capture, result) in results {
        match result {
            Ok(done) => {
                converted.extend(done.converted.into_iter().map(|pin| pin.id));
                if let Some(relinked) = relinked_members(done.report, warnings) {
                    members.insert(capture, relinked);
                }
            }
            Err(error) => {
                crate::run_log::warn("参考组未改连到收藏的参考图", &error);
                warnings.push(Failure::project(error));
            }
        }
    }
    pins::converted_to_references(app, &converted);
    groups::changed(app);
    members
}

fn relinked_members(
    report: RelinkReport,
    warnings: &mut Vec<Failure>,
) -> Option<Vec<GroupMemberRef>> {
    let complete = report.complete();
    if let Some(error) = report.unlink_error {
        crate::run_log::warn("参考组已改连，但截图历史没去掉关联", &error);
        warnings.push(error);
    }
    for error in report.placement_errors {
        crate::run_log::warn("参考组已改连，但放置记录没记下成员", &error);
        warnings.push(error);
    }
    for failed in report.failed {
        crate::run_log::warn(
            "参考组成员未改连到收藏的参考图",
            format!(
                "参考组 {} 成员 {}：{}",
                failed.member.group_id, failed.member.member_id, failed.reason
            ),
        );
        warnings.push(Failure::project(failed.reason));
    }
    complete.then_some(report.relinked)
}

fn warning(error: CommandError) -> Failure {
    Failure::new(error.kind().clone(), error.to_string())
}

/// 后续都完成了：在图库里登记这项放置连带改连的成员。登记失败时这项不给换位置的凭据。
fn settle(
    library: &kinshoko_core::Library,
    placement: &str,
    members: &[GroupMemberRef],
    warnings: &mut Vec<Failure>,
) -> bool {
    let json = serde_json::to_string(members).unwrap_or_else(|_| "[]".into());
    match library.settle_collect_placement(placement, &json) {
        Ok(()) => {
            super::move_commands::issue(placement, &library.info().id);
            true
        }
        Err(error) => {
            crate::run_log::warn("截图已收藏，但没登记好可以换位置", &error);
            warnings.push(Failure::project(error));
            false
        }
    }
}

/// 回执写出的位置：取自这次提交时的目标。
fn place_label(library: &kinshoko_core::Library, destination: &SaveDestination) -> PlaceLabelParts {
    let folders = match &destination.folder_id {
        None => Vec::new(),
        Some(folder) => library
            .sidebar()
            .ok()
            .and_then(|sidebar| folder_path(&sidebar.folders, folder))
            .unwrap_or_default(),
    };
    PlaceLabelParts {
        library: library.info().name.clone(),
        folders,
    }
}

fn folder_path(nodes: &[FolderNode], id: &str) -> Option<Vec<String>> {
    nodes.iter().find_map(|node| {
        if node.id == id {
            return Some(vec![node.name.clone()]);
        }
        folder_path(&node.children, id).map(|mut rest| {
            rest.insert(0, node.name.clone());
            rest
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use kinshoko_core::desktop::HistoryError;

    #[test]
    fn history_unlink_failure_withholds_placement_and_reaches_receipt_warnings() {
        let failure = Failure::project(HistoryError::Io(std::io::Error::other(
            "index write failed",
        )));
        let report = RelinkReport {
            relinked: vec![GroupMemberRef {
                group_id: "g".into(),
                member_id: "m".into(),
            }],
            unlink_error: Some(failure.clone()),
            ..Default::default()
        };
        let mut warnings = Vec::new();
        assert!(relinked_members(report, &mut warnings).is_none());
        assert_eq!(warnings, [failure]);
    }
}
