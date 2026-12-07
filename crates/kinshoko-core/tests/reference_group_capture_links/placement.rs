use super::*;

impl Desk {
    fn placed(&mut self, id: &str, request: &str) -> (String, CollectedCapture) {
        use kinshoko_core::desktop::CollectedItem;
        use kinshoko_core::library::SaveDestination;

        let destination = SaveDestination {
            library_id: self.library.info().id.clone(),
            folder_id: None,
        };
        let (batch, _) = self.history.prepare_collect_batch(&[id.to_owned()]);
        let imported = batch.import(&self.library, &destination, request).unwrap();
        let (items, _) = self.history.finish_collect_batch(imported);
        let CollectedItem::Collected {
            placement_id,
            collected,
            ..
        } = items.into_iter().next().unwrap()
        else {
            panic!("expected a placement")
        };
        (placement_id, collected)
    }

    fn relink_placement(&mut self, id: &str, placed: &(String, CollectedCapture)) -> RelinkReport {
        self.groups
            .relink_placement(
                &mut self.history,
                id,
                &placed.1,
                self.library.placement_relinks(&placed.0),
            )
            .unwrap()
    }

    fn settle_placement(&self, placement: &str, report: RelinkReport) -> Vec<GroupMemberRef> {
        assert!(report.complete());
        self.library
            .settle_collect_placement(placement, &serde_json::to_string(&report.relinked).unwrap())
            .unwrap();
        let row = self.library.collect_placement(placement).unwrap().unwrap();
        serde_json::from_str(row.members.as_deref().unwrap()).unwrap()
    }
}

#[cfg(windows)]
#[test]
fn replaying_a_partial_relink_keeps_both_members_in_the_placement() {
    use std::os::windows::fs::OpenOptionsExt;

    let mut desk = Desk::new();
    let id = desk.history.add(&shot(13)).unwrap().id;
    let a = desk.keep_in_new_group("A", &id);
    let b = desk.keep_in_new_group("B", &id);
    let placed = desk.placed(&id, "retry");
    // Readers can open B, but the group-file replacement must fail.
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(desk.group_file(&b))
        .unwrap();
    let first = desk.relink_placement(&id, &placed);
    assert_eq!(first.relinked, [member(&a)]);
    assert!(!first.complete());
    assert!(
        desk.library
            .collect_placement(&placed.0)
            .unwrap()
            .unwrap()
            .members
            .is_none()
    );
    assert_eq!(desk.history.linked_members(&id), [member(&b)]);

    drop(held);
    desk.history = CaptureHistory::open(&desk.dir.path().join("captures")).unwrap();
    desk.library = Library::open(&desk.dir.path().join("library")).unwrap();
    let replay = desk.placed(&id, "retry");
    assert_eq!(replay, placed);
    let retry = desk.relink_placement(&id, &replay);
    assert_eq!(retry.relinked, [member(&b)]);
    let members = desk.settle_placement(&replay.0, retry);
    assert_eq!(members.len(), 2);
    assert!(members.contains(&member(&a)) && members.contains(&member(&b)));
}

#[test]
fn a_group_commit_interrupted_before_confirmation_keeps_its_original_placement() {
    let mut desk = Desk::new();
    let id = desk.history.add(&shot(14)).unwrap().id;
    let a = desk.keep_in_new_group("A", &id);
    let one = desk.placed(&id, "first");
    let db = rusqlite::Connection::open(desk.library.info().root.join("library.sqlite")).unwrap();
    db.execute_batch(
        "CREATE TRIGGER stop_confirmation BEFORE UPDATE OF confirmed ON collect_relink
        BEGIN SELECT RAISE(FAIL, 'confirmation interrupted'); END",
    )
    .unwrap();
    let interrupted = desk.relink_placement(&id, &one);
    assert!(!interrupted.complete());
    assert!(matches!(desk.source(&a), MemberSource::Library { .. }));
    assert_eq!(desk.history.linked_members(&id), [member(&a)]);
    db.execute_batch("DROP TRIGGER stop_confirmation").unwrap();

    let other = desk.placed(&id, "second");
    let skipped = desk.relink_placement(&id, &other);
    assert!(desk.settle_placement(&other.0, skipped).is_empty());
    assert!(desk.history.linked_members(&id).is_empty());
    let retry = desk.relink_placement(&id, &one);
    assert_eq!(desk.settle_placement(&one.0, retry), [member(&a)]);
}
