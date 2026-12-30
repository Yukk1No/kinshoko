//! 多资料库通过 Rust 核心公开接口验收；使用临时目录中的真 SQLite 和真文件。

use kinshoko_core::library::{
    BrowseQuery, ImageEdit, ImportSource, LibraryEvent, LibraryInfo, TagEdit, TagNamespace, TagRef,
};
use kinshoko_core::{DeviceLibraries, Library};

#[path = "support/library.rs"]
mod support_library;

fn query() -> BrowseQuery {
    BrowseQuery {
        scope: Default::default(),
        conditions: Default::default(),
        cursor: None,
        limit: 100,
        thumbnail_px: 256,
    }
}

fn create(root: &std::path::Path, name: &str) -> LibraryInfo {
    Library::create(root, name).unwrap().info().clone()
}

#[test]
fn registered_libraries_can_be_switched_and_the_last_choice_survives_restart() {
    let dir = tempfile::tempdir().unwrap();
    let a = Library::create(&dir.path().join("工作参考"), "工作参考").unwrap();
    let b = Library::create(&dir.path().join("私人收藏"), "私人收藏").unwrap();
    let (a, b) = (a.info().clone(), b.info().clone());
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    assert!(libraries.current().is_none());

    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, b.id);
    libraries.switch(&a.id).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
}

/// 恢复出的资料库（#69）登记到本设备，但不切换过去，也不改“上次打开”。
#[test]
fn a_restored_library_is_registered_without_switching_to_it() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let restored = create(&dir.path().join("工作参考（恢复）"), "工作参考（恢复）");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.add_registration(&restored.root).unwrap();
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
    reopened.switch(&restored.id).unwrap();
}

/// 与外壳相同的两步：先核对位置，再写登记表。
fn register_restored(
    device: &mut DeviceLibraries,
    restored: &[kinshoko_core::RestoredLocation],
) -> Result<
    (
        usize,
        Vec<(
            kinshoko_core::RestoredLocation,
            kinshoko_core::DeviceLibraryError,
        )>,
    ),
    kinshoko_core::DeviceLibraryError,
> {
    let (inspected, unavailable) = DeviceLibraries::inspect_restored(device.libraries(), restored);
    Ok((device.add_registrations(inspected)?, unavailable))
}

fn location(id: &str, root: &std::path::Path) -> kinshoko_core::RestoredLocation {
    kinshoko_core::RestoredLocation {
        id: id.to_owned(),
        root: root.to_path_buf(),
    }
}

/// 一次登记多个恢复出的资料库：第 2 个位置不可用时第 1 个照样登记，第 2 个连同原因交回。
#[test]
fn restoring_several_libraries_registers_the_available_ones() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let restored = create(&dir.path().join("工作参考（恢复）"), "工作参考（恢复）");
    let missing = dir.path().join("没有这个库");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();

    let (added, unavailable) = register_restored(
        &mut libraries,
        &[
            location(&restored.id, &restored.root),
            location("missing", &missing),
        ],
    )
    .unwrap();
    assert_eq!(added, 1);
    assert_eq!(unavailable.len(), 1, "只有不可用的那个没登记");
    assert_eq!(unavailable[0].0, location("missing", &missing));
    drop(libraries);
    let reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened
            .libraries()
            .iter()
            .map(|l| &l.id)
            .collect::<Vec<_>>(),
        [&a.id, &restored.id]
    );
}

/// 补登记按恢复时定下的身份：画师已自己打开并换过位置的不改回去，位置上换成别的资料库时不登记它。
#[test]
fn registering_restored_libraries_again_follows_their_identity() {
    let dir = tempfile::tempdir().unwrap();
    let restored = create(&dir.path().join("主库（恢复）"), "主库（恢复）");
    let moved = dir.path().join("搬走的主库");
    std::fs::rename(&restored.root, &moved).unwrap();
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.add_registration(&moved).unwrap();
    let registered = libraries.libraries().to_vec();

    let as_restored = location(&restored.id, &restored.root);
    let (added, unavailable) =
        register_restored(&mut libraries, std::slice::from_ref(&as_restored)).unwrap();
    assert_eq!((added, unavailable.len()), (0, 0));
    assert_eq!(libraries.libraries(), registered);

    libraries.unregister(&restored.id).unwrap();
    create(&restored.root, "别的图库");
    let (_, unavailable) = register_restored(&mut libraries, &[as_restored]).unwrap();
    assert!(matches!(
        unavailable[0].1,
        kinshoko_core::DeviceLibraryError::IdentityChanged { .. }
    ));
    assert!(libraries.libraries().is_empty());
}

#[test]
fn a_restored_library_registered_during_its_inspection_is_not_added_again() {
    let dir = tempfile::tempdir().unwrap();
    let restored = create(&dir.path().join("主库（恢复）"), "主库（恢复）");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();

    let (inspected, _) = DeviceLibraries::inspect_restored(
        libraries.libraries(),
        &[location(&restored.id, &restored.root)],
    );
    // 核对时不持锁：画师可能正好在这期间搬走并自己打开了它。
    let moved = dir.path().join("搬走的主库");
    std::fs::rename(&restored.root, &moved).unwrap();
    libraries.add_registration(&moved).unwrap();
    let registered = libraries.libraries().to_vec();

    assert_eq!(libraries.add_registrations(inspected).unwrap(), 0);
    assert_eq!(libraries.libraries(), registered);
}

#[test]
fn a_failed_registry_write_registers_none_of_several_restored_libraries() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    // 用真文件系统制造登记表不可写，避免 mock 存储。
    std::fs::create_dir_all(device_dir.join("device.json.tmp")).unwrap();

    assert!(
        register_restored(
            &mut libraries,
            &[location(&a.id, &a.root), location(&b.id, &b.root)]
        )
        .is_err()
    );
    assert!(libraries.libraries().is_empty());
    std::fs::remove_dir(device_dir.join("device.json.tmp")).unwrap();
    assert!(
        DeviceLibraries::open(&device_dir)
            .unwrap()
            .libraries()
            .is_empty()
    );
}

#[test]
fn unavailable_libraries_stay_registered_and_a_failed_switch_keeps_the_current_library() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("移动盘参考"), "移动盘参考");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&a.root).unwrap();
    std::fs::rename(&b.root, dir.path().join("盘已拔出")).unwrap();

    let entries = libraries.registrations();
    let missing = entries
        .iter()
        .find(|entry| entry.library.id == b.id)
        .unwrap();
    assert!(matches!(
        missing.unavailable.as_ref().unwrap().kind,
        kinshoko_core::error_projection::ErrorKind::LibraryUnavailable { .. }
    ));
    let error = libraries.switch(&b.id).err().unwrap().to_string();
    assert!(error.contains("移动盘已连接"));
    assert!(error.contains("重新登记"));
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
    drop(libraries);
    let mut reopened = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        a.id
    );
}

/// 在资源管理器中打开图库（#114）：给出登记的位置；位置上不再是这个图库时报原因，不给路径。
#[test]
fn the_folder_to_open_is_the_registered_location_while_the_library_is_there() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("移动盘参考"), "移动盘参考");
    let c = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&c.root).unwrap();
    libraries.register(&a.root).unwrap();
    // b、c 已不是活动图库，句柄已关，可以移走（Windows 上开着句柄的目录不能改名）。
    std::fs::rename(&b.root, dir.path().join("盘已拔出")).unwrap();
    std::fs::rename(&c.root, dir.path().join("已搬家")).unwrap();
    create(&c.root, "另一个库");
    let registered = libraries.libraries().to_vec();

    assert_eq!(
        DeviceLibraries::library_folder(&registered, &a.id).unwrap(),
        a.root
    );
    let missing = DeviceLibraries::library_folder(&registered, &b.id)
        .unwrap_err()
        .to_string();
    assert!(missing.contains("暂时不可用"), "{missing}");
    let replaced = DeviceLibraries::library_folder(&registered, &c.id)
        .unwrap_err()
        .to_string();
    assert!(replaced.contains("另一个资料库"), "{replaced}");
    assert!(DeviceLibraries::library_folder(&registered, "没有这个").is_err());
}

#[test]
fn switching_refuses_a_different_library_at_the_registered_location() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.register(&a.root).unwrap();
    std::fs::rename(&b.root, dir.path().join("已搬家")).unwrap();
    create(&b.root, "另一个库");

    let error = libraries
        .switch(&b.id)
        .err()
        .expect("身份已变，不能打开别的库");
    assert!(error.to_string().contains("另一个资料库"));
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 2);
}

#[test]
fn relocating_a_library_and_registering_it_again_preserves_identity_originals_and_curation() {
    let dir = tempfile::tempdir().unwrap();
    let device_dir = dir.path().join("app");
    let root = dir.path().join("旧位置");
    let moved = dir.path().join("新位置");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    let library = libraries.create(&root, "工作参考").unwrap();
    let id = library.info().id.clone();
    let png = dir.path().join("参考.png");
    image::RgbImage::from_pixel(8, 12, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    let bytes = std::fs::read(&png).unwrap();
    library.import(ImportSource { paths: vec![png] }).wait();
    let image_id = library.browse(&query()).unwrap().cards[0].id.clone();
    let folder = library.create_folder("人物", None).unwrap();
    library
        .edit(
            std::slice::from_ref(&image_id),
            &[
                ImageEdit::AddToFolder { folder_id: folder },
                ImageEdit::SetNote {
                    text: "留意左手".into(),
                },
            ],
        )
        .unwrap();
    library
        .edit_tags(
            std::slice::from_ref(&image_id),
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: "蓝瞳".into(),
                    lang: "zh".into(),
                },
            }],
        )
        .unwrap();
    let detail = library.image(&image_id).unwrap();
    let tags = library.image_tags(&image_id, "zh").unwrap();
    let side = library.sidebar().unwrap();
    drop(library);
    drop(libraries);
    std::fs::rename(&root, &moved).unwrap();

    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    assert!(libraries.registrations()[0].unavailable.is_some());
    let library = libraries.register(&moved).unwrap();
    assert_eq!(library.info().id, id);
    assert_eq!(library.image(&image_id).unwrap(), detail);
    assert_eq!(library.image_tags(&image_id, "zh").unwrap(), tags);
    assert_eq!(library.sidebar().unwrap(), side);
    assert_eq!(
        std::fs::read(library.original_path(&image_id).unwrap()).unwrap(),
        bytes
    );
    // 再次登记更新位置，不重复创建身份；登记表可以重建。
    libraries.register(&moved).unwrap();
    assert_eq!(libraries.libraries().len(), 1);
    assert_eq!(libraries.libraries()[0].root, moved);
    drop(library);
    drop(libraries);
    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    assert_eq!(
        reopened.restore_last_opened().unwrap().unwrap().info().id,
        id
    );
}

mod reregistration {
    use std::path::Path;
    use std::sync::Arc;

    use super::{DeviceLibraries, ImageEdit, Library, support_library};
    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::library::SafeModeScope;
    use kinshoko_core::safe_mode::SafeModeState;
    use kinshoko_core::tag_catalog::{CatalogError, TagCatalog};
    use kinshoko_core::workspace::{Workspace, WorkspaceSourceTarget};
    use kinshoko_core::{DeviceLibraryError, WriterAccess};

    fn organize(device: &mut DeviceLibraries, id: &str) -> Arc<Library> {
        match device.organize(id).unwrap() {
            WriterAccess::Ready { library, .. } => library,
            WriterAccess::Waiting(_) => panic!("no import is finishing"),
        }
    }

    fn note(library: &Library, image: &str) -> String {
        library.image(image).unwrap().note.manual.unwrap()
    }

    fn set_note(
        library: &Library,
        image: &str,
        text: &str,
    ) -> Result<(), kinshoko_core::library::Error> {
        library
            .edit(
                &[image.to_owned()],
                &[ImageEdit::SetNote { text: text.into() }],
            )
            .map(drop)
    }

    fn moved_copy(dir: &Path) -> (DeviceLibraries, Arc<Library>, String) {
        let mut device = DeviceLibraries::open(&dir.join("app")).unwrap();
        let library = device.create(&dir.join("original"), "same").unwrap();
        let image = support_library::import_seeded(&library, dir, [1])
            .pop()
            .unwrap();
        let original = device.libraries()[0].clone();
        drop(library);
        let staged = device
            .plan_move(&original, dir, "moved")
            .unwrap()
            .stage(None, |_, _| true)
            .unwrap();
        let moved = device.commit_move(staged).unwrap();
        assert_eq!(moved.id, original.id);
        assert_ne!(moved.root, original.root);

        let previous = organize(&mut device, &moved.id);
        set_note(&previous, &image, "moved").unwrap();
        (device, previous, image)
    }

    // ADR-0023 leaves both locations intact. Reopen the original while an
    // operation on the moved copy still has its writer. Both IDs match.
    fn reopen_original(dir: &Path) -> (DeviceLibraries, Arc<Library>, String) {
        let (mut device, previous, image) = moved_copy(dir);
        let reopened = device.register(&dir.join("original")).unwrap();
        set_note(&reopened, &image, "original").unwrap();
        assert_eq!(note(&previous, &image), "moved");
        assert_eq!(
            note(&device.read(&previous.info().id).unwrap(), &image),
            "original"
        );
        (device, previous, image)
    }

    mod live_writers {
        use super::*;
        use kinshoko_core::desktop::{CaptureHistory, CollectedItem, Screenshot};
        use kinshoko_core::library::{
            Error, ImageNotImported, ImportOptions, ImportSource, LibraryEvent, SaveDestination,
            SubscriptionPage,
        };
        use kinshoko_core::reference_groups::ReferenceGroups;

        // Keep the same owner as the publication worker. Pause the import
        // after it has leased the folder, before it can publish the file.
        fn import_file(
            device: &mut DeviceLibraries,
            dir: &Path,
            during: impl FnOnce(&mut DeviceLibraries, &SaveDestination),
        ) -> (String, String) {
            let owner = device.current().unwrap();
            let id = owner.info().id;
            let folder = owner.create_folder("target", None).unwrap();
            let destination = SaveDestination {
                library_id: id.clone(),
                folder_id: Some(folder.clone()),
            };
            let events = owner.events();
            let gate = kinshoko_core::PublicationGate::default();
            owner.use_package_publication_gate(gate.clone());
            let closed = gate.lock();
            let task = device
                .start_import_to_with_publication(
                    destination.clone(),
                    ImportSource {
                        paths: vec![support_library::write_png(&dir.join("file.png"), 6, 6, 7)],
                    },
                    ImportOptions::default(),
                )
                .unwrap();
            let progress = events
                .iter()
                .find_map(|event| match event {
                    LibraryEvent::TaskProgress {
                        task_id, progress, ..
                    } if task_id == task => Some(progress),
                    _ => None,
                })
                .unwrap();
            assert_eq!((progress.done, progress.total), (0, 1));
            during(device, &destination);
            drop(closed);
            assert!(events.iter().any(|event| {
                matches!(event, LibraryEvent::TaskFinished { task_id, .. } if task_id == task)
            }));
            assert!(
                device
                    .complete_import_publication(&id, &task, None)
                    .unwrap()
            );
            // TaskFinished is sent just before the worker returns.
            let report = loop {
                let receipt = device.import_task(&task).unwrap();
                assert_eq!(receipt.destination, destination);
                assert!(!receipt.finishing);
                if let Some(report) = receipt.report {
                    break report;
                }
                std::thread::yield_now();
            };
            assert!(!report.cancelled);
            assert_eq!(report.items.len(), 1);
            let image = report.items[0].outcome.image_id().unwrap();
            assert_eq!(owner.image(image).unwrap().folders[0].id, folder);
            (id, task)
        }

        fn check_folder_lease(same_id: bool) {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let (mut device, moved, _) = moved_copy(root);
            import_file(&mut device, root, |device, target| {
                if same_id {
                    device.register(&root.join("original")).unwrap();
                } else {
                    device.create(&root.join("other"), "other").unwrap();
                }
                device.register(&moved.info().root).unwrap();
                let writer = organize(device, &target.library_id);
                let folder = target.folder_id.as_deref().unwrap();
                let result = writer.delete_folder(folder);
                let present = writer
                    .sidebar()
                    .unwrap()
                    .folders
                    .iter()
                    .any(|f| f.id == folder);
                assert!(
                    present && matches!(result, Err(Error::FolderReceivingImport)),
                    "folder present = {present}, delete = {result:?}"
                );
                assert!(Arc::ptr_eq(&moved, &writer));
            });
        }

        #[test]
        fn returning_from_another_library_keeps_the_import_folder_leased() {
            check_folder_lease(false);
        }

        #[test]
        fn returning_from_the_other_copy_keeps_the_import_folder_leased() {
            check_folder_lease(true);
        }

        fn check_undo(switch_during_import: bool) {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let app = root.join("app");
            let mut device = DeviceLibraries::open(&app).unwrap();
            device.create(&root.join("a"), "A").unwrap();
            let switch = |device: &mut DeviceLibraries| {
                device.create(&root.join("c"), "C").unwrap();
            };
            let (id, task) = import_file(&mut device, root, |device, _| {
                if switch_during_import {
                    switch(device);
                }
            });
            if !switch_during_import {
                switch(&mut device);
            }
            assert_eq!(device.read(&id).unwrap().sidebar().unwrap().all, 1);
            let result = Workspace::open(&app).unwrap().undo_import_batch(
                &mut device,
                &mut TagCatalog::open(&app).unwrap(),
                true,
                &id,
                &task,
                &ReferenceGroups::open(&root.join("groups")).unwrap(),
            );
            let a = device.read(&id).unwrap().sidebar().unwrap();
            let c = device.current().unwrap().sidebar().unwrap();
            assert_eq!(
                (a.all, a.trash, c.all, c.trash),
                (0, 1, 0, 0),
                "undo = {result:?}"
            );
            let result = result.unwrap();
            assert_eq!((result.undone_count, result.skipped_count), (1, 0));
        }

        #[test]
        fn switching_during_import_preserves_undo() {
            check_undo(true);
        }

        #[test]
        fn switching_after_import_preserves_undo() {
            check_undo(false);
        }

        #[test]
        fn unregister_revokes_a_fixed_direct_capture_on_the_previous_copy() {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let (mut device, moved, _) = moved_copy(root);
            let mut history = CaptureHistory::open(&root.join("captures")).unwrap();
            let capture = history
                .add(&Screenshot {
                    image: image::RgbaImage::from_pixel(8, 9, image::Rgba([7, 8, 9, 255])),
                    icc: None,
                })
                .unwrap();
            let fixed = device.capture_destination(None).unwrap();
            let original = device.register(&root.join("original")).unwrap();
            device.unregister(&fixed.destination.library_id).unwrap();
            let collect =
                |history: &mut CaptureHistory, fixed: &kinshoko_core::FixedCaptureDestination| {
                    let (batch, early) =
                        history.prepare_collect_batch(std::slice::from_ref(&capture.id));
                    assert!(early.is_empty());
                    batch
                        .import(&fixed.library, &fixed.destination, "capture")
                        .map(|batch| history.finish_collect_batch(batch))
                };
            let reject = |history: &mut CaptureHistory| {
                let result = collect(history, &fixed);
                assert_eq!(
                    (
                        moved.sidebar().unwrap().all,
                        original.sidebar().unwrap().all,
                        history.entry(&capture.id).unwrap().collected.len()
                    ),
                    (1, 1, 0),
                    "capture = {result:?}"
                );
                assert!(matches!(result, Err(Error::DestinationRevoked)));
            };
            reject(&mut history);
            device.register(&moved.info().root).unwrap();
            reject(&mut history);
            let retry = device.capture_destination(None).unwrap();
            let (items, failure) = collect(&mut history, &retry).unwrap();
            assert!(failure.is_none());
            let [
                CollectedItem::Collected {
                    collected,
                    created: true,
                    ..
                },
            ] = items.as_slice()
            else {
                panic!("expected one successful capture, got {items:?}");
            };
            assert!(moved.image(&collected.image_id).is_ok());
            assert!(original.image(&collected.image_id).is_err());
            assert_eq!(
                history.entry(&capture.id).unwrap().collected,
                std::slice::from_ref(collected)
            );
            assert_eq!(
                (
                    moved.sidebar().unwrap().all,
                    original.sidebar().unwrap().all
                ),
                (2, 1)
            );
        }

        #[test]
        fn unregister_revokes_both_subscription_targets_after_a_round_trip() {
            check_subscription(false);
        }

        #[test]
        fn reopening_each_copy_does_not_restore_revoked_subscription_targets() {
            check_subscription(true);
        }

        fn check_subscription(reopen: bool) {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let (mut device, moved, _) = moved_copy(root);
            let destination = SaveDestination {
                library_id: moved.info().id,
                folder_id: None,
            };
            let save = |library: &Library, seed: u8| {
                let bytes = std::fs::read(support_library::write_png(
                    &root.join("page.png"),
                    8,
                    8,
                    seed,
                ))
                .unwrap();
                library.import_from_subscription(
                    SubscriptionPage {
                        source: "pixiv".into(),
                        work_id: seed.to_string(),
                        page: 0,
                        original_name: "page.png".into(),
                        page_url: format!("https://example.invalid/{seed}"),
                        author: None,
                        tags: vec![],
                        explicit: false,
                        collected_at: 1,
                    },
                    &bytes,
                )
            };
            let first = device.write(&destination.library_id).unwrap();
            let a = first.for_destination(&destination).unwrap();
            let original = device.register(&root.join("original")).unwrap();
            let second = device.write(&destination.library_id).unwrap();
            let b = second.for_destination(&destination).unwrap();
            let counts = || {
                (
                    moved.sidebar().unwrap().all,
                    original.sidebar().unwrap().all,
                )
            };
            let image = save(&b, 2).unwrap();
            assert!(original.image(&image).is_ok());
            assert_eq!(counts(), (1, 2));
            device.register(&moved.info().root).unwrap();
            let image = save(&a, 3).unwrap();
            assert!(moved.image(&image).is_ok());
            assert_eq!(counts(), (2, 2));
            device.unregister(&destination.library_id).unwrap();
            let reject = || {
                let results = [save(&a, 4), save(&b, 5)];
                assert_eq!(counts(), (2, 2), "subscription = {results:?}");
                for result in results {
                    let Err(Error::SubscriptionImage(error)) = result else {
                        panic!("expected revoked subscription target, got {result:?}");
                    };
                    let ImageNotImported::ReadFailed(failure) = *error else {
                        panic!("expected a destination failure");
                    };
                    assert_eq!(
                        failure.kind,
                        ErrorKind::ImportTargetUnavailable {
                            cause: Box::new(ErrorKind::DestinationRevoked)
                        }
                    );
                }
            };
            if !reopen {
                reject();
                return;
            }
            device.register(&moved.info().root).unwrap();
            reject();
            device.register(&original.info().root).unwrap();
            reject();
            let fresh = device.write(&destination.library_id).unwrap();
            let image = save(&fresh.for_destination(&destination).unwrap(), 6).unwrap();
            assert!(original.image(&image).is_ok());
            assert!(moved.image(&image).is_err());
            assert_eq!(counts(), (2, 3));
        }
    }

    #[test]
    fn dropping_the_last_caller_after_switching_allows_the_library_to_disconnect() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
        let root = dir.path().join("a");
        let a = device.create(&root, "A").unwrap();
        let id = a.info().id;
        let b = device.create(&dir.path().join("b"), "B").unwrap();
        drop(a);

        // Windows won't move a directory with an open database. On Unix,
        // resolving after the move also catches a writer kept alive by the cache.
        let away = dir.path().join("away");
        std::fs::rename(&root, &away).unwrap();
        assert!(matches!(
            device.resolve(&id, true),
            Err(DeviceLibraryError::Unavailable { .. })
        ));
        std::fs::rename(&away, &root).unwrap();
        assert_eq!(device.resolve(&id, true).unwrap().info().id, id);
        assert!(Arc::ptr_eq(&device.current().unwrap(), &b));
    }

    #[test]
    fn inactive_reads_follow_the_reopened_location() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, image) = reopen_original(dir.path());
        let id = previous.info().id;
        device.create(&dir.path().join("other"), "other").unwrap();
        drop(previous);

        let resolved = device.resolve(&id, true).unwrap();
        assert_eq!(note(&resolved, &image), "original");
        assert_eq!(resolved.info().root, dir.path().join("original"));
    }

    #[test]
    fn a_writer_at_the_previous_location_does_not_keep_a_temporary_rename_writer_open() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let id = previous.info().id;
        device.create(&dir.path().join("other"), "other").unwrap();

        device.rename(&id, "renamed").unwrap();
        let reader = device.resolve(&id, false).unwrap();
        assert_eq!(reader.info().name, "renamed");
        assert!(!reader.safe_mode());
        assert_eq!(previous.info().name, "same");
    }

    #[test]
    fn renaming_the_reopened_library_keeps_its_live_writer_in_sync_with_safe_mode() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let id = previous.info().id;
        let writer = organize(&mut device, &id);
        device.set_safe_mode(false);
        assert!(!writer.safe_mode());

        device.rename(&id, "renamed").unwrap();
        device.create(&dir.path().join("other"), "other").unwrap();
        device.set_safe_mode(true);

        assert!(writer.safe_mode());
    }

    #[test]
    fn a_new_organize_request_writes_only_to_the_reopened_location() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, image) = reopen_original(dir.path());
        let id = previous.info().id;
        device.create(&dir.path().join("other"), "other").unwrap();
        let writer = organize(&mut device, &id);
        set_note(&writer, &image, "new").unwrap();
        assert_eq!(note(&device.read(&id).unwrap(), &image), "new");
        assert_eq!(note(&previous, &image), "moved");
    }

    #[test]
    fn updating_only_the_registration_switches_the_next_organize_request_back() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, moved, image) = reopen_original(dir.path());
        let original = device.current().unwrap();
        let id = moved.info().id;
        device.add_registration(&moved.info().root).unwrap();

        let WriterAccess::Ready { library, switched } = device.organize(&id).unwrap() else {
            panic!("no import is finishing");
        };
        set_note(&library, &image, "back").unwrap();
        assert_eq!(note(&moved, &image), "back");
        assert_eq!(note(&original, &image), "original");
        assert!(switched);
        assert_eq!(note(&device.resolve(&id, true).unwrap(), &image), "back");
    }

    #[test]
    fn an_inactive_writer_remains_valid_through_a_path_alias() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, moved, image) = reopen_original(dir.path());
        let id = moved.info().id;
        let writer = device.write(&id).unwrap();
        device.create(&dir.path().join("other"), "other").unwrap();
        device
            .add_registration(&dir.path().join("moved/../original"))
            .unwrap();
        assert!(Arc::ptr_eq(&writer, &device.resolve(&id, true).unwrap()));

        let app = dir.path().join("app");
        Workspace::open(&app)
            .unwrap()
            .write_visible_images(
                &device,
                &mut TagCatalog::open(&app).unwrap(),
                &SafeModeState::default(),
                &writer,
                std::slice::from_ref(&image),
                |library| set_note(library, &image, "valid"),
            )
            .unwrap();
        assert_eq!(note(&device.read(&id).unwrap(), &image), "valid");
        assert_eq!(note(&moved, &image), "moved");
    }

    #[test]
    fn scope_after_rename_only_advances_the_registered_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, image) = reopen_original(dir.path());
        let id = previous.info().id;
        let moved = previous.info().root;
        drop(previous);
        let original = device.current().unwrap();
        let old = Library::open_read_only(&moved, &id).unwrap();
        let before = old.vocabulary_revision().unwrap();
        device.rename(&id, "renamed").unwrap();
        let active = original.vocabulary_revision().unwrap();
        device
            .set_safe_mode_scope(SafeModeScope::Sensitive)
            .unwrap();
        let after = original.vocabulary_revision().unwrap();
        assert!(after > active);
        assert_eq!(original.safe_mode_scope(), SafeModeScope::Sensitive);
        assert_eq!(note(&original, &image), "original");
        assert_eq!(note(&old, &image), "moved");
        assert_eq!(
            old.vocabulary_revision().unwrap(),
            before,
            "registered {active} -> {after}"
        );
    }

    #[test]
    fn renaming_after_switch_keeps_the_live_organize_writer() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let id = previous.info().id;
        let held = organize(&mut device, &id);
        device.rename(&id, "N1").unwrap();
        assert_eq!(held.info().name, "N1");
        device.create(&dir.path().join("other"), "other").unwrap();
        device.rename(&id, "N2").unwrap();
        let again = organize(&mut device, &id);
        let reused = Arc::ptr_eq(&held, &again);
        assert_eq!(device.read(&id).unwrap().info().name, "N2");
        assert_eq!(again.info().name, "N2");
        assert_eq!(held.info().name, "N2", "same handle: {reused}");
        assert!(reused);
        assert_eq!(previous.info().name, "same");
    }

    #[test]
    fn reopening_alone_stops_scope_writes_to_the_previous_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let before = previous.vocabulary_revision().unwrap();
        device
            .set_safe_mode_scope(SafeModeScope::Sensitive)
            .unwrap();
        assert_eq!(previous.vocabulary_revision().unwrap(), before);
    }

    #[test]
    fn empty_trash_preview_rejects_an_old_writer_and_retries_at_the_registered_copy() {
        use kinshoko_core::reference_groups::ReferenceGroups;
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, old_id) = moved_copy(dir.path());
        let id = previous.info().id;
        previous
            .edit(std::slice::from_ref(&old_id), &[ImageEdit::Delete])
            .unwrap();
        let current = device.register(&dir.path().join("original")).unwrap();
        let new_id = support_library::import_seeded(&current, dir.path(), [2])
            .pop()
            .unwrap();
        current
            .edit(std::slice::from_ref(&new_id), &[ImageEdit::Delete])
            .unwrap();
        let app = dir.path().join("app");
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        let safe = SafeModeState::default();
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        let batch = workspace
            .preview_all_trash(&device, &mut catalog, &safe, &groups)
            .unwrap();
        assert_eq!(batch[&id].image_ids, [new_id]);
        assert_eq!(
            previous.preview_empty_trash(&groups).unwrap().image_ids,
            std::slice::from_ref(&old_id)
        );
        let stale = workspace.preview_empty_trash(&device, &mut catalog, &safe, &previous, &groups);
        assert_eq!(ErrorKind::from(stale.unwrap_err()), ErrorKind::StaleLibrary);
        let fresh = organize(&mut device, &id);
        let preview = workspace
            .preview_empty_trash(&device, &mut catalog, &safe, &fresh, &groups)
            .unwrap();
        assert_eq!(preview, batch[&id]);
        assert_eq!(
            previous.preview_empty_trash(&groups).unwrap().image_ids,
            [old_id]
        );
    }

    #[test]
    fn switching_away_keeps_an_unrenamed_organize_writer() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let id = previous.info().id;
        let held = organize(&mut device, &id);
        device.create(&dir.path().join("other"), "other").unwrap();
        device.rename(&id, "N2").unwrap();
        assert_eq!(held.info().name, "N2");
        assert!(Arc::ptr_eq(&held, &organize(&mut device, &id)));
    }

    #[test]
    fn a_registration_only_change_also_protects_the_previous_active_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, moved, _) = reopen_original(dir.path());
        let original = device.current().unwrap();
        let before = original.vocabulary_revision().unwrap();
        device.add_registration(&moved.info().root).unwrap();
        device
            .set_safe_mode_scope(SafeModeScope::Sensitive)
            .unwrap();
        assert_eq!(original.vocabulary_revision().unwrap(), before);
        assert_eq!(original.safe_mode_scope(), SafeModeScope::Sensitive);
    }

    #[test]
    fn rename_registry_failure_keeps_the_writer_and_reports_the_incomplete_rename() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, _) = reopen_original(dir.path());
        let id = previous.info().id;
        let held = organize(&mut device, &id);
        let entry = device.libraries()[0].clone();
        let blocked = dir.path().join("app/device.json.tmp");
        std::fs::create_dir(&blocked).unwrap();

        assert!(matches!(
            device.rename(&id, "N1"),
            Err(DeviceLibraryError::Registry(_))
        ));
        assert_eq!(device.libraries()[0], entry);
        assert_eq!(device.read(&id).unwrap().info().name, "N1");
        assert_eq!(held.info().name, "N1");
        assert_eq!(previous.info().name, "same");
        assert!(Arc::ptr_eq(&held, &device.require(&id).unwrap()));

        std::fs::rename(blocked, dir.path().join("unblocked")).unwrap();
        device.rename(&id, "N1").unwrap();
        assert_eq!(device.libraries()[0].name, "N1");
        assert_eq!(device.libraries()[0].root, entry.root);
    }

    // Unix can temporarily detach both directories with SQLite handles open.
    #[cfg(unix)]
    #[test]
    fn missing_roots_are_not_aliases_and_resolving_recovers_when_they_return() {
        use std::fs::rename;
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, image) = moved_copy(dir.path());
        let id = previous.info().id;
        let moved = previous.info().root;
        let original = dir.path().join("original");
        device.add_registration(&original).unwrap();
        let away = dir.path().join("away");
        let offline = dir.path().join("offline");
        rename(&moved, &away).unwrap();
        assert!(matches!(
            device.require(&id),
            Err(DeviceLibraryError::StaleLibrary)
        ));
        rename(&original, &offline).unwrap();
        assert!(matches!(
            device.require(&id),
            Err(DeviceLibraryError::StaleLibrary)
        ));
        assert!(matches!(
            device.resolve(&id, true),
            Err(DeviceLibraryError::Unavailable { .. })
        ));
        assert!(matches!(
            device.write(&id),
            Err(DeviceLibraryError::Unavailable { .. })
        ));

        rename(offline, &original).unwrap();
        rename(away, &moved).unwrap();
        assert_eq!(device.resolve(&id, true).unwrap().info().root, original);
        let fresh = organize(&mut device, &id);
        set_note(&fresh, &image, "back").unwrap();
        assert_eq!(note(&device.read(&id).unwrap(), &image), "back");
        assert_eq!(note(&previous, &image), "moved");
    }

    fn assert_rejected(
        device: &DeviceLibraries,
        previous: &Library,
        image: &str,
        result: Result<(), CatalogError>,
    ) {
        let registered = device.read(&previous.info().id).unwrap();
        assert_eq!(
            note(&registered, image),
            "original",
            "delayed edit: {result:?}"
        );
        assert_eq!(note(previous, image), "moved", "delayed edit: {result:?}");
        assert_eq!(
            ErrorKind::from(result.unwrap_err()),
            ErrorKind::StaleLibrary
        );
    }

    #[test]
    fn a_delayed_edit_cannot_write_through_the_previous_location() {
        let dir = tempfile::tempdir().unwrap();
        let (device, previous, image) = reopen_original(dir.path());
        let app = dir.path().join("app");
        let mut workspace = Workspace::open(&app).unwrap();
        let mut catalog = TagCatalog::open(&app).unwrap();
        assert!(
            workspace
                .contains(&device, &mut catalog, &previous.info().id, &image, true)
                .unwrap()
        );
        let result = workspace.write_visible_images(
            &device,
            &mut catalog,
            &SafeModeState::default(),
            &previous,
            std::slice::from_ref(&image),
            |library| set_note(library, &image, "late"),
        );
        assert_rejected(&device, &previous, &image, result);
    }

    #[test]
    fn matching_content_does_not_authorize_a_delayed_source_edit_at_the_previous_location() {
        let dir = tempfile::tempdir().unwrap();
        let (mut device, previous, image) = reopen_original(dir.path());
        let other = device.create(&dir.path().join("other"), "other").unwrap();
        let other_image = support_library::import_seeded(&other, dir.path(), [1])
            .pop()
            .unwrap();
        let app = dir.path().join("app");
        let mut catalog = TagCatalog::open(&app).unwrap();
        let mut workspace = Workspace::open(&app).unwrap();
        let card = crate::source_actions::wall_card(&device, &mut catalog, &mut workspace);
        let targets = [
            WorkspaceSourceTarget {
                library_id: previous.info().id,
                image_id: image.clone(),
                content_id: card.id.clone(),
            },
            WorkspaceSourceTarget {
                library_id: other.info().id,
                image_id: other_image.clone(),
                content_id: card.id,
            },
        ];
        let edits = [ImageEdit::SetNote {
            text: "late".into(),
        }];
        let batches = kinshoko_core::workspace::group_sources(&targets);
        let mut edit =
            |device: &DeviceLibraries, writer: &Library, targets: &[WorkspaceSourceTarget]| {
                workspace.write_sources_with(
                    device,
                    &mut catalog,
                    targets,
                    true,
                    writer,
                    |library, ids| library.edit_batch(ids, &edits),
                )
            };
        let results = kinshoko_core::library_batch::each_library(batches, |batch| {
            let writer = if batch.library_id == previous.info().id {
                &previous
            } else {
                &other
            };
            edit(&device, writer, &batch.targets)
        });
        let mut results = results.into_iter();
        let (failed, result) = results.next().unwrap();
        assert_rejected(&device, &previous, &image, result);
        results.next().unwrap().1.unwrap();
        assert_eq!(note(&other, &other_image), "late");

        let fresh = organize(&mut device, &failed.library_id);
        edit(&device, &fresh, &failed.targets).unwrap();
        assert_eq!(
            note(&device.read(&previous.info().id).unwrap(), &image),
            "late"
        );
        assert_eq!(note(&previous, &image), "moved");
    }
}

#[test]
fn a_failed_registry_write_keeps_the_current_library_and_registration_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    // 用真文件系统制造登记表不可写，避免 mock 存储。
    std::fs::create_dir(device_dir.join("device.json.tmp")).unwrap();

    assert!(libraries.register(&b.root).is_err());
    assert_eq!(libraries.current().unwrap().info().id, a.id);
    assert_eq!(libraries.libraries().len(), 1);
    assert!(libraries.unregister(&a.id).is_err());
    assert_eq!(libraries.libraries()[0].id, a.id);
    assert_eq!(libraries.current().unwrap().info().id, a.id);
}

#[test]
fn switching_keeps_import_running_in_its_original_library() {
    let dir = tempfile::tempdir().unwrap();
    let a = Library::create(&dir.path().join("工作参考"), "工作参考").unwrap();
    let b = Library::create(&dir.path().join("私人收藏"), "私人收藏").unwrap();
    let png = dir.path().join("参考.png");
    image::RgbImage::from_pixel(8, 12, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    a.import(ImportSource {
        paths: vec![png.clone()],
    })
    .wait();
    let (a, b) = (a.info().clone(), b.info().clone());
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    libraries.switch(&a.id).unwrap();
    let old = libraries.current().unwrap();
    let events = old.events();
    let task_id = libraries
        .start_import(
            &a.id,
            ImportSource {
                paths: vec![png; 120],
            },
        )
        .unwrap();

    libraries.switch(&b.id).unwrap();

    let report = events
        .iter()
        .find_map(|event| match event {
            LibraryEvent::TaskFinished {
                task_id: id,
                report,
                ..
            } if id == task_id => Some(report),
            _ => None,
        })
        .expect("原库任务继续运行并按原身份返回");
    assert!(!report.cancelled, "浏览切库不得取消原库导入");
    assert_eq!(report.items.len(), 120);
    assert_eq!(old.browse(&query()).unwrap().total, 1);
    assert_eq!(
        libraries.current().unwrap().browse(&query()).unwrap().total,
        0
    );
    assert!(libraries.require(&a.id).is_err(), "旧请求不能取得新库句柄");
    assert_eq!(libraries.require(&b.id).unwrap().info().id, b.id);
}

/// 图库改名：改的是图库里记的名字和本设备登记的名字，文件夹不动；开着的句柄、重启后都是新名字。
#[test]
fn renaming_a_library_changes_its_name_everywhere_but_keeps_its_folder() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let device_dir = dir.path().join("app");
    let mut libraries = DeviceLibraries::open(&device_dir).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();
    let open = libraries.write(&a.id).unwrap();

    libraries.rename(&a.id, "  人体参考 ").unwrap();

    assert_eq!(open.info().name, "人体参考");
    assert_eq!(open.info().root, a.root);
    let entry = libraries.libraries().iter().find(|l| l.id == a.id).unwrap();
    assert_eq!(entry.name, "人体参考");
    assert_eq!(
        libraries.current().unwrap().info().id,
        b.id,
        "改名不切换活动库"
    );
    assert!(a.root.is_dir());
    drop((open, libraries));

    let mut reopened = DeviceLibraries::open(&device_dir).unwrap();
    let entry = reopened.libraries().iter().find(|l| l.id == a.id).unwrap();
    assert_eq!(entry.name, "人体参考");
    assert_eq!(Library::open(&a.root).unwrap().info().name, "人体参考");
    let last = reopened.restore_last_opened().unwrap().unwrap();
    assert_eq!(last.info().id, b.id, "改名不改“上次打开”");
}

#[test]
fn a_blank_name_leaves_the_library_unchanged() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();

    let error = libraries.rename(&a.id, "   ").unwrap_err();

    assert!(matches!(
        error,
        kinshoko_core::DeviceLibraryError::Library(kinshoko_core::library::Error::InvalidName)
    ));
    assert_eq!(libraries.libraries()[0].name, "工作参考");
    assert_eq!(Library::open(&a.root).unwrap().info().name, "工作参考");
}

/// 改名为没开着的库临时打开的可写句柄不留下：留下的句柄没经应用壳按设置装配，
/// 之后的读取会沿用它的默认安全模式，而不是调用方要的。
#[test]
fn renaming_a_library_that_was_not_open_leaves_no_writer_behind() {
    let dir = tempfile::tempdir().unwrap();
    let a = create(&dir.path().join("工作参考"), "工作参考");
    let b = create(&dir.path().join("私人收藏"), "私人收藏");
    let mut libraries = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    libraries.register(&a.root).unwrap();
    libraries.register(&b.root).unwrap();

    libraries.rename(&a.id, "人体参考").unwrap();

    let read = libraries.resolve(&a.id, false).unwrap();
    assert!(!read.safe_mode(), "读取按调用方要的安全模式");
    assert_eq!(read.info().name, "人体参考");
}
