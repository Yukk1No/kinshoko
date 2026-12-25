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
    let [CaptureCollectItem::Imported {
        placement_id: Some(placement),
        ..
    }] = receipt.items.as_slice()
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
    let (_, placement) = collect(app, 1, Some(&b));
    let move_to_a = || {
        block_on(move_collected_capture(
            app.clone(),
            placement.clone(),
            a.clone(),
            "r1".into(),
        ))
        .unwrap()
    };
    let CaptureMoveReceipt::Moved {
        memory: Some(memory),
        ..
    } = move_to_a()
    else {
        panic!("expected a new move");
    };
    assert_eq!(memory.capture_destination.as_ref(), Some(&a));
    assert_eq!(collect(app, 2, Some(&b)).0, b);
    let CaptureMoveReceipt::Moved {
        actual_destination, ..
    } = move_to_a()
    else {
        panic!("expected the original result");
    };
    assert_eq!(actual_destination, a);
    assert_eq!(collect(app, 3, None).0, b);
}
