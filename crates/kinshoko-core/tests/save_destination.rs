//! T10 public actions with real PNG files and SQLite libraries.
use kinshoko_core::Library;
use kinshoko_core::library::{
    BrowseQuery, BrowseScope, ImportOptions, ImportSource, SaveDestination,
};
fn query(scope: BrowseScope) -> BrowseQuery {
    BrowseQuery {
        scope,
        conditions: Default::default(),
        cursor: None,
        limit: 100,
        thumbnail_px: 256,
    }
}
#[test]
fn ordinary_import_commits_to_the_explicit_folder_without_changing_other_folders() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "目标库").unwrap();
    let folder = library.create_folder("固定目标", None).unwrap();
    let other = library.create_folder("另一个目录", None).unwrap();
    let png = dir.path().join("reference.png");
    image::RgbImage::from_pixel(18, 22, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    let destination = SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let report = library
        .import_to(
            ImportSource { paths: vec![png] },
            ImportOptions::default(),
            &destination,
        )
        .unwrap()
        .wait();
    assert!(!report.cancelled);
    assert_eq!(
        library
            .browse(&query(BrowseScope::Folder { id: folder }))
            .unwrap()
            .total,
        1,
        "导入与目录归属必须一起提交"
    );
    assert_eq!(
        library
            .browse(&query(BrowseScope::Folder { id: other }))
            .unwrap()
            .total,
        0
    );
    assert_eq!(
        library
            .browse(&query(BrowseScope::Unassigned))
            .unwrap()
            .total,
        0
    );
}

#[test]
fn deleting_the_destination_during_import_reports_remaining_failures_instead_of_falling_back() {
    use kinshoko_core::library::{ImportOutcome, LibraryEvent};
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "目标库").unwrap();
    let folder = library.create_folder("将删除的目标", None).unwrap();
    let png = dir.path().join("reference.png");
    image::RgbImage::from_pixel(18, 22, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    let events = library.events();
    let destination = SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let task = library
        .import_to(
            ImportSource {
                paths: vec![png; 120],
            },
            ImportOptions::default(),
            &destination,
        )
        .unwrap();
    loop {
        match events
            .recv_timeout(std::time::Duration::from_secs(10))
            .unwrap()
        {
            LibraryEvent::TaskProgress { progress, .. }
                if progress.done > 0 && progress.done < progress.total =>
            {
                break;
            }
            LibraryEvent::TaskFinished { .. } => {
                panic!("fixture must delete while import is running")
            }
            _ => (),
        }
    }
    // External editor removes the logical folder while a real import is running.
    // Assertions below only use public task reports and library actions.
    let mut external =
        rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
    external
        .busy_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    let tx = external.transaction().unwrap();
    tx.execute("DELETE FROM folder_member WHERE folder_id=?1", [&folder])
        .unwrap();
    tx.execute("DELETE FROM folder_decision WHERE folder_id=?1", [&folder])
        .unwrap();
    tx.execute("DELETE FROM folder WHERE id=?1", [&folder])
        .unwrap();
    tx.commit().unwrap();
    let report = task.wait();
    assert!(report.items.iter().any(|item| matches!(&item.outcome, ImportOutcome::ReadFailed {reason} if reason.to_string().contains("保存目标不可用") || reason.to_string().contains("没有这个文件夹"))));
    assert!(
        report
            .items
            .iter()
            .any(|item| item.outcome.image_id().is_some())
    );
    assert_eq!(report.items.len(), 120);
    assert!(
        library
            .import_to(
                ImportSource { paths: vec![] },
                ImportOptions::default(),
                &destination
            )
            .is_err()
    );
}

#[test]
fn task_receipt_keeps_its_owner_after_current_library_changes() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "原目标库").unwrap();
    let b = device.create(&dir.path().join("b"), "当前浏览库").unwrap();
    let png = dir.path().join("reference.png");
    image::RgbImage::from_pixel(18, 22, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    // 发布门关着，任务一定还在跑。
    let gate = kinshoko_core::PublicationGate::default();
    a.use_package_publication_gate(gate.clone());
    let closed = gate.lock();
    let id = device
        .start_import(
            &a.info().id,
            ImportSource {
                paths: vec![png; 120],
            },
        )
        .unwrap();
    let receipt = device
        .import_tasks()
        .into_iter()
        .find(|t| t.task_id == id)
        .expect("正在运行的真实任务必须可按原目标查询");
    assert_eq!(receipt.destination.library_id, a.info().id);
    assert!(receipt.report.is_none());
    assert_eq!(device.current().unwrap().info().id, b.info().id);
    assert!(
        device.cancel_import(&b.info().id, &id).is_err(),
        "其他库不能取消此任务"
    );
    drop(closed);
    loop {
        let receipt = device
            .import_tasks()
            .into_iter()
            .find(|t| t.task_id == id)
            .unwrap();
        if let Some(report) = receipt.report {
            assert!(!report.cancelled);
            assert_eq!(report.items.len(), 120);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(a.browse(&query(BrowseScope::All)).unwrap().total, 1);
    assert_eq!(b.browse(&query(BrowseScope::All)).unwrap().total, 0);
}

#[test]
fn screenshot_collection_uses_the_explicit_destination_and_keeps_original_bytes() {
    use kinshoko_core::desktop::{CaptureHistory, Screenshot};
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "收藏库").unwrap();
    let folder = library.create_folder("截图参考", None).unwrap();
    let destination = SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let target = library.for_destination(&destination).unwrap();
    let mut history = CaptureHistory::open(&dir.path().join("captures")).unwrap();
    let capture = history
        .add(&Screenshot {
            image: image::RgbaImage::from_pixel(37, 21, image::Rgba([60, 20, 40, 255])),
            icc: None,
        })
        .unwrap();
    let before = std::fs::read(history.file(&capture.id).unwrap()).unwrap();
    let collected = history.collect(&capture.id, &target).unwrap();
    assert_eq!(collected.library_id, library.info().id);
    assert_eq!(
        library
            .browse(&query(BrowseScope::Folder { id: folder }))
            .unwrap()
            .total,
        1
    );
    assert_eq!(
        std::fs::read(library.original_path(&collected.image_id).unwrap()).unwrap(),
        before
    );
    assert_eq!(history.collect(&capture.id, &target).unwrap(), collected);
}

#[test]
fn create_reopen_and_unregister_only_affect_their_actual_task_owner() {
    use kinshoko_core::library::LibraryEvent;
    use std::sync::Arc;
    let dir = tempfile::tempdir().unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "任务 A").unwrap();
    let b = device.create(&dir.path().join("b"), "任务 B").unwrap();
    let png = dir.path().join("reference.png");
    image::RgbImage::from_pixel(18, 22, image::Rgb([20, 40, 60]))
        .save(&png)
        .unwrap();
    let a = device.write(&a.info().id).unwrap();
    let events = a.events();
    // A 的发布门一直关到取消登记之后：不管新建、重开、切换用了多久，A 的导入都还没做完。
    let gate = kinshoko_core::PublicationGate::default();
    a.use_package_publication_gate(gate.clone());
    let closed = gate.lock();
    let a_task = device
        .start_import(
            &a.info().id,
            ImportSource {
                paths: vec![png.clone(); 400],
            },
        )
        .unwrap();
    let b_task = device
        .start_import(
            &b.info().id,
            ImportSource {
                paths: vec![png; 400],
            },
        )
        .unwrap();
    loop {
        if let LibraryEvent::TaskProgress { progress, .. } = events
            .recv_timeout(std::time::Duration::from_secs(10))
            .unwrap()
            && progress.total == 400
        {
            break;
        }
    }
    let c = device.create(&dir.path().join("c"), "新建浏览库").unwrap();
    assert_eq!(device.current().unwrap().info().id, c.info().id);
    let reopened = device.register(&a.info().root).unwrap();
    assert!(
        Arc::ptr_eq(&a, &reopened),
        "重开正在运行的库必须复用原 writer，不重新 reconcile pending"
    );
    device.switch(&b.info().id).unwrap();
    device.unregister(&a.info().id).unwrap();
    drop(closed);
    let cancelled = device.import_task(&a_task).unwrap();
    assert!(cancelled.report.unwrap().cancelled);
    assert_eq!(device.current().unwrap().info().id, b.info().id);
    loop {
        let receipt = device.import_task(&b_task).unwrap();
        if let Some(report) = receipt.report {
            assert!(!report.cancelled);
            assert_eq!(report.items.len(), 400);
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    assert_eq!(b.browse(&query(BrowseScope::All)).unwrap().total, 1);
    assert_eq!(c.browse(&query(BrowseScope::All)).unwrap().total, 0);
}

#[allow(dead_code)]
#[path = "support/eagle.rs"]
mod eagle;
#[test]
fn eagle_import_preserves_its_source_folders_and_adds_the_explicit_destination() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("library"), "目标库").unwrap();
    let folder = library.create_folder("用户选择的目标", None).unwrap();
    let fixture = eagle::build(&dir.path().join("source.library"), "4.0.0", 3);
    let destination = SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let report = library
        .import_to(
            ImportSource {
                paths: vec![fixture.root],
            },
            ImportOptions::default(),
            &destination,
        )
        .unwrap()
        .wait();
    assert!(report.from_eagle);
    assert_eq!(report.items.len(), 3);
    assert!(
        report
            .items
            .iter()
            .all(|item| item.outcome.image_id().is_some())
    );
    assert_eq!(
        library
            .browse(&query(BrowseScope::Folder { id: folder }))
            .unwrap()
            .total,
        3
    );
    assert!(
        library
            .sidebar()
            .unwrap()
            .folders
            .iter()
            .any(|folder| folder.name == "发型参考")
    );
}

#[test]
fn publication_failure_stays_on_its_original_task_receipt_after_browsing_changes() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "原保存库").unwrap();
    let task = device
        .start_import_to_with_publication(
            SaveDestination {
                library_id: a.info().id.clone(),
                folder_id: None,
            },
            ImportSource { paths: vec![] },
            ImportOptions::default(),
        )
        .unwrap();
    let b = device.create(&dir.path().join("b"), "新浏览库").unwrap();
    assert!(
        device.import_task(&task).unwrap().finishing,
        "保存内容后的定义发布也必须属于原任务"
    );
    assert!(device.dismiss_import(&a.info().id, &task).is_err());
    assert!(
        device
            .complete_import_publication(&b.info().id, &task, None)
            .is_err()
    );
    device
        .complete_import_publication(
            &a.info().id,
            &task,
            Some(kinshoko_core::DefinitionPublicationError::NotStarted(
                std::io::Error::other("spawn"),
            )),
        )
        .unwrap();
    let receipt = device.import_task(&task).unwrap();
    assert!(!receipt.finishing);
    assert_eq!(receipt.destination.library_id, a.info().id);
    assert_eq!(receipt.warnings.len(), 1);
    assert_eq!(device.current().unwrap().info().id, b.info().id);
}

#[test]
fn repeating_publication_completion_keeps_only_the_first_result() {
    use kinshoko_core::error_projection::ErrorKind;
    use kinshoko_core::{DefinitionPublicationError, DeviceLibraries};

    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let id = &library.info().id;
    let task = device
        .start_import_to_with_publication(
            SaveDestination {
                library_id: id.clone(),
                folder_id: None,
            },
            ImportSource { paths: vec![] },
            ImportOptions::default(),
        )
        .unwrap();

    for detail in ["first", "second"] {
        device
            .complete_import_publication(
                id,
                &task,
                Some(DefinitionPublicationError::NotStarted(
                    std::io::Error::other(detail),
                )),
            )
            .unwrap();
    }

    let receipt = device.import_task(&task).unwrap();
    assert!(!receipt.finishing);
    assert_eq!(receipt.warnings.len(), 1);
    assert_eq!(
        receipt.warnings[0].kind,
        ErrorKind::ImportPublicationNotStarted {
            cause: Box::new(ErrorKind::System {
                detail: "first".into()
            }),
        }
    );
}

#[test]
fn a_synchronous_save_keeps_its_writer_and_unregister_revokes_its_bound_destination() {
    use std::sync::Arc;
    let dir = tempfile::tempdir().unwrap();
    let mut device = kinshoko_core::DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let a = device.create(&dir.path().join("a"), "同步保存库").unwrap();
    let owner = device.write(&a.info().id).unwrap();
    let destination = SaveDestination {
        library_id: a.info().id.clone(),
        folder_id: None,
    };
    let bound = owner.for_destination(&destination).unwrap();
    let b = device.create(&dir.path().join("b"), "新浏览库").unwrap();
    let reopened = device.write(&a.info().id).unwrap();
    assert!(
        Arc::ptr_eq(&owner, &reopened),
        "同步保存持有的 writer 也必须跨 current 切换复用"
    );
    device.unregister(&a.info().id).unwrap();
    assert!(
        bound
            .import_to(
                ImportSource { paths: vec![] },
                ImportOptions::default(),
                &destination
            )
            .is_err(),
        "注销必须使原保存上下文失效"
    );
    assert_eq!(device.current().unwrap().info().id, b.info().id);
}

#[test]
fn each_publication_failure_projects_its_code_cause_and_log_text_onto_the_receipt() {
    use kinshoko_core::tag_catalog::CatalogError;
    use kinshoko_core::{DefinitionPublicationError, DeviceLibraries, library};

    let cases = [
        (
            DefinitionPublicationError::Processed(library::Error::UnknownFolder),
            serde_json::json!({
                "code": "processedDefinitionsNotSaved",
                "cause": { "code": "unknownFolder" },
            }),
            "内容处理结果已保留，资料库标签定义未更新：资料库中没有这个文件夹。可在统一标签目录重试保存定义。",
        ),
        (
            DefinitionPublicationError::Saved(CatalogError::UnknownTag),
            serde_json::json!({
                "code": "savedDefinitionsNotSaved",
                "cause": { "code": "catalogUnknownTag" },
            }),
            "内容已保存，资料库标签定义未更新：统一标签目录中没有这个标签。可在统一标签目录重试保存定义。",
        ),
        (
            DefinitionPublicationError::NotStarted(std::io::Error::other("spawn")),
            serde_json::json!({
                "code": "importPublicationNotStarted",
                "cause": { "code": "system", "detail": "spawn" },
            }),
            "导入任务已启动，标签定义发布未启动：spawn。内容处理完毕后，可在统一标签目录重试保存定义。",
        ),
    ];
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(&dir.path().join("app")).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let id = library.info().id.clone();
    for (failure, json, text) in cases {
        let task = device
            .start_import_to_with_publication(
                SaveDestination {
                    library_id: id.clone(),
                    folder_id: None,
                },
                ImportSource { paths: vec![] },
                ImportOptions::default(),
            )
            .unwrap();
        assert!(
            device
                .complete_import_publication(&id, &task, Some(failure))
                .unwrap()
        );
        let receipt = device.import_task(&task).unwrap();
        assert_eq!(receipt.warnings.len(), 1);
        assert_eq!(
            serde_json::to_value(&receipt).unwrap()["warnings"],
            serde_json::json!([json])
        );
        assert_eq!(receipt.warnings[0].to_string(), text);
    }
}

mod undo_import_batch {
    use super::*;
    use kinshoko_core::{DeviceLibraries, library::ImageEdit, reference_groups::ReferenceGroups};
    use std::path::Path;

    fn undo(
        device: &mut DeviceLibraries,
        lib: &Library,
        root: &Path,
        task: &str,
    ) -> Result<kinshoko_core::library::ImportUndoResult, kinshoko_core::tag_catalog::CatalogError>
    {
        let app = root.join("app");
        let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
        let mut catalog = kinshoko_core::tag_catalog::TagCatalog::open(&app).unwrap();
        kinshoko_core::workspace::Workspace::open(&app)
            .unwrap()
            .undo_import_batch(device, &mut catalog, true, &lib.info().id, task, &groups)
    }

    fn batch(
        device: &mut DeviceLibraries,
        lib: &Library,
        dir: &Path,
        folder: &str,
        seeds: &[u8],
    ) -> (String, Vec<String>) {
        let paths = seeds
            .iter()
            .map(|&seed| {
                let path = dir.join(format!("{seed}.png"));
                image::RgbImage::from_pixel(12, 12, image::Rgb([seed, 0, 0]))
                    .save(&path)
                    .unwrap();
                path
            })
            .collect();
        let task = device
            .start_import_to(
                SaveDestination {
                    library_id: lib.info().id.clone(),
                    folder_id: Some(folder.into()),
                },
                ImportSource { paths },
                ImportOptions::default(),
            )
            .unwrap();
        for _ in 0..1000 {
            if let Some(report) = device.import_task(&task).unwrap().report {
                return (
                    task,
                    report
                        .items
                        .iter()
                        .map(|item| item.outcome.image_id().unwrap().to_owned())
                        .collect(),
                );
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        panic!("import did not finish")
    }

    #[test]
    fn only_reverts_batch_contributions_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut device = DeviceLibraries::open(&root.join("app")).unwrap();
        let lib = device.create(&root.join("lib"), "lib").unwrap();
        let folder = lib.create_folder("target", None).unwrap();
        let other = lib.create_folder("other", None).unwrap();
        batch(&mut device, &lib, root, &other, &[1, 2]);
        batch(&mut device, &lib, root, &folder, &[3]);
        let (task, ids) = batch(&mut device, &lib, root, &folder, &[1, 3, 4, 4, 5]);
        let result = undo(&mut device, &lib, root, &task).unwrap();
        assert_eq!((result.undone_count, result.skipped_count), (3, 0));
        let sidebar = lib.sidebar().unwrap();
        assert_eq!((sidebar.all, sidebar.trash), (3, 2));
        assert_eq!(lib.image(&ids[0]).unwrap().folders[0].id, other);
        assert_eq!(lib.image(&ids[1]).unwrap().folders[0].id, folder);
        assert!(lib.image(&ids[2]).unwrap().folders.is_empty());
        lib.edit(&ids[2..3], &[ImageEdit::Restore]).unwrap();
        assert_eq!(
            undo(&mut device, &lib, root, &task).unwrap().undone_count,
            0
        );
        assert!(lib.image(&ids[2]).unwrap().deleted_at.is_none());
    }

    #[test]
    fn skips_moved_readded_edited_and_permanently_deleted_images() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut device = DeviceLibraries::open(&root.join("app")).unwrap();
        let lib = device.create(&root.join("lib"), "lib").unwrap();
        let folder = lib.create_folder("target", None).unwrap();
        let other = lib.create_folder("other", None).unwrap();
        let (task, ids) = batch(&mut device, &lib, root, &folder, &[1, 2, 3, 4, 5]);
        lib.edit(
            &ids[..2],
            &[ImageEdit::RemoveFromFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
        lib.edit(
            &ids[..1],
            &[ImageEdit::AddToFolder {
                folder_id: other.clone(),
            }],
        )
        .unwrap();
        lib.edit(
            &ids[1..2],
            &[ImageEdit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
        lib.edit(
            &ids[2..3],
            &[ImageEdit::SetNote {
                text: "keep".into(),
            }],
        )
        .unwrap();
        lib.edit(&ids[3..4], &[ImageEdit::Delete]).unwrap();
        let groups = ReferenceGroups::open(&root.join("groups")).unwrap();
        let preview = lib.preview_permanent_delete(&ids[3..4], &groups).unwrap();
        lib.permanent_delete(&ids[3..4], &preview.token, &groups)
            .unwrap();
        let events = lib.events();
        let result = undo(&mut device, &lib, root, &task).unwrap();
        assert_eq!((result.undone_count, result.skipped_count), (1, 4));
        assert_eq!(lib.image(&ids[0]).unwrap().folders[0].id, other);
        assert_eq!(lib.image(&ids[1]).unwrap().folders[0].id, folder);
        assert_eq!(
            lib.image(&ids[2]).unwrap().note.manual.as_deref(),
            Some("keep")
        );
        assert!(lib.image(&ids[3]).is_err());
        assert!(lib.image(&ids[4]).unwrap().deleted_at.is_some());
        use kinshoko_core::library::LibraryEvent;
        assert!(matches!(
            events.try_recv(),
            Ok(LibraryEvent::ListStale { .. })
        ));
        assert!(
            matches!(events.try_recv(), Ok(LibraryEvent::ImagesChanged{image_ids,..}) if image_ids==ids[4..])
        );
        assert!(matches!(
            events.try_recv(),
            Ok(LibraryEvent::VocabularyChanged { .. })
        ));
    }

    #[test]
    fn rejects_wrong_owner_dismissed_and_unregistered_receipts() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut device = DeviceLibraries::open(&root.join("app")).unwrap();
        let other = device.create(&root.join("other"), "other").unwrap();
        let lib = device.create(&root.join("lib"), "lib").unwrap();
        let folder = lib.create_folder("target", None).unwrap();
        let (task, _) = batch(&mut device, &lib, root, &folder, &[1]);
        assert!(undo(&mut device, &other, root, &task).is_err());
        device.dismiss_import(&lib.info().id, &task).unwrap();
        assert!(undo(&mut device, &lib, root, &task).is_err());
        let (task, _) = batch(&mut device, &lib, root, &folder, &[2]);
        device.unregister(&lib.info().id).unwrap();
        assert!(undo(&mut device, &lib, root, &task).is_err());
        assert_eq!(lib.sidebar().unwrap().all, 2);
    }

    #[test]
    fn sealed_copy_in_another_library_protects_the_new_image() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut device = DeviceLibraries::open(&root.join("app")).unwrap();
        let other = device.create(&root.join("other"), "other").unwrap();
        let old = other.create_folder("old", None).unwrap();
        let (_, ids) = batch(&mut device, &other, root, &old, &[1]);
        other
            .edit(
                &ids,
                &[ImageEdit::SetRating {
                    rating: kinshoko_core::library::ContentRating::Explicit,
                }],
            )
            .unwrap();
        let lib = device.create(&root.join("lib"), "lib").unwrap();
        let folder = lib.create_folder("target", None).unwrap();
        let (task, ids) = batch(&mut device, &lib, root, &folder, &[1, 2]);
        let result = undo(&mut device, &lib, root, &task).unwrap();
        assert!(result.private_summary);
        assert_eq!((result.undone_count, result.skipped_count), (1, 0));
        assert!(lib.image(&ids[0]).unwrap().deleted_at.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn offline_writer_cannot_change_the_library_and_a_retry_can_undo() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let mut device = DeviceLibraries::open(&root.join("app")).unwrap();
        let lib = device.create(&root.join("lib"), "lib").unwrap();
        let folder = lib.create_folder("target", None).unwrap();
        let (task, _) = batch(&mut device, &lib, root, &folder, &[1]);
        std::fs::rename(root.join("lib"), root.join("offline")).unwrap();
        assert!(undo(&mut device, &lib, root, &task).is_err());
        std::fs::rename(root.join("offline"), root.join("lib")).unwrap();
        assert_eq!(lib.sidebar().unwrap().all, 1);
        let result = undo(&mut device, &lib, root, &task).unwrap();
        assert_eq!((result.undone_count, result.skipped_count), (1, 0));
        assert_eq!(lib.sidebar().unwrap().trash, 1);
    }
}
