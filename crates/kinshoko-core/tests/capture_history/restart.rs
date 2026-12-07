//! 重启两阶段：强退后兑现已持久化的删除；钉图恢复之前不丢条目、不清理文件；
//! 索引丢失、读不懂或版本不认识时保留已有截图。

use kinshoko_core::desktop::{CaptureHistory, HISTORY_LIMIT};

use super::shot;

fn ids(history: &CaptureHistory) -> Vec<String> {
    history.entries().into_iter().map(|e| e.id).collect()
}

#[test]
fn a_deletion_still_undoable_at_a_crash_is_carried_out_on_the_next_start() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let keep = history.add(&shot(4, 4, 1, None)).unwrap();
    let a = history.add(&shot(4, 4, 2, None)).unwrap();
    let file = history.file(&a.id).unwrap();
    let token = history
        .delete_captures(std::slice::from_ref(&a.id))
        .unwrap()
        .token
        .unwrap();
    drop(history); // 强退：凭据只在进程里。

    let mut reopened = CaptureHistory::open(dir.path()).unwrap();

    assert_eq!(ids(&reopened), vec![keep.id]);
    assert!(!file.exists());
    assert!(reopened.undo_delete(&token).is_err(), "凭据不跨进程");
}

#[test]
fn a_deleted_capture_still_pinned_on_the_desk_survives_restart_until_its_pin_closes() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    history.pin(&a.id);
    history.delete(&a.id).unwrap();
    let file = history.file(&a.id).unwrap();
    drop(history);

    let mut restarting = CaptureHistory::open_restoring(dir.path()).unwrap();
    // 钉图恢复之前新截了图、关了别的钉图：都不能提前回收还没恢复的 A。
    let other = restarting.add(&shot(4, 4, 2, None)).unwrap();
    restarting.pin(&other.id);
    restarting.unpin(&other.id);
    assert!(file.exists());
    restarting.pin(&a.id); // 桌面恢复了钉着 A 的钉图。
    restarting.finish_restore().unwrap();

    assert!(file.exists(), "仍钉着");
    assert!(
        restarting.entries().iter().all(|e| e.id != a.id),
        "仍不列出"
    );
    restarting.unpin(&a.id);
    assert!(!file.exists());
}

#[test]
fn without_its_pin_a_deleted_capture_is_reclaimed_once_restore_finishes() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let a = history.add(&shot(4, 4, 1, None)).unwrap();
    history.pin(&a.id);
    history.delete(&a.id).unwrap();
    let file = history.file(&a.id).unwrap();
    drop(history);

    let mut restarting = CaptureHistory::open_restoring(dir.path()).unwrap();
    assert!(file.exists());
    assert!(restarting.finish_restore().unwrap(), "裁剪后列表有变化");
    assert!(!restarting.finish_restore().unwrap(), "只做一次");

    assert!(!file.exists());
    assert!(restarting.file(&a.id).is_none());
}

#[test]
fn an_old_pinned_capture_is_ranked_only_after_pins_are_restored() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    let old = history.add(&shot(4, 4, 99, None)).unwrap();
    history.pin(&old.id);
    for i in 0..HISTORY_LIMIT as u8 {
        history.add(&shot(4, 4, i, None)).unwrap();
    }
    drop(history);
    let file = dir.path().join(format!("{}.png", old.id));

    let mut restarting = CaptureHistory::open_restoring(dir.path()).unwrap();
    restarting.add(&shot(4, 4, 200, None)).unwrap();
    assert!(file.exists(), "恢复前不按排名丢弃");
    restarting.pin(&old.id);
    restarting.finish_restore().unwrap();

    assert_eq!(restarting.entries().len(), HISTORY_LIMIT + 1);
    assert!(file.exists());
}

fn png_count(dir: &std::path::Path) -> usize {
    std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .filter(|f| f.file_name().to_string_lossy().ends_with(".png"))
        .count()
}

/// 已有截图的目录，索引换成 `index`（`None` 时删掉）。返回目录与原有的截图文件数。
fn history_with_index(index: Option<&[u8]>) -> (tempfile::TempDir, usize) {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    for i in 0..3 {
        history.add(&shot(4, 4, i, None)).unwrap();
    }
    drop(history);
    let path = dir.path().join("history.json");
    match index {
        Some(bytes) => std::fs::write(&path, bytes).unwrap(),
        None => std::fs::remove_file(&path).unwrap(),
    }
    (dir, 3)
}

#[test]
fn captures_without_a_trusted_index_are_kept_across_later_normal_starts() {
    for index in [
        None,
        Some(b"{ not json".as_slice()),
        Some(br#"{"formatVersion": 2, "entries": []}"#.as_slice()),
        Some(b"{}".as_slice()),
    ] {
        let (dir, files) = history_with_index(index);

        let mut history = CaptureHistory::open(dir.path()).unwrap();
        assert!(history.entries().is_empty(), "从空历史开始");
        assert_eq!(
            png_count(dir.path()),
            files,
            "{index:?}: 不清理不知主人的截图"
        );
        // 写下新的索引后再正常启动一次：仍不能把它们当孤儿。
        history.add(&shot(4, 4, 9, None)).unwrap();
        drop(history);
        let reopened = CaptureHistory::open(dir.path()).unwrap();
        assert_eq!(reopened.entries().len(), 1);
        assert_eq!(png_count(dir.path()), files + 1, "{index:?}");
        if let Some(bytes) = index {
            assert_eq!(
                std::fs::read(dir.path().join("history.unreadable.json")).unwrap(),
                bytes,
                "读不懂的索引留作证据"
            );
        }
    }
}

#[test]
fn stray_cleanup_stays_in_the_captures_folder_root() {
    let dir = tempfile::tempdir().unwrap();
    let mut history = CaptureHistory::open(dir.path()).unwrap();
    history.add(&shot(4, 4, 1, None)).unwrap();
    drop(history);
    let nested = dir
        .path()
        .join("nested")
        .join("0123456789abcdef0123456789abcdef");
    std::fs::create_dir_all(&nested).unwrap();
    let derived = nested.join("0123456789abcdef0123456789abcdef.png");
    std::fs::write(&derived, b"x").unwrap();
    let orphan_thumbs = dir
        .path()
        .join("thumbs")
        .join("0123456789abcdef0123456789abcdef");
    std::fs::create_dir_all(&orphan_thumbs).unwrap();
    let moving = dir.path().join("0123456789abcdef0123456789abcdee.png");
    std::fs::create_dir(&moving).unwrap();

    CaptureHistory::open(dir.path()).unwrap();

    assert!(derived.exists(), "普通 stray 清理不进其他子目录");
    assert!(
        !orphan_thumbs.exists(),
        "截图缩略图由专门的 thumbs 清扫按可信索引回收"
    );
    assert!(moving.exists(), "只清理文件");
}
