//! 可撤销删除（单槽）：删、关钉、导入租约、到期、顶替与写盘失败的先后顺序。

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use kinshoko_core::Library;
use kinshoko_core::desktop::{
    CaptureHistory, GroupMemberRef, HISTORY_LIMIT, HistoryError, UNDO_WINDOW,
};

use super::shot;

fn ids(history: &CaptureHistory) -> Vec<String> {
    history.entries().into_iter().map(|e| e.id).collect()
}

/// 可以拨动的时钟。
fn clock(history: &mut CaptureHistory) -> Arc<Mutex<Instant>> {
    let now = Arc::new(Mutex::new(Instant::now()));
    let read = now.clone();
    history.set_clock(move || *read.lock().unwrap());
    now
}

fn advance(now: &Mutex<Instant>, by: Duration) {
    *now.lock().unwrap() += by;
}

#[test]
fn undo_brings_a_deleted_capture_back_in_place_with_its_file_and_links() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let older = history.add(&shot(4, 4, 1, None)).unwrap();
    let a = history.add(&shot(7, 5, 2, None)).unwrap();
    let newer = history.add(&shot(4, 4, 3, None)).unwrap();
    let member = GroupMemberRef {
        group_id: "group".into(),
        member_id: "member".into(),
    };
    history.link_member(&a.id, member.clone()).unwrap();
    let file = history.file(&a.id).unwrap();
    let bytes = std::fs::read(&file).unwrap();

    let receipt = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap();

    assert_eq!(receipt.removed_ids, vec![a.id.clone()]);
    assert_eq!(receipt.count, 1);
    assert!(receipt.token.is_some() && receipt.expires_at_ms.is_some());
    assert_eq!(ids(&history), vec![newer.id.clone(), older.id.clone()]);
    assert!(file.exists(), "撤销期间文件保留");

    let undone = history
        .undo_delete(receipt.token.as_deref().unwrap())
        .unwrap();

    assert_eq!(undone.restored_ids, vec![a.id.clone()]);
    assert!(undone.clipped_ids.is_empty());
    assert_eq!(
        ids(&history),
        vec![newer.id, a.id.clone(), older.id],
        "回到原位置"
    );
    assert_eq!(std::fs::read(&file).unwrap(), bytes);
    assert_eq!(history.entry(&a.id).unwrap().width, 7);
    assert_eq!(history.linked_members(&a.id), vec![member]);
}

#[test]
fn a_batch_that_deletes_nothing_keeps_the_previous_batch_undoable() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let first = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap();

    let nothing = history
        .delete_captures(&["nope".into(), a.id.clone(), a.id.clone()])
        .unwrap();

    assert_eq!(nothing.removed_ids, Vec::<String>::new());
    assert_eq!(nothing.count, 0);
    assert_eq!((nothing.token, nothing.expires_at_ms), (None, None));
    history
        .undo_delete(first.token.as_deref().unwrap())
        .unwrap();
    assert_eq!(ids(&history), vec![a.id]);
}

#[test]
fn a_batch_removes_each_listed_capture_once() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let b = history.add(&shot(4, 4, 2, None)).unwrap();
    let keep = history.add(&shot(4, 4, 3, None)).unwrap();

    let receipt = history
        .delete_captures(&[b.id.clone(), a.id.clone(), b.id.clone(), "nope".into()])
        .unwrap();

    assert_eq!(receipt.removed_ids, vec![b.id.clone(), a.id.clone()]);
    assert_eq!(receipt.count, 2);
    assert_eq!(ids(&history), vec![keep.id.clone()]);
    history
        .undo_delete(receipt.token.as_deref().unwrap())
        .unwrap();
    assert_eq!(ids(&history), vec![keep.id, b.id, a.id]);
}

#[test]
fn a_new_batch_finalizes_the_previous_one_and_its_token() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let b = history.add(&shot(4, 4, 2, None)).unwrap();
    let a_file = history.file(&a.id).unwrap();
    let t1 = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    let t2 = history
        .delete_captures(std::slice::from_ref(&b.id))
        .unwrap()
        .token
        .unwrap();

    assert!(!a_file.exists(), "上一批定删，没有钉图时文件回收");
    assert!(matches!(
        history.undo_delete(&t1),
        Err(HistoryError::UndoExpired)
    ));
    assert!(!history.forget_undo(&t1).unwrap(), "旧凭据忘记是空操作");
    history.undo_delete(&t2).unwrap();
    assert_eq!(ids(&history), vec![b.id]);
    assert!(
        matches!(history.undo_delete(&t2), Err(HistoryError::UndoExpired)),
        "凭据只能用一次"
    );
}

#[test]
fn undo_and_delete_again_gives_a_new_token_the_old_one_cannot_touch() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let t1 = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    history.undo_delete(&t1).unwrap();
    let t2 = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    assert_ne!(t1, t2);

    // 旧提示的定时器与关闭回调：都不能动新的一批。
    assert!(!history.forget_undo(&t1).unwrap());
    assert!(matches!(
        history.undo_delete(&t1),
        Err(HistoryError::UndoExpired)
    ));

    history.undo_delete(&t2).unwrap();
    assert_eq!(ids(&history), vec![a.id]);
}

#[test]
fn an_expired_batch_cannot_be_undone_and_is_finalized() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let now = clock(&mut history);
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let file = history.file(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    advance(&now, UNDO_WINDOW - Duration::from_millis(1));
    assert!(!history.expire_undo().unwrap(), "未到期不动");
    assert!(file.exists());
    advance(&now, Duration::from_millis(1));

    assert!(matches!(
        history.undo_delete(&token),
        Err(HistoryError::UndoExpired)
    ));
    assert!(!file.exists(), "到期后按定删处理");
    assert!(history.entry(&a.id).is_none());
    assert!(!history.forget_undo(&token).unwrap(), "过期的忘记是空操作");
}

#[test]
fn an_expired_slot_is_finalized_by_the_next_change() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let now = clock(&mut history);
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let file = history.file(&a.id).unwrap();
    history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap();
    advance(&now, UNDO_WINDOW);

    history.add(&shot(4, 4, 2, None)).unwrap();

    assert!(!file.exists());
}

#[test]
fn forgetting_is_idempotent_and_ends_the_batch() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let file = history.file(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    assert!(history.forget_undo(&token).unwrap());
    assert!(!history.forget_undo(&token).unwrap());
    assert!(!history.forget_undo("never issued").unwrap());

    assert!(!file.exists());
    assert!(matches!(
        history.undo_delete(&token),
        Err(HistoryError::UndoExpired)
    ));
}

#[test]
fn closing_the_last_pin_during_the_undo_window_keeps_the_file_for_undo() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(9, 4, 1, None)).unwrap();
    history.pin(&a.id);
    history.pin(&a.id);
    let file = history.file(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    history.unpin(&a.id);
    history.unpin(&a.id);
    assert!(file.exists(), "槽里的条目不随关钉回收");

    history.undo_delete(&token).unwrap();
    let back = history.entry(&a.id).unwrap();
    assert_eq!((back.width, back.height, back.pinned), (9, 4, false));
    assert!(file.exists());
}

#[test]
fn after_forgetting_a_pinned_capture_its_file_waits_for_every_pin_to_close() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    history.pin(&a.id);
    history.pin(&a.id);
    let file = history.file(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    history.forget_undo(&token).unwrap();
    assert!(file.exists(), "定删后仍有钉图");
    history.unpin(&a.id);
    assert!(file.exists(), "两个钉图要分别关");
    assert!(history.entry(&a.id).is_some());
    history.unpin(&a.id);

    assert!(!file.exists());
    assert!(history.entry(&a.id).is_none());
}

#[test]
fn restoring_an_old_capture_into_a_full_history_clips_it_by_rank() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let added: Vec<_> = (0..HISTORY_LIMIT as u8)
        .map(|i| history.add(&shot(4, 4, i, None)).unwrap())
        .collect();
    let oldest = &added[0];
    let file = history.file(&oldest.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&oldest.id))
        .unwrap()
        .token
        .unwrap();
    let newest = history.add(&shot(4, 4, 99, None)).unwrap();
    assert_eq!(history.entries().len(), HISTORY_LIMIT);

    let undone = history.undo_delete(&token).unwrap();

    assert_eq!(undone.restored_ids, Vec::<String>::new());
    assert_eq!(undone.clipped_ids, vec![oldest.id.clone()]);
    assert!(!file.exists(), "排第 11 的未钉截图裁掉");
    assert_eq!(history.entries().len(), HISTORY_LIMIT);
    assert_eq!(history.entries()[0].id, newest.id);
}

#[test]
fn restoring_the_newest_capture_after_a_new_one_clips_the_old_tenth() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let added: Vec<_> = (0..HISTORY_LIMIT as u8)
        .map(|i| history.add(&shot(4, 4, i, None)).unwrap())
        .collect();
    let first = added.last().unwrap();
    let tenth = &added[0];
    let token = history
        .delete_captures(std::slice::from_ref(&first.id))
        .unwrap()
        .token
        .unwrap();
    let new = history.add(&shot(4, 4, 99, None)).unwrap();

    let undone = history.undo_delete(&token).unwrap();

    assert_eq!(undone.restored_ids, vec![first.id.clone()]);
    assert_eq!(undone.clipped_ids, vec![tenth.id.clone()]);
    let listed = ids(&history);
    assert_eq!(
        &listed[..2],
        &[new.id.clone(), first.id.clone()],
        "恢复的不冒充刚截的图"
    );
    assert_eq!(listed.len(), HISTORY_LIMIT);
    assert!(history.file(&tenth.id).is_none());
}

#[test]
fn a_pinned_capture_pushed_past_the_limit_by_undo_stays_until_unpinned() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let added: Vec<_> = (0..HISTORY_LIMIT as u8)
        .map(|i| history.add(&shot(4, 4, i, None)).unwrap())
        .collect();
    let tenth = &added[0];
    history.pin(&tenth.id);
    let token = history
        .delete_captures(std::slice::from_ref(&added.last().unwrap().id))
        .unwrap()
        .token
        .unwrap();
    history.add(&shot(4, 4, 99, None)).unwrap();

    let undone = history.undo_delete(&token).unwrap();

    assert!(undone.clipped_ids.is_empty());
    assert_eq!(history.entries().len(), HISTORY_LIMIT + 1);
    history.unpin(&tenth.id);
    assert_eq!(history.entries().len(), HISTORY_LIMIT);
    assert!(history.entry(&tenth.id).is_none());
}

/// 让索引写不进去：在临时文件的位置放一个目录。
fn block_index_writes(dir: &std::path::Path) -> std::path::PathBuf {
    let blocker = dir.join("history.json.tmp");
    std::fs::create_dir(&blocker).unwrap();
    blocker
}

#[test]
fn a_failed_second_delete_keeps_the_first_batch_undoable() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let b = history.add(&shot(4, 4, 2, None)).unwrap();
    let a_file = history.file(&a.id).unwrap();
    let t1 = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    let blocker = block_index_writes(dir.path());

    assert!(matches!(
        history.delete_captures(std::slice::from_ref(&b.id)),
        Err(HistoryError::Io(_))
    ));

    assert_eq!(ids(&history), vec![b.id.clone()], "失败的删除不改列表");
    assert!(a_file.exists(), "上一批没有定删");
    std::fs::remove_dir(&blocker).unwrap();
    history.undo_delete(&t1).unwrap();
    assert_eq!(ids(&history), vec![b.id, a.id]);
}

#[test]
fn a_failed_undo_can_be_retried_before_it_expires() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    let blocker = block_index_writes(dir.path());

    assert!(matches!(
        history.undo_delete(&token),
        Err(HistoryError::Io(_))
    ));
    assert!(history.entries().is_empty());

    std::fs::remove_dir(&blocker).unwrap();
    history.undo_delete(&token).unwrap();
    assert_eq!(ids(&history), vec![a.id.clone()]);
    drop(history);
    let reopened = CaptureHistory::open(dir.path()).unwrap();
    assert_eq!(ids(&reopened), vec![a.id], "撤销写进了索引");
}

#[test]
fn a_failed_index_write_while_adding_leaves_the_history_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let blocker = block_index_writes(dir.path());

    assert!(history.add(&shot(4, 4, 2, None)).is_err());

    assert_eq!(ids(&history), vec![a.id.clone()]);
    std::fs::remove_dir(&blocker).unwrap();
    drop(history);
    let reopened = CaptureHistory::open(dir.path()).unwrap();
    assert_eq!(ids(&reopened), vec![a.id]);
    let pngs = std::fs::read_dir(dir.path())
        .unwrap()
        .flatten()
        .filter(|f| f.file_name().to_string_lossy().ends_with(".png"))
        .count();
    assert_eq!(pngs, 1, "没进索引的新文件不留下");
}

#[test]
fn a_collection_finished_during_the_undo_window_survives_the_undo() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "收藏").unwrap();
    let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let a = history.add(&shot(7, 5, 1, None)).unwrap();
    let pending = history.prepare_collect(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();

    let collected = history
        .finish_collect(pending.import(&library).unwrap())
        .unwrap();
    history.undo_delete(&token).unwrap();

    assert_eq!(history.entry(&a.id).unwrap().collected, vec![collected]);
}

#[test]
fn an_import_holding_the_file_outlives_deletion_and_forgetting() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "收藏").unwrap();
    let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let a = history.add(&shot(7, 5, 1, None)).unwrap();
    let file = history.file(&a.id).unwrap();
    let bytes = std::fs::read(&file).unwrap();
    let pending = history.prepare_collect(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    history.forget_undo(&token).unwrap();
    assert!(file.exists(), "导入仍持有租约");

    let collected = history
        .finish_collect(pending.import(&library).unwrap())
        .unwrap();

    assert!(!file.exists(), "最后一个租约放下时回收");
    assert!(history.entry(&a.id).is_none(), "收藏完成不复活已定删的条目");
    assert_eq!(
        std::fs::read(library.original_path(&collected.image_id).unwrap()).unwrap(),
        bytes
    );
}

#[test]
fn a_read_lease_keeps_the_file_while_the_entry_is_evicted() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    let lease = history.lease(&a.id).unwrap();
    let again = history.lease(&a.id).unwrap();
    for i in 0..HISTORY_LIMIT as u8 {
        history.add(&shot(4, 4, i + 10, None)).unwrap();
    }
    assert!(history.lease(&a.id).is_none(), "已淘汰的条目不能再取租约");
    assert!(lease.path().exists());
    drop(lease);
    assert!(again.path().exists(), "同一 id 共用一个租约");
    let path = again.path().to_path_buf();
    drop(again);
    assert!(!path.exists());
}

#[test]
fn clearing_checked_captures_skips_changed_and_collecting_ones() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let plain = history.add(&shot(4, 4, 1, None)).unwrap();
    let linked = history.add(&shot(4, 4, 2, None)).unwrap();
    let collecting = history.add(&shot(4, 4, 3, None)).unwrap();
    let checked = history.snapshot();
    let versions: Vec<(String, u64)> = checked
        .entries()
        .iter()
        .map(|(entry, version)| (entry.id.clone(), *version))
        .collect();
    // 核对之后：一条改了，一条开始收藏，又新截了一张。
    history
        .link_member(
            &linked.id,
            GroupMemberRef {
                group_id: "g".into(),
                member_id: "m".into(),
            },
        )
        .unwrap();
    let _pending = history.prepare_collect(&collecting.id).unwrap();
    let fresh = history.add(&shot(4, 4, 4, None)).unwrap();

    let receipt = history.delete_checked(&versions).unwrap();

    assert_eq!(receipt.removed_ids, vec![plain.id.clone()]);
    assert_eq!(ids(&history), vec![fresh.id, collecting.id, linked.id]);
    history
        .undo_delete(receipt.token.as_deref().unwrap())
        .unwrap();
    assert!(ids(&history).contains(&plain.id));
}
