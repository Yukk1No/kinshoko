//! 跨库移动冲突：A 那张图不是这次独占的，或引用核对不了。A 原样保留，B 零写入，没有日志残留。

use super::cross::collected_in_two_groups;
use super::support::*;
use kinshoko_core::capture_move::CaptureMoveError;
use kinshoko_core::desktop::CollectedCapture;
use kinshoko_core::library::{ImageEdit, ImportSource};

/// 冲突以后 A 的那张图、两个成员与截图关联都没动，B 什么都没写。
fn assert_untouched(
    w: &World,
    capture: &str,
    members: &[kinshoko_core::desktop::GroupMemberRef],
    old: &CollectedCapture,
) {
    assert!(
        w.images(&w.a)
            .iter()
            .any(|(id, _, trashed)| *id == old.image_id && !trashed)
    );
    assert!(w.images(&w.b).is_empty(), "B 零写入");
    assert!(w.originals(&w.b).is_empty());
    for member in members {
        assert_eq!(w.source_of(member), library_member(old));
    }
    assert_eq!(w.collected_of(capture), std::slice::from_ref(old));
    assert!(w.journals().is_empty());
    assert!(!w.staging_left(&w.b));
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
}

#[test]
fn a_merged_image_stays_in_a() {
    let w = World::new();
    let capture = w.capture(20);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.a)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let members = vec![w.keep_in_group("一", &capture)];
    let (placement, old) = w.collect(&capture, &w.dest(&w.a, None));
    assert!(
        !w.lib(&w.a)
            .collect_placement(&placement)
            .unwrap()
            .unwrap()
            .created
    );
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "merged"
    )));
    assert_untouched(&w, &capture, &members, &old);
}

#[test]
fn an_image_another_group_points_at_stays_in_a() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 21);
    // 收藏之后画师把这张参考图钉进了另一个参考组。
    let mut pins = [reference_pin("q", &old)];
    let mut history = w.host.history.lock().unwrap();
    save_group_with_history(&w.host.groups, &mut history, "三", &mut pins).unwrap();
    drop(history);
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "other-group"
    )));
    assert_untouched(&w, &capture, &members, &old);
}

#[test]
fn an_image_the_artist_edited_stays_in_a() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 22);
    w.edit(
        &w.a,
        &old.image_id,
        ImageEdit::SetNote {
            text: "手的结构".into(),
        },
    );
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "noted"
    )));
    assert_untouched(&w, &capture, &members, &old);
}

#[test]
fn an_image_another_capture_also_collected_stays_in_a() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 23);
    // 同一字节的另一张截图收进了同一张图。
    let twin = w.capture(23);
    let (_, twin_ref) = w.collect(&twin, &w.dest(&w.a, None));
    assert_eq!(twin_ref, old);
    assert!(is_conflict(&w.run(&placement, &w.dest(&w.b, None), "twin")));
    assert_untouched(&w, &capture, &members, &old);
    assert_eq!(w.collected_of(&twin), [old]);
}

#[test]
fn a_pending_undo_that_still_holds_the_image_keeps_it_in_a() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 24);
    w.host.undo_holds.lock().unwrap().push(old.clone());
    assert!(is_conflict(&w.run(&placement, &w.dest(&w.b, None), "undo")));
    assert_untouched(&w, &capture, &members, &old);
}

#[test]
fn an_unreadable_group_means_references_cannot_be_proven() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 25);
    std::fs::write(
        w.root.join("reference-groups").join("broken.json"),
        b"not a group",
    )
    .unwrap();
    let result = w.run(&placement, &w.dest(&w.b, None), "unreadable");
    assert!(
        matches!(result, Err(CaptureMoveError::Groups(_))),
        "{result:?}"
    );
    // 界面上与别处读不懂的参考组一样：参考组文件有问题，说出是哪一组。
    use kinshoko_core::error_projection::ErrorKind;
    let kind = ErrorKind::from(result.unwrap_err());
    assert!(
        matches!(&kind, ErrorKind::GroupInvalid { cause }
            if matches!(cause.as_ref(), ErrorKind::GroupUnreadable { .. })),
        "{kind:?}"
    );
    assert_untouched(&w, &capture, &members, &old);
}

#[test]
fn a_member_removed_after_collecting_is_left_alone() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 26);
    // 画师在第二个参考组里移出了这个成员：换位置只改还在、还指着 A 的成员。
    w.host
        .groups
        .remove_member(&members[1].group_id, &members[1].member_id)
        .unwrap();
    let before = std::fs::read(w.group_file(&members[1].group_id)).unwrap();
    let done = w.run(&placement, &w.dest(&w.b, None), "partial").unwrap();
    let new = moved_reference(&done);
    assert_eq!(w.source_of(&members[0]), library_member(&new));
    assert_eq!(
        std::fs::read(w.group_file(&members[1].group_id)).unwrap(),
        before
    );
    assert_eq!(w.collected_of(&capture), [new]);
    assert!(w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id));
}

#[test]
fn a_different_request_for_a_placement_that_is_moving_is_refused() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 27);
    // 换到 B 的同时（凭据已在第一次用掉），同一张图第二次点换位置。
    let first = w.run(&placement, &w.dest(&w.b, None), "first").unwrap();
    let new = moved_reference(&first);
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.a, None),
        "second"
    )));
    // 同一 requestId 换了目标也拒绝。
    let poses = w.folder(&w.b, "姿势");
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, Some(&poses)),
        "first"
    )));
    assert_eq!(
        moved_reference(&w.run(&placement, &w.dest(&w.b, None), "first").unwrap()),
        new
    );
    let _ = (capture, members, old);
}

#[test]
fn bs_destination_folder_deleted_just_before_the_reservation_reserves_nothing() {
    let w = World::new();
    let capture = w.capture(20);
    let (placement, _) = w.collect(&capture, &w.dest(&w.a, None));
    let poses = w.folder(&w.b, "姿势");
    let (a, b) = (w.lib(&w.a), w.lib(&w.b));
    let record = a.collect_placement(&placement).unwrap().unwrap();
    let facts = a.moving_source(&record).unwrap().unwrap();
    let to = w.dest(&w.b, Some(&poses));
    let plan = b
        .moving_target_plan(&facts.sha256, &record.location, &to)
        .unwrap();

    // 核对之后、预留的写事务之前，别处删掉了 B 的目标文件夹：不留一笔发布不了的预留。
    b.delete_folder(&poses).unwrap();
    assert!(
        b.reserve_moving_target("gone", &facts, &record, &to, &plan)
            .is_err()
    );
    assert_eq!(w.prepared_rows(&w.b), 0);
}

#[test]
fn a_finished_request_id_cannot_run_another_placement_or_library() {
    let w = World::new();
    let first = w.capture(21);
    let (moved, _) = w.collect(&first, &w.dest(&w.a, None));
    assert!(matches!(
        w.run(&moved, &w.dest(&w.b, None), "reused").unwrap(),
        kinshoko_core::capture_move::MoveOutcome::Moved { .. }
    ));

    // 同一 requestId 拿去换另一张、到另一个库：B 的记录里没有它，A 也没有同库换的记录。
    let (hands, poses) = (w.folder(&w.a, "手"), w.folder(&w.a, "姿势"));
    let second = w.capture(22);
    let (other, collected) = w.collect(&second, &w.dest(&w.a, Some(&hands)));
    assert!(is_conflict(&w.run(
        &other,
        &w.dest(&w.a, Some(&poses)),
        "reused"
    )));
    assert_eq!(w.folders_of(&w.a, &collected.image_id), [hands]);
}
