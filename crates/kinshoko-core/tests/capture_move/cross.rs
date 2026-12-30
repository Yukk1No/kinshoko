//! 跨库：A 图是这次新建且仍独占时移到 B，B 恰有一张活图，A 不留这次的图。

use super::support::*;
use kinshoko_core::capture_move::{MoveOrigin, MoveOutcome};
use kinshoko_core::desktop::CollectedCapture;
use kinshoko_core::library::{ImageEdit, ImportSource};

/// 收藏进 A/手，参考组两个都有它：返回截图、两个成员、放置与 A 的参考图。
pub fn collected_in_two_groups(
    w: &World,
    seed: u8,
) -> (
    String,
    Vec<kinshoko_core::desktop::GroupMemberRef>,
    String,
    CollectedCapture,
) {
    let hands = w.folder(&w.a, "手");
    let capture = w.capture(seed);
    let members = vec![
        w.keep_in_group("一", &capture),
        w.keep_in_group("二", &capture),
    ];
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    (capture, members, placement, collected)
}

/// 移到 B 以后的完整后态。
pub fn assert_moved(
    w: &World,
    capture: &str,
    members: &[kinshoko_core::desktop::GroupMemberRef],
    old: &CollectedCapture,
    folder: Option<&str>,
) -> CollectedCapture {
    let in_b = w.images(&w.b);
    assert_eq!(in_b.len(), 1, "B 恰有一张");
    assert!(!in_b[0].2, "B 那张是活图");
    let new = CollectedCapture {
        library_id: w.b.clone(),
        image_id: in_b[0].0.clone(),
    };
    assert_eq!(
        in_b[0].1,
        w.db(&w.b)
            .query_row("SELECT sha256 FROM image", [], |r| r.get::<_, String>(0))
            .unwrap()
    );
    assert!(
        w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id),
        "A 不留这次的图"
    );
    assert!(w.originals(&w.a).is_empty(), "A 的原图回收了");
    assert_eq!(w.originals(&w.b).len(), 1);
    assert_eq!(
        w.folders_of(&w.b, &new.image_id),
        folder.map(str::to_owned).into_iter().collect::<Vec<_>>()
    );
    for member in members {
        assert_eq!(w.source_of(member), library_member(&new), "成员改指 B");
    }
    assert_eq!(w.collected_of(capture), std::slice::from_ref(&new));
    assert!(w.journals().is_empty(), "日志删了");
    assert!(!w.staging_left(&w.b), "B 的暂存删了");
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
    new
}

#[test]
fn a_fresh_capture_moves_to_another_library_with_its_group_members() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 10);
    let poses = w.folder(&w.b, "姿势");
    let bytes = std::fs::read(&w.originals(&w.a)[0]).unwrap();
    let to = w.dest(&w.b, Some(&poses));
    let request = w.request(&placement, &to, "cross-1");
    let (done, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::Execution);
    let MoveOutcome::Moved {
        reference, groups, ..
    } = &done
    else {
        panic!("{done:?}")
    };
    let new = assert_moved(&w, &capture, &members, &old, Some(&poses));
    assert_eq!(*reference, new);
    assert_eq!(groups.len(), 2);
    assert_eq!(
        std::fs::read(&w.originals(&w.b)[0]).unwrap(),
        bytes,
        "原字节"
    );
    // 放置记录随图到了 B；同一请求重试拿回同一结果，不再新建。
    let row = w.lib(&w.b).collect_placement(&placement).unwrap().unwrap();
    assert_eq!(
        (row.image_id.as_str(), row.created),
        (new.image_id.as_str(), true)
    );
    let (again, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::AppliedRecord);
    assert_eq!(moved_reference(&again), new);
    assert_eq!(w.images(&w.b).len(), 1);
    // 凭据用过了：换一个请求不能再移。
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.a, None),
        "cross-2"
    )));
}

#[test]
fn a_move_cannot_inherit_the_targets_previous_withdrawal() {
    let w = World::new();
    let (capture, _, placement, _) = collected_in_two_groups(&w, 12);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    let b = w.lib(&w.b);
    b.import(ImportSource { paths: vec![file] }).wait();
    let delete = |id: String| {
        let ids = [id];
        b.edit(&ids, &[ImageEdit::Delete]).unwrap();
        let preview = b.preview_permanent_delete(&ids, &w.host.groups).unwrap();
        b.permanent_delete(&ids, &preview.token, &w.host.groups)
    };
    let db = w.db(&w.b);
    db.execute_batch(
        "CREATE TRIGGER reject_cleanup BEFORE DELETE ON original_removal
         BEGIN SELECT RAISE(ABORT,'rejected cleanup'); END;",
    )
    .unwrap();
    assert!(delete(w.images(&w.b)[0].0.clone()).is_err());
    assert!(w.originals(&w.b).is_empty());
    db.execute_batch("DROP TRIGGER reject_cleanup").unwrap();

    let done = w.run(&placement, &w.dest(&w.b, None), "republish").unwrap();
    assert_eq!(w.originals(&w.b).len(), 1);
    delete(moved_reference(&done).image_id).unwrap();
    assert!(w.originals(&w.b).is_empty());
}

#[test]
fn moving_into_a_library_that_already_has_the_content_reuses_its_image() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 11);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let existing = w.images(&w.b)[0].0.clone();
    let done = w.run(&placement, &w.dest(&w.b, None), "reuse").unwrap();
    assert_eq!(moved_reference(&done).image_id, existing);
    let new = assert_moved(&w, &capture, &members, &old, None);
    assert_eq!(new.image_id, existing);
    let row = w.lib(&w.b).collect_placement(&placement).unwrap().unwrap();
    assert!(!row.created);
}

#[test]
fn the_same_content_in_bs_trash_is_neither_restored_nor_duplicated() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 12);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let trashed = w.images(&w.b)[0].0.clone();
    w.edit(&w.b, &trashed, ImageEdit::Delete);
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "trash"
    )));
    assert_eq!(
        w.images(&w.b),
        [(trashed, w.images(&w.b)[0].1.clone(), true)]
    );
    assert_eq!(w.images(&w.a).len(), 1);
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&old));
    }
    assert!(w.journals().is_empty());
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
}

#[test]
fn unassigned_in_b_is_refused_when_bs_copy_already_has_folders() {
    let w = World::new();
    let (capture, _, placement, _) = collected_in_two_groups(&w, 13);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let theirs = w.folder(&w.b, "B 的画师的");
    let existing = w.images(&w.b)[0].0.clone();
    w.edit(
        &w.b,
        &existing,
        ImageEdit::AddToFolder {
            folder_id: theirs.clone(),
        },
    );
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "unassigned-b"
    )));
    assert_eq!(w.folders_of(&w.b, &existing), [theirs]);
    assert_eq!(w.images(&w.a).len(), 1);
}

#[test]
fn a_sealed_copy_in_b_is_a_neutral_conflict() {
    use kinshoko_core::library::ContentRating;
    let w = World::new();
    let (capture, _, placement, _) = collected_in_two_groups(&w, 14);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let existing = w.images(&w.b)[0].0.clone();
    w.edit(
        &w.b,
        &existing,
        ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        },
    );
    // 资料库刚打开时安全模式开着：B 那张被封印。
    let result = w.run(&placement, &w.dest(&w.b, None), "sealed");
    assert!(is_conflict(&result), "{result:?}");
    assert_eq!(w.images(&w.a).len(), 1);
}

#[test]
fn a_group_in_the_trash_follows_the_move_and_restores_pointing_at_b() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 15);
    w.host.groups.trash(&members[1].group_id).unwrap();
    let new = moved_reference(
        &w.run(&placement, &w.dest(&w.b, None), "trashed-group")
            .unwrap(),
    );
    assert_eq!(w.source_of(&members[0]), library_member(&new));
    w.host.groups.untrash(&members[1].group_id).unwrap();
    assert_eq!(w.source_of(&members[1]), library_member(&new));
    assert!(w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id));
    assert_eq!(w.collected_of(&capture), [new]);
}

#[test]
fn a_capture_gone_from_history_is_not_brought_back() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 16);
    w.host.history.lock().unwrap().delete(&capture).unwrap();
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "evicted").unwrap());
    assert!(
        w.host.history.lock().unwrap().entry(&capture).is_none(),
        "不复活"
    );
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&new));
    }
    assert!(w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id));
}

#[test]
fn b_already_holding_other_images_takes_the_move_with_its_own_sequence() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 17);
    // B 里已有一张别的图：它与 A 那张的内部序号相同。
    let other = w.capture(99);
    let file = w.host.history.lock().unwrap().file(&other).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "seq").unwrap());
    assert_eq!(w.images(&w.b).len(), 2);
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&new));
    }
    assert_eq!(w.collected_of(&capture), [new]);
    assert!(w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id));
    assert!(w.journals().is_empty());
}

#[test]
fn the_automatic_rating_moves_with_the_image() {
    let w = World::new();
    let (_, _, placement, old) = collected_in_two_groups(&w, 18);
    w.db(&w.a)
        .execute(
            "INSERT INTO rating_fact (image_id, source, rating, score) VALUES (?1, 'tagger', 'explicit', 0.9)",
            [&old.image_id],
        )
        .unwrap();
    let rank = |db: rusqlite::Connection, id: &str| -> Option<i64> {
        db.query_row(
            "SELECT effective_rank FROM image WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .unwrap()
    };
    let before = rank(w.db(&w.a), &old.image_id);
    assert!(before.is_some());
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "rated").unwrap());
    assert_eq!(rank(w.db(&w.b), &new.image_id), before, "安全分级跟着图走");
    let facts: i64 = w
        .db(&w.b)
        .query_row(
            "SELECT count(*) FROM rating_fact WHERE image_id = ?1 AND rating = 'explicit'",
            [&new.image_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(facts, 1);
}

#[test]
fn reuse_restores_a_missing_original_before_releasing_the_source() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 81);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let existing = w.images(&w.b)[0].0.clone();
    let target = w.originals(&w.b).pop().unwrap();
    let bytes = std::fs::read(&target).unwrap();
    std::fs::remove_file(&target).unwrap();

    let done = w.run(&placement, &w.dest(&w.b, None), "repair").unwrap();
    assert_eq!(moved_reference(&done).image_id, existing);
    assert_eq!(std::fs::read(target).unwrap(), bytes);
    assert_moved(&w, &capture, &members, &old, None);
}

#[test]
fn conflicting_target_keeps_the_source_and_journal_until_recovery() {
    use kinshoko_core::capture_move::Recovered;
    for after_publish in [false, true] {
        let w = World::new();
        let (capture, members, placement, old) = collected_in_two_groups(&w, 82);
        let file = w.host.history.lock().unwrap().file(&capture).unwrap();
        w.lib(&w.b)
            .import(ImportSource { paths: vec![file] })
            .wait();
        let target = w.originals(&w.b).pop().unwrap();
        let source = w.originals(&w.a).pop().unwrap();
        let bytes = std::fs::read(&source).unwrap();
        let corrupt = target.clone();
        if after_publish {
            w.host.before("history", 3, move |_| {
                std::fs::write(corrupt, b"other").unwrap()
            });
        } else {
            std::fs::write(corrupt, b"other").unwrap();
        }

        let done = w.run(&placement, &w.dest(&w.b, None), "conflict").unwrap();
        assert!(matches!(done, MoveOutcome::Pending { .. }), "{done:?}");
        if !after_publish {
            assert_eq!(w.source_of(&members[0]), library_member(&old));
            assert_eq!(w.collected_of(&capture), std::slice::from_ref(&old));
        }
        assert!(matches!(
            w.moves.recover(&w.host).as_slice(),
            [Recovered::Pending { .. }]
        ));
        assert_eq!(std::fs::read(&source).unwrap(), bytes);
        assert_eq!(std::fs::read(&target).unwrap(), b"other");
        assert_eq!(w.journals().len(), 1);
        std::fs::remove_file(&target).unwrap();
        let journal = w.root.join("capture-moves/conflict/original.png");
        std::fs::write(&journal, b"broken").unwrap();
        assert!(matches!(
            w.moves.recover(&w.host).as_slice(),
            [Recovered::Pending { .. }]
        ));
        assert_eq!(std::fs::read(&source).unwrap(), bytes);
        assert!(!target.exists());
        std::fs::write(journal, &bytes).unwrap();
        assert!(matches!(
            w.moves.recover(&w.host).as_slice(),
            [Recovered::Completed { .. }]
        ));
        assert_eq!(std::fs::read(target).unwrap(), bytes);
        assert_moved(&w, &capture, &members, &old, None);
    }
}

#[test]
fn recovery_checks_a_live_target_before_discarding_the_last_journal_copy() {
    use kinshoko_core::capture_move::{Recovered, faults};

    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 83);
    let bytes = std::fs::read(&w.originals(&w.a)[0]).unwrap();
    let (root, _dir) = w.close();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--ignored",
            "--exact",
            "crash::child_moves_until_the_fault_point",
        ])
        .env("KINSHOKO_FAULT", format!("{}@1", faults::BEFORE_NOTIFY))
        .env("KINSHOKO_TEST_MOVE_ROOT", &root)
        .env("KINSHOKO_TEST_MOVE_PLACEMENT", placement)
        .status()
        .unwrap();
    assert_eq!(status.code(), Some(99));
    let w = World::open(&root);
    assert!(w.originals(&w.a).is_empty());
    let target = w.originals(&w.b).pop().unwrap();
    std::fs::write(&target, b"conflict").unwrap();
    assert!(matches!(
        w.moves.recover(&w.host).as_slice(),
        [Recovered::Pending { .. }]
    ));
    assert_eq!(std::fs::read(&target).unwrap(), b"conflict");
    std::fs::remove_file(&target).unwrap();
    assert!(matches!(
        w.moves.recover(&w.host).as_slice(),
        [Recovered::Completed { .. }]
    ));
    assert_eq!(std::fs::read(target).unwrap(), bytes);
    assert_moved(&w, &capture, &members, &old, None);
}
