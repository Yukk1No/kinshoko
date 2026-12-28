use super::*;
use crate::app_notice::AppNotices;
use crate::desktop::{DesktopState, collect_commands::collect_captures};
use kinshoko_core::desktop::{CaptureCollectItem, Screenshot};
use kinshoko_core::reference_groups::ReferenceGroups;
use tauri::async_runtime::block_on;
use tauri::test::{mock_context, noop_assets};

fn collect(
    app: &AppHandle,
    seed: u8,
    destination: Option<&SaveDestination>,
) -> (SaveDestination, String) {
    let shot = Screenshot {
        image: image::RgbaImage::from_pixel(30, 20, image::Rgba([seed, 80, 160, 255])),
        icc: None,
    };
    let prepared = CaptureHistory::prepare(&shot).unwrap();
    let entry = lock(&state(app).history).add_prepared(prepared).unwrap();
    let receipt = block_on(collect_captures(
        app.clone(),
        vec![entry.id],
        destination.cloned(),
        format!("collect-{seed}"),
    ))
    .unwrap();
    assert!(receipt.warnings.is_empty(), "{receipt:?}");
    let [
        CaptureCollectItem::Imported {
            placement_id: Some(placement),
            ..
        },
    ] = receipt.items.as_slice()
    else {
        panic!("{receipt:?}");
    };
    (receipt.destination, placement.clone())
}

#[test]
fn replaying_a_move_preserves_the_next_direct_collection_destination() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let captures = root.join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let desk = Desk::open(root, groups.clone(), &mut history).unwrap();
    let shell = tauri::Builder::default()
        .any_thread()
        .manage(DesktopState::new(history, desk, groups, captures))
        .manage(AppNotices::<tauri::Wry>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let app = shell.handle();
    library::manage_library_state_for_test(app, root.join("device"));
    assert!(init(root).is_none());
    let create = |name: &str| SaveDestination {
        library_id: library::create_library_for_test(app, &root.join(name), name),
        folder_id: None,
    };
    let (a, b) = (create("A"), create("B"));
    let move_to = |placement: &str, to: &SaveDestination, request: &str| {
        block_on(move_collected_capture(
            app.clone(),
            placement.into(),
            to.clone(),
            request.into(),
        ))
        .unwrap()
    };

    let (_, placement) = collect(app, 1, Some(&b));
    let CaptureMoveReceipt::Moved {
        memory: Some(memory),
        ..
    } = move_to(&placement, &a, "r1")
    else {
        panic!("expected a new move");
    };
    assert_eq!(memory.capture_destination.as_ref(), Some(&a));
    let (chosen, second) = collect(app, 2, Some(&b));
    assert_eq!(chosen, b);
    let CaptureMoveReceipt::Moved {
        actual_destination,
        memory,
        ..
    } = move_to(&placement, &a, "r1")
    else {
        panic!("expected the original result");
    };
    assert_eq!(actual_destination, a);
    assert_eq!(collect(app, 3, None).0, b);
    assert!(memory.is_none());

    // Confirming the original destination is also an explicit choice, exactly once.
    collect(app, 4, Some(&a));
    let CaptureMoveReceipt::Unchanged {
        memory: Some(memory),
        ..
    } = move_to(&second, &b, "r2")
    else {
        panic!("expected a new confirmation");
    };
    assert_eq!(memory.capture_destination.as_ref(), Some(&b));
    assert_eq!(collect(app, 5, None).0, b);
    collect(app, 6, Some(&a));
    let CaptureMoveReceipt::Unchanged {
        actual_destination,
        memory: None,
        ..
    } = move_to(&second, &b, "r2")
    else {
        panic!("expected the original confirmation without a memory update");
    };
    assert_eq!(actual_destination, b);
    assert_eq!(collect(app, 7, None).0, a);
}

#[test]
fn collect_and_move_emit_one_capture_history_invalidation_each_while_preserving_other_paths() {
    use crate::desktop::history_commands::delete_captures;
    use kinshoko_core::library::LibraryEvent;
    use serde_json::Value;
    use std::sync::mpsc;
    use tauri::Listener;

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let captures = root.join("captures");
    let mut history = CaptureHistory::open(&captures).unwrap();
    let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
    let desk = Desk::open(root, groups.clone(), &mut history).unwrap();
    let shell = tauri::Builder::default()
        .any_thread()
        .manage(DesktopState::new(history, desk, groups, captures))
        .manage(AppNotices::<tauri::Wry>::new(vec![
            crate::window_events::on_notice,
            crate::library::wake_on_notice,
        ]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let app = shell.handle();
    library::manage_library_state_for_test(app, root.join("device"));

    let (sender, receiver) = mpsc::channel();
    for name in ["state-changed", "capture-history"] {
        let sender = sender.clone();
        app.listen(name, move |event| {
            let value = serde_json::from_str::<Value>(event.payload()).unwrap();
            sender.send((name, value)).unwrap();
        });
    }

    let create = |name: &str| SaveDestination {
        library_id: library::create_library_for_test(app, &root.join(name), name),
        folder_id: None,
    };
    let (a, b) = (create("A"), create("B"));
    let _ = receiver.try_iter().count();

    let count_capture_events = |events: Vec<(&str, Value)>| {
        let direct_topic = events
            .iter()
            .filter(|(name, value)| {
                *name == "state-changed"
                    && value
                        .get("topics")
                        .and_then(Value::as_array)
                        .is_some_and(|topics| topics.iter().any(|t| t == "capture-history"))
            })
            .count();
        let legacy_event = events
            .iter()
            .filter(|(name, value)| *name == "capture-history" && *value == Value::Null)
            .count();
        (direct_topic, legacy_event)
    };

    // 1. Collecting a capture emits one direct capture-history topic invalidation, keeps the
    // legacy empty event, and wakes the workspace monitor.
    let wake_before_collect = library::workspace_wake_count_for_test(app);
    let (_, placement) = collect(app, 101, Some(&a));
    let events: Vec<_> = receiver.try_iter().collect();
    assert_eq!(
        count_capture_events(events),
        (1, 1),
        "collect_captures must emit one direct capture-history topic and one legacy event"
    );
    assert!(
        library::workspace_wake_count_for_test(app) > wake_before_collect,
        "collect_captures must still wake the workspace monitor"
    );

    // 2. Moving a collected capture emits one direct capture-history topic invalidation, keeps
    // the legacy empty event, and wakes the workspace monitor.
    let moves = CaptureMoves::new(root);
    moves.credentials.issue(&placement, &a.library_id);
    let wake_before_move = library::workspace_wake_count_for_test(app);
    let request = CaptureMoveRequest {
        placement_id: placement,
        destination: b.clone(),
        request_id: "move-dedup-1".into(),
    };
    let (outcome, origin) = moves.run_with_origin(&Host { app }, &request).unwrap();
    let move_receipt = receipt(app, request.request_id, outcome, origin);
    assert!(matches!(move_receipt, CaptureMoveReceipt::Moved { .. }));
    let events: Vec<_> = receiver.try_iter().collect();
    assert_eq!(
        count_capture_events(events),
        (1, 1),
        "move_collected_capture must emit one direct capture-history topic and one legacy event"
    );
    assert!(
        library::workspace_wake_count_for_test(app) > wake_before_move,
        "move_collected_capture must still wake the workspace monitor"
    );

    // 3. Deleting a capture by itself still emits one capture-history topic + one legacy event.
    let shot = Screenshot {
        image: image::RgbaImage::from_pixel(20, 20, image::Rgba([200, 100, 50, 255])),
        icc: None,
    };
    let entry = lock(&state(app).history)
        .add_prepared(CaptureHistory::prepare(&shot).unwrap())
        .unwrap();
    let _ = receiver.try_iter().count();
    block_on(delete_captures(app.clone(), vec![entry.id])).unwrap();
    let events: Vec<_> = receiver.try_iter().collect();
    assert_eq!(
        count_capture_events(events),
        (1, 1),
        "deleting a capture must still emit one capture-history topic and one legacy event"
    );

    // 4. An independent library write still emits one capture-history topic without the legacy
    // event and still wakes the workspace monitor.
    let wake_before_write = library::workspace_wake_count_for_test(app);
    library::with_destination(app, &a, |_| Ok(())).unwrap();
    let events: Vec<_> = receiver.try_iter().collect();
    assert_eq!(
        count_capture_events(events),
        (1, 0),
        "an independent library write must still emit one capture-history topic without legacy event"
    );
    assert!(
        library::workspace_wake_count_for_test(app) > wake_before_write,
        "an independent library write must still wake the workspace monitor"
    );

    // 5. High-frequency task progress produces zero capture-history invalidations.
    publish(
        app,
        AppNotice::Library(LibraryEvent::TaskProgress {
            library_id: a.library_id.clone(),
            task_id: "task-1".into(),
            progress: Default::default(),
        }),
    );
    let events: Vec<_> = receiver.try_iter().collect();
    assert_eq!(
        count_capture_events(events),
        (0, 0),
        "task progress must never invalidate capture-history"
    );
}
