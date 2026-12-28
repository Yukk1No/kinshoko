//! 同库换文件夹：一个写事务，参考图 id、参考组与钉图都不变。

use super::support::*;
use kinshoko_core::capture_move::{MoveOrigin, MoveOutcome};
use kinshoko_core::library::ImageEdit;

#[test]
fn moving_within_a_library_changes_only_this_collections_folder() {
    let w = World::new();
    let (hands, poses) = (w.folder(&w.a, "手"), w.folder(&w.a, "姿势"));
    let capture = w.capture(1);
    let member = w.keep_in_group("A", &capture);
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    assert_eq!(w.source_of(&member), library_member(&collected));

    let to = w.dest(&w.a, Some(&poses));
    let request = w.request(&placement, &to, "same-1");
    let (done, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::Execution);
    assert!(matches!(done, MoveOutcome::Moved { .. }));
    assert_eq!(moved_reference(&done), collected);
    assert_eq!(w.images(&w.a).len(), 1);
    assert_eq!(
        w.folders_of(&w.a, &collected.image_id),
        std::slice::from_ref(&poses)
    );
    assert_eq!(w.source_of(&member), library_member(&collected));
    assert_eq!(w.collected_of(&capture), std::slice::from_ref(&collected));
    let row = w.lib(&w.a).collect_placement(&placement).unwrap().unwrap();
    assert_eq!(row.folder_id.as_deref(), Some(poses.as_str()));

    // 同一请求重试拿回同一结果；同一请求换了目标是冲突。
    let (again, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::AppliedRecord);
    assert_eq!(again, done);
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.a, Some(&hands)),
        "same-1"
    )));
}

#[test]
fn moving_to_unassigned_while_another_folder_holds_the_image_writes_nothing() {
    let w = World::new();
    let (hands, mine) = (w.folder(&w.a, "手"), w.folder(&w.a, "画师自己的"));
    let capture = w.capture(2);
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    w.edit(
        &w.a,
        &collected.image_id,
        ImageEdit::AddToFolder {
            folder_id: mine.clone(),
        },
    );

    let result = w.run(&placement, &w.dest(&w.a, None), "unassigned");
    assert!(is_conflict(&result));
    let mut expected = vec![hands.clone(), mine.clone()];
    expected.sort();
    assert_eq!(w.folders_of(&w.a, &collected.image_id), expected);
    let row = w.lib(&w.a).collect_placement(&placement).unwrap().unwrap();
    assert_eq!(row.folder_id.as_deref(), Some(hands.as_str()));
}

#[test]
fn moving_to_unassigned_drops_only_the_folder_this_collection_added() {
    let w = World::new();
    let hands = w.folder(&w.a, "手");
    let capture = w.capture(3);
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    let done = w
        .run(&placement, &w.dest(&w.a, None), "to-unassigned")
        .unwrap();
    assert!(matches!(done, MoveOutcome::Moved { .. }));
    assert!(w.folders_of(&w.a, &collected.image_id).is_empty());
}

#[test]
fn the_same_place_is_unchanged_and_keeps_the_credential() {
    let w = World::new();
    let hands = w.folder(&w.a, "手");
    let capture = w.capture(4);
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    let here = w.dest(&w.a, Some(&hands));
    let request = w.request(&placement, &here, "here");
    let (done, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::Execution);
    assert!(matches!(done, MoveOutcome::Unchanged { .. }));
    assert_eq!(moved_reference(&done), collected);
    let (again, origin) = w.moves.run_with_origin(&w.host, &request).unwrap();
    assert_eq!(origin, MoveOrigin::AppliedRecord);
    assert_eq!(again, done);
    assert_eq!(w.folders_of(&w.a, &collected.image_id), [hands]);
}

#[test]
fn a_credential_this_process_never_issued_is_a_conflict() {
    let w = World::new();
    let capture = w.capture(5);
    let (placement, _) = w.collect(&capture, &w.dest(&w.a, None));
    w.moves.credentials.release(&placement);
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "stale"
    )));
    assert_eq!(w.images(&w.b).len(), 0);
}

#[test]
fn an_unchanged_request_is_recorded_and_cannot_be_reused_for_another_folder() {
    let w = World::new();
    let hands = w.folder(&w.a, "手");
    let poses = w.folder(&w.a, "姿势");
    let capture = w.capture(9);
    let (placement, _) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    let same = w
        .run(&placement, &w.dest(&w.a, Some(&hands)), "stay")
        .unwrap();
    assert!(matches!(
        same,
        kinshoko_core::capture_move::MoveOutcome::Unchanged { .. }
    ));
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.a, Some(&poses)),
        "stay"
    )));
    // 凭据过期以后，同一请求照样按记录回答。
    w.moves.credentials.release(&placement);
    let again = w
        .run(&placement, &w.dest(&w.a, Some(&hands)), "stay")
        .unwrap();
    assert!(matches!(
        again,
        kinshoko_core::capture_move::MoveOutcome::Unchanged { .. }
    ));
}

#[test]
fn a_placement_moves_once_even_when_two_requests_passed_its_credential() {
    let w = World::new();
    let (hands, poses, feet) = (
        w.folder(&w.a, "手"),
        w.folder(&w.a, "姿势"),
        w.folder(&w.a, "脚"),
    );
    let capture = w.capture(10);
    let (placement, collected) = w.collect(&capture, &w.dest(&w.a, Some(&hands)));
    let first = w
        .run(&placement, &w.dest(&w.a, Some(&poses)), "first")
        .unwrap();
    assert!(matches!(first, MoveOutcome::Moved { .. }));

    // 另两个请求在第一个用掉凭据之前就过了凭据核对：库的写事务按已换过的记录拒绝它们。
    let a = w.lib(&w.a);
    assert!(matches!(
        a.move_placement_within("second", &placement, &w.dest(&w.a, Some(&feet))),
        Err(kinshoko_core::library::Error::CaptureMoveConflict)
    ));
    let record = a.collect_placement(&placement).unwrap().unwrap();
    assert!(matches!(
        a.reserve_moving_source("third", &record),
        Err(kinshoko_core::library::Error::CaptureMoveConflict)
    ));
    assert_eq!(w.folders_of(&w.a, &collected.image_id), [poses]);
    assert_eq!(w.prepared_rows(&w.a), 0);
}

#[test]
fn the_same_place_counts_only_where_the_image_still_is() {
    let w = World::new();
    let mine = w.folder(&w.a, "画师自己的");
    let first = w.capture(11);
    let (unassigned, loose) = w.collect(&first, &w.dest(&w.a, None));
    w.edit(
        &w.a,
        &loose.image_id,
        ImageEdit::AddToFolder {
            folder_id: mine.clone(),
        },
    );
    // 收到未归类后画师放进了自己的文件夹：再“换到未归类”不是原位置，按冲突拒绝。
    assert!(is_conflict(&w.run(
        &unassigned,
        &w.dest(&w.a, None),
        "loose"
    )));
    assert_eq!(
        w.folders_of(&w.a, &loose.image_id),
        std::slice::from_ref(&mine)
    );

    let hands = w.folder(&w.a, "手");
    let second = w.capture(12);
    let (filed, collected) = w.collect(&second, &w.dest(&w.a, Some(&hands)));
    w.edit(
        &w.a,
        &collected.image_id,
        ImageEdit::RemoveFromFolder {
            folder_id: hands.clone(),
        },
    );
    // 已被移出原文件夹：再换回那里时真的放回去，回执说的位置与库里一致。这次改了库，
    // 回执是 moved、凭据用掉，之后别的请求不能再换这条放置。
    let back = w.run(&filed, &w.dest(&w.a, Some(&hands)), "back").unwrap();
    assert!(matches!(back, MoveOutcome::Moved { .. }), "{back:?}");
    assert_eq!(
        w.folders_of(&w.a, &collected.image_id),
        std::slice::from_ref(&hands)
    );
    assert!(matches!(
        w.lib(&w.a)
            .move_placement_within("again", &filed, &w.dest(&w.a, Some(&mine))),
        Err(kinshoko_core::library::Error::CaptureMoveConflict)
    ));
    assert_eq!(w.folders_of(&w.a, &collected.image_id), [hands]);
}
