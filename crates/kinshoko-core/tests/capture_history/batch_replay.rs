//! 同一 `requestId` 的收藏重放（#149）：重启或账本淘汰后再来一次，放置记录按图核对。

use kinshoko_core::desktop::{CollectedItem, HistoryError};
use kinshoko_core::library::{ImageEdit, SaveDestination};
use kinshoko_core::reference_groups::ReferenceGroups;

use super::batch::{collect, collected, fixture, unassigned};
use super::shot;

/// 重放时改连早已完成、这次看到的成员为空：放置保留第一次登记的成员。
#[test]
fn settling_a_replayed_placement_keeps_the_first_members() {
    let mut f = fixture();
    let capture = f.history.add(&shot(16, 7, 3, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let items = collect(&mut f, std::slice::from_ref(&capture), &destination, "成员");
    let placement = collected(&items[0]).2.to_owned();
    let first = r#"[{"groupId":"g","memberId":"m"}]"#;
    f.library
        .settle_collect_placement(&placement, first)
        .unwrap();
    f.library
        .settle_collect_placement(&placement, "[]")
        .unwrap();
    let row = f.library.collect_placement(&placement).unwrap().unwrap();
    assert_eq!(row.members.as_deref(), Some(first));
    assert!(
        f.library
            .settle_collect_placement("没有这项", "[]")
            .is_err()
    );
}

/// 同一 `requestId` 重放（重启后进程内账本已空）：拿回第一次的凭据与“这次新建”，不另记一份。
#[test]
fn replaying_a_request_keeps_its_first_placement() {
    let mut f = fixture();
    let capture = f.history.add(&shot(12, 9, 8, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let first = collect(&mut f, std::slice::from_ref(&capture), &destination, "重放");
    let again = collect(&mut f, std::slice::from_ref(&capture), &destination, "重放");
    let (one, created, placement) = collected(&first[0]);
    let (two, created_again, placement_again) = collected(&again[0]);
    assert_eq!(
        (one, created, placement),
        (two, created_again, placement_again)
    );
    assert!(created);
    assert_eq!(f.library.collect_placements("重放").unwrap().len(), 1);
    // 另一次动作合并到同一张图：自己的记录写明不是新建。
    let other = collect(
        &mut f,
        std::slice::from_ref(&capture),
        &destination,
        "另一次",
    );
    assert!(!collected(&other[0]).1);
}

#[test]
fn a_partial_replay_reads_only_the_captures_without_a_live_placement() {
    let mut f = fixture();
    let first = f.history.add(&shot(12, 9, 8, None)).unwrap().id;
    let next = f.history.add(&shot(13, 9, 7, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let items = collect(
        &mut f,
        std::slice::from_ref(&first),
        &destination,
        "partial",
    );
    let recorded = collected(&items[0]);
    std::fs::remove_file(f.history.file(&first).unwrap()).unwrap();
    let again = collect(&mut f, &[next, first], &destination, "partial");
    assert!(collected(&again[0]).1);
    assert_eq!(collected(&again[1]), recorded);
}

#[test]
fn replaying_to_a_different_folder_cannot_reuse_the_first_placement() {
    let mut f = fixture();
    let capture = f.history.add(&shot(12, 9, 8, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let _first = collect(&mut f, std::slice::from_ref(&capture), &destination, "same");
    let other = SaveDestination {
        folder_id: Some(f.library.create_folder("other", None).unwrap()),
        ..destination
    };
    let again = collect(&mut f, &[capture], &other, "same");
    assert!(matches!(
        &again[0],
        CollectedItem::Failed {
            error: HistoryError::RequestReused,
            ..
        }
    ));
}

/// 第一次收成的参考图已被永久删除后重放：这次新建了另一张图，放置记录换成指向这张图的，
/// 交出的凭据与回执里的参考图一致，不把旧凭据挂到新图上。
#[test]
fn replaying_after_the_first_image_was_permanently_deleted_records_the_new_image() {
    let mut f = fixture();
    let capture = f.history.add(&shot(18, 6, 4, None)).unwrap().id;
    let destination = unassigned(&f.library);
    let first = collect(
        &mut f,
        std::slice::from_ref(&capture),
        &destination,
        "删后重放",
    );
    let (one, _, old) = collected(&first[0]);
    let (one, old) = (one.image_id.clone(), old.to_owned());
    f.library
        .settle_collect_placement(&old, r#"[{"groupId":"g","memberId":"m"}]"#)
        .unwrap();
    let groups = ReferenceGroups::open(&f._dir.path().join("groups")).unwrap();
    let ids = vec![one.clone()];
    f.library.edit(&ids, &[ImageEdit::Delete]).unwrap();
    let preview = f.library.preview_permanent_delete(&ids, &groups).unwrap();
    f.library
        .permanent_delete(&ids, &preview.token, &groups)
        .unwrap();

    let again = collect(
        &mut f,
        std::slice::from_ref(&capture),
        &destination,
        "删后重放",
    );
    let (two, created, placement) = collected(&again[0]);
    assert_ne!(two.image_id, one);
    assert!(created);
    assert_ne!(placement, old);
    let row = f.library.collect_placement(placement).unwrap().unwrap();
    assert_eq!(
        (row.image_id.as_str(), row.created),
        (two.image_id.as_str(), true)
    );
    assert_eq!(row.members, None);
    assert!(f.library.collect_placement(&old).unwrap().is_none());
    assert_eq!(f.library.collect_placements("删后重放").unwrap().len(), 1);
}
