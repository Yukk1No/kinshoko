//! 崩溃恢复：子进程在每个注入点退出（不跑析构），父进程重开同一个数据根恢复。
//! 决定之前停下的撤回（A 原样、B 零写入）；决定之后停下的向前做完。

use std::path::{Path, PathBuf};
use std::process::Command;

use super::cross::{assert_moved, collected_in_two_groups};
use super::support::*;
use kinshoko_core::capture_move::{MoveOutcome, Recovered, faults};
use kinshoko_core::desktop::{CollectedCapture, GroupMemberRef};
use kinshoko_core::library::{ImageEdit, ImportSource, TagEdit, TagNamespace, TagRef};

const CHILD: &str = "crash::child_moves_until_the_fault_point";
const ROOT: &str = "KINSHOKO_TEST_MOVE_ROOT";
const PLACEMENT: &str = "KINSHOKO_TEST_MOVE_PLACEMENT";

/// 子进程：重开数据根，像应用那样发凭据，把放置移到 B 的未归类，在注入点崩溃。
#[test]
#[ignore = "只在故障注入子进程里运行"]
fn child_moves_until_the_fault_point() {
    let root = PathBuf::from(std::env::var_os(ROOT).unwrap());
    let placement = std::env::var(PLACEMENT).unwrap();
    let w = World::open(&root);
    w.moves.credentials.issue(&placement, &w.a);
    let _ = w.run(&placement, &w.dest(&w.b, None), "crashed");
    panic!("没有在注入点崩溃");
}

/// 收藏好一张进了两个参考组的截图，关掉一切，让子进程在 `fault` 崩溃，再重开。
struct Crashed {
    w: World,
    capture: String,
    members: Vec<GroupMemberRef>,
    placement: String,
    old: CollectedCapture,
}

fn crash_at(fault: &str) -> Crashed {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 40);
    let (root, dir) = w.close();
    let status = Command::new(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", CHILD, "--test-threads=1"])
        .env("KINSHOKO_FAULT", format!("{fault}@1"))
        .env(ROOT, &root)
        .env(PLACEMENT, &placement)
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(99), "子进程应在 {fault} 崩溃");
    let mut w = World::open(&root);
    w.keep(dir);
    Crashed {
        w,
        capture,
        members,
        placement,
        old,
    }
}

fn assert_rolled_back(c: &Crashed) {
    let w = &c.w;
    assert_eq!(w.journals(), Vec::<String>::new());
    assert!(
        w.images(&w.a)
            .iter()
            .any(|(id, _, t)| *id == c.old.image_id && !t)
    );
    assert!(w.images(&w.b).is_empty(), "B 零写入");
    assert!(!w.staging_left(&w.b));
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
    for member in &c.members {
        assert_eq!(w.source_of(member), library_member(&c.old));
    }
    assert_eq!(w.collected_of(&c.capture), std::slice::from_ref(&c.old));
}

fn completed(recovered: &[Recovered]) -> bool {
    matches!(recovered, [Recovered::Completed { request_id }] if request_id == "crashed")
}

#[test]
fn stopping_before_the_participants_prepare_rolls_back() {
    let c = crash_at(faults::BEFORE_PREPARED);
    assert!(c.w.staging_left(&c.w.b), "暂存已写下");
    let recovered = c.w.moves.recover(&c.w.host);
    assert!(
        matches!(&recovered[..], [Recovered::RolledBack { .. }]),
        "{recovered:?}"
    );
    assert_rolled_back(&c);
}

#[test]
fn stopping_after_prepare_keeps_the_reservation_until_rolled_back() {
    for fault in [faults::AFTER_PREPARED, faults::BEFORE_COMMIT] {
        let c = crash_at(fault);
        let w = &c.w;
        // 预留还在：A 那张图改不了，同一内容导不进 B。
        let edited = w.lib(&w.a).edit(
            std::slice::from_ref(&c.old.image_id),
            &[ImageEdit::SetNote { text: "x".into() }],
        );
        assert!(edited.is_err(), "{fault}: 预留中的图不能编辑");
        let tagged = w.lib(&w.a).edit_tags(
            std::slice::from_ref(&c.old.image_id),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "手".into(),
                    lang: "zh-CN".into(),
                },
            }],
        );
        assert!(tagged.is_err(), "{fault}: 预留中的图不能打标签");
        let file = w.host.history.lock().unwrap().file(&c.capture).unwrap();
        w.lib(&w.b)
            .import(ImportSource { paths: vec![file] })
            .wait();
        assert!(w.images(&w.b).is_empty(), "{fault}: 预留中的内容不导进 B");
        let recovered = w.moves.recover(&w.host);
        assert!(
            matches!(&recovered[..], [Recovered::RolledBack { .. }]),
            "{fault}: {recovered:?}"
        );
        assert_rolled_back(&c);
        // 撤回以后可以再换：新凭据、新请求。
        w.moves.credentials.issue(&c.placement, &w.a);
        let done = w.run(&c.placement, &w.dest(&w.b, None), "again").unwrap();
        assert_moved(w, &c.capture, &c.members, &c.old, None);
        assert!(matches!(done, MoveOutcome::Moved { .. }));
    }
}

#[test]
fn stopping_after_the_decision_completes_forward() {
    for fault in [
        faults::AFTER_COMMIT,
        faults::AFTER_TARGET,
        faults::BETWEEN_GROUPS,
        faults::AFTER_HISTORY,
        faults::BEFORE_SOURCE,
        faults::BEFORE_NOTIFY,
    ] {
        let c = crash_at(fault);
        let recovered = c.w.moves.recover(&c.w.host);
        assert!(completed(&recovered), "{fault}: {recovered:?}");
        assert_moved(&c.w, &c.capture, &c.members, &c.old, None);
        assert!(
            c.w.moves.recover(&c.w.host).is_empty(),
            "{fault}: 再启动没有剩下的"
        );
    }
}

#[test]
fn retrying_the_same_request_after_a_crash_finishes_it_without_a_credential() {
    let c = crash_at(faults::AFTER_TARGET);
    // 新进程里没有发过凭据：已开始的操作先于凭据核对。
    let done =
        c.w.run(&c.placement, &c.w.dest(&c.w.b, None), "crashed")
            .unwrap();
    let new = assert_moved(&c.w, &c.capture, &c.members, &c.old, None);
    assert_eq!(moved_reference(&done), new);
    assert_eq!(
        moved_reference(
            &c.w.run(&c.placement, &c.w.dest(&c.w.b, None), "crashed")
                .unwrap()
        ),
        new
    );
}

#[test]
fn an_unplugged_library_leaves_the_move_pending_until_it_returns() {
    let c = crash_at(faults::AFTER_COMMIT);
    c.w.host.offline.lock().unwrap().insert(c.w.b.clone());
    let recovered = c.w.moves.recover(&c.w.host);
    assert!(
        matches!(&recovered[..], [Recovered::Pending { reason, .. }] if reason.kind == kinshoko_core::error_projection::ErrorKind::CaptureMovePending),
        "{recovered:?}"
    );
    let retried =
        c.w.run(&c.placement, &c.w.dest(&c.w.b, None), "crashed")
            .unwrap();
    assert!(
        matches!(&retried, MoveOutcome::Pending { reason } if reason.kind == kinshoko_core::error_projection::ErrorKind::CaptureMovePending),
        "{retried:?}"
    );
    assert_eq!(c.w.journals(), ["crashed"]);
    assert!(c.w.moves.has_pending());
    // A 那张图在等：照样在，照样改不了。
    assert!(
        c.w.images(&c.w.a)
            .iter()
            .any(|(id, ..)| *id == c.old.image_id)
    );
    c.w.host.offline.lock().unwrap().clear();
    assert!(completed(&c.w.moves.recover(&c.w.host)));
    assert_moved(&c.w, &c.capture, &c.members, &c.old, None);
}

fn write_journal(root: &Path, request: &str, body: &str) {
    let dir = root.join("capture-moves").join(request);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("journal.json"), body).unwrap();
}

#[test]
fn a_journal_from_a_newer_version_is_kept_and_reported() {
    let w = World::new();
    let (_, _, placement, _) = collected_in_two_groups(&w, 41);
    write_journal(
        &w.root,
        "future",
        r#"{"format":"kinshoko.capture-move","version":99}"#,
    );
    write_journal(&w.root, "garbled", "{");
    let recovered = w.moves.recover(&w.host);
    assert_eq!(recovered.len(), 2);
    assert!(
        recovered
            .iter()
            .all(|r| matches!(r, Recovered::Unknown { .. })),
        "{recovered:?}"
    );
    assert_eq!(w.journals().len(), 2, "原样留着");
    let retried = w.run(&placement, &w.dest(&w.b, None), "future").unwrap();
    assert!(
        matches!(&retried, MoveOutcome::Pending { reason } if reason.kind == kinshoko_core::error_projection::ErrorKind::CaptureMovePending),
        "{retried:?}"
    );
    assert!(w.images(&w.b).is_empty());
}

#[test]
fn a_journal_directory_without_a_journal_is_swept() {
    let w = World::new();
    let dir = w.root.join("capture-moves").join("half");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("original.png"), b"x").unwrap();
    let recovered = w.moves.recover(&w.host);
    assert!(
        matches!(&recovered[..], [Recovered::RolledBack { .. }]),
        "{recovered:?}"
    );
    assert!(w.journals().is_empty());
}

#[test]
fn a_backup_taken_mid_move_restores_without_the_reservation() {
    use kinshoko_core::Library;
    use kinshoko_core::library::RestoreProvenance;
    let c = crash_at(faults::AFTER_PREPARED);
    let w = &c.w;
    let a_root = w.root.join("a");
    let copy = Library::snapshot_at(&a_root, &w.a, &w.root.join("snapshot")).unwrap();
    let original = w.originals(&w.a)[0].clone();
    let restored = Library::restore_at(
        &copy.database,
        &w.root.join("restored"),
        "恢复的",
        &RestoreProvenance {
            old_library_id: w.a.clone(),
            backup_id: "mid-move".into(),
            restored_at: 1,
        },
        &mut |_, path| std::fs::copy(&original, path).map(drop),
    )
    .unwrap();
    let db = rusqlite::Connection::open(restored.root.join("library.sqlite")).unwrap();
    let rows: i64 = db
        .query_row("SELECT count(*) FROM capture_move", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 0, "恢复出的库不带这台设备上那次移动的准备行");
    drop(db);
    let library = Library::open(&restored.root).unwrap();
    library
        .edit(
            std::slice::from_ref(&c.old.image_id),
            &[ImageEdit::SetNote {
                text: "能改".into(),
            }],
        )
        .unwrap();
}

#[test]
fn a_finished_move_whose_journal_was_left_behind_only_cleans_up() {
    // 两库都做完了、日志还没删就停下：B 那张已放开，画师随后把它删进了回收站。
    let c = crash_at(faults::BEFORE_NOTIFY);
    let held = c.w.images(&c.w.b)[0].0.clone();
    c.w.edit(&c.w.b, &held, ImageEdit::Delete);
    assert!(completed(&c.w.moves.recover(&c.w.host)));
    assert_eq!(c.w.journals(), Vec::<String>::new(), "只删了日志");
    assert!(
        c.w.images(&c.w.b)
            .iter()
            .any(|(id, _, t)| *id == held && *t),
        "B 那张照画师的操作留在回收站"
    );
}
