//! 参考组改成桌面（#588、#591）的命令，与 `kinshoko_core::reference_groups::Desk` 的操作一一对应：
//! 侧栏三段（收藏、最近、更早）、切换、清空桌面（“新建”）、全部钉上、点成员钉出、移出已关闭、收藏、
//! 加进上一组、移到新参考组，以及后三者的撤销。删除与撤销沿用 [`super::group_trash`] 的命令，
//! 改名沿用 [`super::groups`] 的，开关打开时那边改走桌面上的参考组。规则都在 core，这里只接窗口。
//!
//! 桌面可以空着（没有参考组）：钉下的第一张开一个新参考组，推送 `desk-group-started`。
//!
//! 换一桌钉图（[`apply`]）：先在锁里让桌面模块换好，放开锁后再动窗口——关掉菜单，旧钉图一起关掉，
//! 新钉图一起打开，不加转场；之前是收起的（F4），新钉图也直接收起。窗口按桌面模块此刻的钉图对齐，
//! 所以连按几次切换时，最后留在桌面上的只有最后那一次的钉图。

use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use kinshoko_core::reference_groups::{Desk, DeskLists, GroupError, Pruned, Split, Switched};
use tauri::AppHandle;

use crate::blocking;
use crate::command_error::CommandError;

use super::groups::changed;
use super::{AppNotice, history_changed, lock, menu, pins, publish, state};

/// 最近一次“移出已关闭”或移出一个成员，撤销用（[`undo_prune_unpinned`]），带着交给界面的凭据。
/// 里面有自带截图的字节，不发给界面；撤销提示关掉时由 [`forget_prune_undo`] 放掉。
static LAST_PRUNED: Mutex<Option<(String, Pruned)>> = Mutex::new(None);

/// 撤销凭据的序号：每次移出一个新的，旧提示上的凭据对不上最近这次，撤销与放掉都不动它。
static PRUNE_SERIAL: AtomicU64 = AtomicU64::new(0);

/// 记下最近这次移出，返回交给界面的撤销凭据。
fn remember_pruned(pruned: Pruned) -> String {
    let token = (PRUNE_SERIAL.fetch_add(1, Ordering::Relaxed) + 1).to_string();
    *LAST_PRUNED.lock().unwrap_or_else(|e| e.into_inner()) = Some((token.clone(), pruned));
    token
}

/// 取出凭据为 `token` 的那次移出；不是最近这次时什么都不取。
fn take_pruned(token: &str) -> Option<Pruned> {
    let mut last = LAST_PRUNED.lock().unwrap_or_else(|e| e.into_inner());
    if last.as_ref().is_some_and(|(t, _)| t == token) {
        last.take().map(|(_, pruned)| pruned)
    } else {
        None
    }
}

/// 最近一次“移到新参考组”，撤销用（[`undo_split_off`]）。
static LAST_SPLIT: Mutex<Option<Split>> = Mutex::new(None);

/// 等撤销的移出与拆分还留着这张参考图（截图收藏换位置时，#149）：撤销会把它放回参考组。
pub(super) fn undo_references(reference: &kinshoko_core::desktop::CollectedCapture) -> bool {
    LAST_PRUNED
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|(_, pruned)| pruned.references(reference))
        || LAST_SPLIT
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|split| split.references(reference))
}

/// 换位置的参与者（#149）：桌面模块按 [`with_desk`] 的顺序取参考组与钉图状态的锁，不取截图历史。
pub(super) fn with_desk_only<T>(app: &AppHandle, f: impl FnOnce(&mut Desk) -> T) -> T {
    let _groups = lock(&state(app).groups);
    let mut store = lock(&state(app).store);
    let desk = store.desk();
    let result = f(desk);
    if desk.is_dirty() {
        mark_dirty(app);
    }
    result
}

/// 在桌面模块上做一件事：先参考组、后钉图状态、再截图历史。
pub(super) fn with_desk<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut Desk, &mut kinshoko_core::desktop::CaptureHistory) -> Result<T, GroupError>,
) -> Result<T, CommandError> {
    let _groups = lock(&state(app).groups);
    let mut store = lock(&state(app).store);
    let desk = store.desk();
    let mut history = lock(&state(app).history);
    let result = f(desk, &mut history);
    // 失败回滚后可能留着要重写的（例如并入时删掉的那组放回了内存）：交给后台线程与退出前的落盘。
    if desk.is_dirty() {
        mark_dirty(app);
    }
    result.map_err(CommandError::from)
}

/// 空桌上开了新参考组（[`super::pins::add`] 调用，不持有锁）：列表变了；有上一组时提示界面可并入。
pub(in crate::desktop) fn started(
    app: &AppHandle,
    group_id: Option<&str>,
    fold_into: Option<String>,
) {
    if let (Some(group_id), Some(previous_id)) = (group_id, fold_into) {
        publish(
            app,
            AppNotice::DeskGroupStarted {
                group_id: group_id.to_owned(),
                previous_id,
            },
        );
    }
    changed(app);
}

/// 换了一桌：动窗口，再通知各窗口截图历史与参考组变了。成员钉不出来时只写运行日志，
/// 其余成员照常摆出。不持有任何 `DesktopState` 的锁调用。
pub(super) fn apply(app: &AppHandle, switched: Option<Switched>) {
    apply_reopened(app, switched, false);
}

/// 同 [`apply`]；`reopened` 为真时这次没换桌也钉出了成员（钉回、全部钉上、点成员钉出）。
fn apply_reopened(app: &AppHandle, switched: Option<Switched>, reopened: bool) {
    let mut opened = reopened;
    if let Some(switched) = &switched {
        for problem in &switched.opened.problems {
            crate::run_log::warn("桌面上的参考组有成员钉不出来", problem);
        }
        opened |= !switched.opened.pins.is_empty();
    }
    // 钉出的成员存在拔掉的显示器上（或从别的布局导入）时先拉回屏幕，否则窗口出不来、也拖不回来。
    if opened {
        let monitors = pins::monitors();
        let pulled = lock(&state(app).store).desk().pull_onto_screen(&monitors);
        if pulled {
            mark_dirty(app);
        }
    }
    align(app);
    history_changed(app);
    changed(app);
}

/// 让钉图窗口与桌面上的参考组一致：窗口动作交给对齐模块；这里只保留换桌时的菜单与贴边行为。
fn align(app: &AppHandle) {
    menu::close_open(app);
    // 对齐会收掉旧钉图的运行记录；有没有收起要在收掉之前看。
    let hidden = lock(&state(app).edge).any_hidden();
    pins::alignment::submit(app, pins::alignment::AlignIntent::Desk);
    if hidden {
        super::edge::tuck_all(app);
    }
}

/// 侧栏的三段：常用（按画师设的先后）、最近（新建的在前）、更早（没设常用又一个月没用过的）。
#[tauri::command]
pub async fn desk_reference_groups(app: AppHandle) -> Result<DeskLists, CommandError> {
    blocking::command(move || with_desk(&app, |desk, _| desk.lists())).await
}

/// 整桌换成参考组 `group_id`，原来那一桌原样留着。
#[tauri::command]
pub async fn switch_reference_group(app: AppHandle, group_id: String) -> Result<(), CommandError> {
    blocking::command(move || {
        let switched = with_desk(&app, |desk, history| desk.switch_to(&group_id, history))?;
        apply(&app, Some(switched));
        Ok(())
    })
    .await
}

/// 清空桌面（“新建”）：原来那一组原样留着，之后钉下的第一张开一个新参考组。
#[tauri::command]
pub async fn new_reference_desk(app: AppHandle) -> Result<(), CommandError> {
    blocking::command(move || {
        let switched = with_desk(&app, |desk, history| desk.new_desk(history))?;
        apply(&app, Some(switched));
        Ok(())
    })
    .await
}

/// [`repin_all_group_members`] 的结果：钉出了几张，几张钉不出来（原因进运行日志）。
#[derive(Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepinAll {
    opened: usize,
    failed: usize,
}

/// 全部钉上：桌面上参考组 `group_id` 里已关闭的成员都在原位置钉出，钉着的不动（#588 11-19 晚）。
/// 钉图收起着时先全部显示，钉出的成员在拔掉的显示器上时拉回屏幕。`group_id` 已不在桌面上（界面还没跟上
/// 换桌）时什么都不做，两个数都是 0。
#[tauri::command]
pub async fn repin_all_group_members(
    app: AppHandle,
    group_id: String,
) -> Result<RepinAll, CommandError> {
    blocking::command(move || {
        let opened = with_desk(&app, |desk, history| desk.repin_all(&group_id, history))?;
        for problem in &opened.problems {
            crate::run_log::warn("桌面上的参考组有成员钉不出来", problem);
        }
        if !opened.pins.is_empty() {
            mark_dirty(&app);
            apply_reopened(&app, None, true);
            super::edge::reveal(&app);
        }
        Ok(RepinAll {
            opened: opened.pins.len(),
            failed: opened.problems.len(),
        })
    })
    .await
}

/// 侧栏里点了参考组 `group_id` 的成员 `member_id`（#588 11-19 晚）：不在桌面上的组先整桌换过去，
/// 已关闭的在原位置钉回；钉图收起着时先全部显示，再把这一张提到最前（不抢绘画软件的键盘焦点）。
#[tauri::command]
pub async fn show_group_member(
    app: AppHandle,
    group_id: String,
    member_id: String,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let shown = with_desk(&app, |desk, history| {
            desk.show_member(&group_id, &member_id, history)
        })?;
        if shown.opened.is_some() {
            mark_dirty(&app);
        }
        if shown.switched.is_some() || shown.opened.is_some() {
            apply_reopened(&app, shown.switched, shown.opened.is_some());
        }
        if let Some(pin) = shown.pin_id {
            super::edge::reveal(&app);
            pins::raise(&app, &pin);
        }
        Ok(())
    })
    .await
}

/// [`prune_unpinned_members`] 的结果：移出了几张，以及撤销凭据（什么都没做时为 `null`）。
#[derive(Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PruneReceipt {
    count: usize,
    token: Option<String>,
}

/// 移出已关闭：桌面上参考组 `group_id` 里没钉着的成员全部移出。`group_id` 已不在桌面上（界面还没跟上换桌）
/// 或没有没钉着的成员时什么都不做，`count` 为 0，不动上一次的撤销记录。撤销用 [`undo_prune_unpinned`]
/// 带上凭据，只撤销最近一次；提示关掉时用 [`forget_prune_undo`] 放掉撤销记录。
#[tauri::command]
pub async fn prune_unpinned_members(
    app: AppHandle,
    group_id: String,
) -> Result<PruneReceipt, CommandError> {
    blocking::command(move || {
        let Some(pruned) = with_desk(&app, |desk, _| desk.prune_unpinned(&group_id))? else {
            return Ok(PruneReceipt {
                count: 0,
                token: None,
            });
        };
        let count = pruned.count();
        let left_desk = pruned.left_desk();
        let token = remember_pruned(pruned);
        if left_desk {
            // 空的无名组随之消失、桌面空了：钉图窗口与侧栏跟上。
            apply(&app, None);
        } else {
            changed(&app);
        }
        Ok(PruneReceipt {
            count,
            token: Some(token),
        })
    })
    .await
}

/// 从桌面上的参考组移出成员 `member_id`，钉着它的钉图一起关掉。撤销与“移出已关闭”共用
/// [`undo_prune_unpinned`]，返回撤销凭据。成员不在桌面上的参考组里时返回 `None`，什么都不做。
pub(super) fn remove_desk_member(
    app: &AppHandle,
    group_id: &str,
    member_id: &str,
) -> Result<Option<String>, CommandError> {
    let removed = with_desk(app, |desk, history| {
        desk.remove_member(group_id, member_id, history)
    })?;
    let Some(removed) = removed else {
        return Ok(None);
    };
    let token = remember_pruned(removed);
    apply(app, None);
    Ok(Some(token))
}

/// 参考组面板移出一个成员。是桌面上那组的成员时钉着它的钉图一起关掉，返回撤销凭据，能用
/// [`undo_prune_unpinned`] 撤销；那组已经不在桌面上（面板还没跟上换桌）时从它的文件里移出，返回
/// `null`，没有撤销记录，面板不给“撤销”。
#[tauri::command]
pub async fn remove_desk_group_member(
    app: AppHandle,
    group_id: String,
    member_id: String,
) -> Result<Option<String>, CommandError> {
    blocking::command(move || {
        if let Some(token) = remove_desk_member(&app, &group_id, &member_id)? {
            return Ok(Some(token));
        }
        super::groups::remove_stored_member(&lock(&state(&app).groups), &group_id, &member_id)?;
        changed(&app);
        Ok(None)
    })
    .await
}

/// 撤销凭据为 `token` 的那次“移出已关闭”或移出一个成员：只有它还是最近一次时才撤销，否则什么都不做
/// （旧提示上的“撤销”不会撤到新的那次上）。移出让无名组离开了桌面、桌面此刻还空着时，把它摆回桌面。
#[tauri::command]
pub async fn undo_prune_unpinned(app: AppHandle, token: String) -> Result<(), CommandError> {
    blocking::command(move || {
        let Some(pruned) = take_pruned(&token) else {
            return Ok(());
        };
        let switched = match with_desk(&app, |desk, history| desk.undo_prune(&pruned, history)) {
            Ok(switched) => switched,
            Err(e) => {
                // 写不进时留着记录（里面可能有移出的截图仅剩的字节），可以再撤销一次；
                // 这期间又移出了别的，就让给新的那次。
                LAST_PRUNED
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get_or_insert((token, pruned));
                return Err(e);
            }
        };
        match switched {
            Some(switched) => apply(&app, Some(switched)),
            None => changed(&app),
        }
        Ok(())
    })
    .await
}

/// 撤销提示关掉了（没有撤销）：放掉凭据为 `token` 的撤销记录和里面截图的字节。不是最近一次时什么都不做。
#[tauri::command]
pub fn forget_prune_undo(token: String) {
    drop(take_pruned(&token));
}

/// 复制参考组 `group_id`，新参考组叫 `name`（界面给出“某某 副本”），不摆上桌面。返回新参考组的 id。
#[tauri::command]
pub async fn duplicate_reference_group(
    app: AppHandle,
    group_id: String,
    name: String,
) -> Result<String, CommandError> {
    blocking::command(move || {
        let copy = with_desk(&app, |desk, history| {
            desk.duplicate(&group_id, &name, history)
        })?;
        changed(&app);
        Ok(copy.id)
    })
    .await
}

/// 设为常用（排在常用的最后）或取消常用。
#[tauri::command]
pub async fn set_reference_group_favorite(
    app: AppHandle,
    group_id: String,
    favorite: bool,
) -> Result<(), CommandError> {
    blocking::command(move || {
        with_desk(&app, |desk, _| desk.set_favorite(&group_id, favorite))?;
        changed(&app);
        Ok(())
    })
    .await
}

/// 加进上一组：桌面上参考组的成员连同自带截图移进 `target_id`，删掉桌面上那个，把 `target_id`
/// 摆上桌面。
#[tauri::command]
pub async fn fold_into_previous(
    app: AppHandle,
    source_id: String,
    target_id: String,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let switched = with_desk(&app, |desk, history| {
            desk.fold_into_previous(&source_id, &target_id, history)
        })?;
        apply(&app, Some(switched));
        Ok(())
    })
    .await
}

/// [`split_off_reference_group`] 的结果：成员已经移到 `to`。`switch_error` 是新参考组没能摆上桌面时的错误，
/// 这时成员照样移过去了，能撤销。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitOff {
    to: String,
    switch_error: Option<CommandError>,
}

/// 移到新参考组：桌面上参考组里在本地日期 `day`（`YYYY-MM-DD`）添加的成员移到一个新参考组，
/// 新参考组摆上桌面，原来那组原样留着（#595）。返回新参考组；这一段为空或就是全部成员时为
/// `None`。撤销用 [`undo_split_off`]，只撤销最近一次。
#[tauri::command]
pub async fn split_off_reference_group(
    app: AppHandle,
    day: String,
) -> Result<Option<SplitOff>, CommandError> {
    blocking::command(move || {
        let added = local_day(&day)?;
        let moved = with_desk(&app, |desk, history| {
            let Some(split) = desk.split_off(added, history)? else {
                return Ok(None);
            };
            let switched = desk.switch_to(&split.to, history);
            Ok(Some((split, switched)))
        })?;
        let Some((split, switched)) = moved else {
            return Ok(None);
        };
        let to = split.to.clone();
        // 拆分已经落盘：换桌失败时也留着撤销记录，让钉图窗口跟上桌面，把错误和拆分一起交回去，
        // 前端照样给“撤销”。
        *LAST_SPLIT.lock().unwrap_or_else(|e| e.into_inner()) = Some(split);
        let switch_error = match switched {
            Ok(switched) => {
                apply(&app, Some(switched));
                None
            }
            Err(e) => {
                apply(&app, None);
                Some(e.into())
            }
        };
        Ok(Some(SplitOff { to, switch_error }))
    })
    .await
}

/// 撤销最近一次“移到新参考组”。没有可撤销的时什么都不做。
#[tauri::command]
pub async fn undo_split_off(app: AppHandle) -> Result<(), CommandError> {
    blocking::command(move || {
        let Some(split) = LAST_SPLIT.lock().unwrap_or_else(|e| e.into_inner()).take() else {
            return Ok(());
        };
        // 并回失败时目标写回原样、什么都没移：留着记录可以再撤销一次。
        let switched = match with_desk(&app, |desk, history| desk.undo_split(&split, history)) {
            Ok(switched) => switched,
            Err(e) => {
                LAST_SPLIT
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get_or_insert(split);
                return Err(e);
            }
        };
        apply(&app, Some(switched));
        Ok(())
    })
    .await
}

/// 有改动要落盘（[`super::edge`] 的后台线程写回）。
fn mark_dirty(app: &AppHandle) {
    state(app)
        .dirty
        .store(true, std::sync::atomic::Ordering::Relaxed);
}

/// 本地日期 `day`（`YYYY-MM-DD`）这一天的范围（毫秒，左闭右开）。
fn local_day(day: &str) -> Result<std::ops::Range<i64>, CommandError> {
    // 不上界面：界面传来的日期读不懂是程序错误，按系统错误报，界面只显示通用的出错文字。
    let bad = |e: jiff::Error| CommandError::system(format!("日期读不懂：{e}"));
    let date: jiff::civil::Date = day.parse().map_err(bad)?;
    let tz = jiff::tz::TimeZone::system();
    let start = date.to_zoned_datetime(tz.clone()).map_err(bad)?;
    let end = date
        .tomorrow()
        .and_then(|d| d.to_zoned_datetime(tz))
        .map_err(bad)?;
    Ok(start.timestamp().as_millisecond()..end.timestamp().as_millisecond())
}

#[cfg(test)]
mod tests;
