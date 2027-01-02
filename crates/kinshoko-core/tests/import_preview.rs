use image::{Rgba, RgbaImage};
use kinshoko_core::library::{
    ContentRating, ImageEdit, ImportOptions, ImportOutcome, ImportSource, SaveDestination,
};
use kinshoko_core::tag_catalog::TagCatalog;
use kinshoko_core::workspace::{Workspace, WorkspaceQuery};
use kinshoko_core::{DeviceLibraries, Library};
use std::path::Path;

#[path = "support/library.rs"]
mod support_library;
use support_library::import_one;

fn png(root: &Path, name: &str, red: u8) -> std::path::PathBuf {
    let path = root.join(name);
    RgbaImage::from_pixel(7, 5, Rgba([red, 35, 57, 255]))
        .save(&path)
        .unwrap();
    path
}
fn receipt(device: &mut DeviceLibraries, owner: &str, paths: Vec<std::path::PathBuf>) -> String {
    let id = device
        .start_import_to(
            SaveDestination {
                library_id: owner.into(),
                folder_id: None,
            },
            ImportSource { paths },
            ImportOptions::default(),
        )
        .unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
    while device.import_task(&id).unwrap().report.is_none() {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    id
}

#[test]
fn a_moved_image_reports_its_missing_source_in_the_import_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let target = device.create(&dir.path().join("target"), "Target").unwrap();
    let path = png(dir.path(), "selected.png", 20);
    std::fs::rename(&path, dir.path().join("moved.png")).unwrap();
    let folder = dir.path().join("selected-folder");
    std::fs::create_dir(&folder).unwrap();
    std::fs::rename(&folder, dir.path().join("moved-folder")).unwrap();

    let task = receipt(
        &mut device,
        &target.info().id,
        vec![path.clone(), folder.clone()],
    );
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let report = workspace
        .import_receipts(&mut device, &mut catalog, true)
        .unwrap()
        .into_iter()
        .find(|r| r.task_id == task)
        .unwrap()
        .report
        .unwrap();
    assert_eq!(report.items.len(), 2);
    for (item, selected) in report.items.iter().zip([path, folder]) {
        assert_eq!(item.path, selected);
        let ImportOutcome::ReadFailed { reason } = &item.outcome else {
            panic!("expected a read failure: {item:?}");
        };
        assert_eq!(
            serde_json::to_value(reason).unwrap(),
            serde_json::json!({ "code": "importSourceMissing" })
        );
    }
}

#[test]
fn default_receipt_does_not_expose_sealed_duplicate_ids_or_success_totals() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let adult = device
        .create(&dir.path().join("adult"), "Adult source")
        .unwrap();
    let target = device
        .create(&dir.path().join("target"), "Unknown target")
        .unwrap();
    let same = png(dir.path(), "sealed-file-name.png", 20);
    let ai = import_one(&adult, &same);
    let ti = import_one(&target, &same);
    adult
        .edit(
            &[ai],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let page = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                scope: Default::default(),
                conditions: Default::default(),
                cursor: None,
                limit: 30,
                known_placeholders: Vec::new(),
                stack_sets: false,
                ..Default::default()
            },
            true,
        )
        .unwrap();
    assert_eq!(
        page.total, 0,
        "all-known-provider Adult veto is the reference boundary"
    );
    let task = receipt(&mut device, &target.info().id, vec![same]);
    let report = workspace
        .import_receipts(&mut device, &mut catalog, true)
        .unwrap()
        .into_iter()
        .find(|r| r.task_id == task)
        .unwrap()
        .report
        .unwrap();
    let json = serde_json::to_string(&report).unwrap();
    assert!(
        !json.contains(&ti),
        "default receipt leaks a sealed duplicate image ID and exact merged count: {json}"
    );
    assert!(report.sealed_duplicates);
    assert!(report.private_summary);
    assert!(report.items.is_empty());
    assert!(!json.contains("sealed-file-name"));
    assert!(target.safe_mode());
}

#[test]
fn explicit_consent_uses_only_the_actual_completed_cross_library_duplicate_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let adult = device.create(&dir.path().join("adult"), "Adult").unwrap();
    let target = device.create(&dir.path().join("target"), "Target").unwrap();
    let same = png(dir.path(), "same.png", 45);
    let unrelated = png(dir.path(), "unrelated.png", 75);
    let ai = import_one(&adult, &same);
    let other = import_one(&adult, &unrelated);
    adult
        .edit(
            &[ai, other],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let task = receipt(&mut device, &target.info().id, vec![same]);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let session = workspace
        .open_import_preview(&mut device, &mut catalog, &target.info().id, &task, true)
        .unwrap();
    assert_eq!(session.items.len(), 1);
    assert!(target.safe_mode());
    assert!(adult.safe_mode());
}

#[test]
fn mode_transition_and_library_switch_revoke_a_completed_but_unreleased_read() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let adult = device.create(&dir.path().join("adult"), "Adult").unwrap();
    let target = device.create(&dir.path().join("target"), "Target").unwrap();
    let file = png(dir.path(), "same.png", 91);
    let ai = import_one(&adult, &file);
    import_one(&target, &file);
    adult
        .edit(
            &[ai],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let task = receipt(&mut device, &target.info().id, vec![file]);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let session = workspace
        .open_import_preview(&mut device, &mut catalog, &target.info().id, &task, true)
        .unwrap();
    let resolved = workspace
        .prepare_import_preview(
            &mut device,
            &mut catalog,
            &session.id,
            &session.items[0],
            true,
            240,
        )
        .unwrap()
        .resolve()
        .unwrap();
    assert!(
        workspace
            .complete_import_preview(&mut device, &mut catalog, resolved, false)
            .is_err()
    );
    assert!(
        workspace
            .prepare_import_preview(
                &mut device,
                &mut catalog,
                &session.id,
                &session.items[0],
                true,
                240
            )
            .is_err(),
        "a mode transition must permanently revoke the earlier consent"
    );
    let next = workspace
        .open_import_preview(&mut device, &mut catalog, &target.info().id, &task, true)
        .unwrap();
    let resolved = workspace
        .prepare_import_preview(
            &mut device,
            &mut catalog,
            &next.id,
            &next.items[0],
            true,
            240,
        )
        .unwrap()
        .resolve()
        .unwrap();
    device.switch(&adult.info().id).unwrap();
    assert!(
        workspace
            .complete_import_preview(&mut device, &mut catalog, resolved, true)
            .is_err(),
        "switching library context must not release old decoded bytes"
    );
}

struct Fixture {
    dir: tempfile::TempDir,
    device: DeviceLibraries,
    catalog: TagCatalog,
    workspace: Workspace,
    adult: Option<Library>,
    target: std::sync::Arc<Library>,
    same: std::path::PathBuf,
    target_image: String,
    task: String,
}
impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let adult = Library::create(&dir.path().join("adult"), "Adult source").unwrap();
        device.add_registration(&adult.info().root).unwrap();
        let target = device
            .create(&dir.path().join("target"), "Unknown target")
            .unwrap();
        let same = png(dir.path(), "sealed-duplicate.png", 111);
        let ai = import_one(&adult, &same);
        let target_image = import_one(&target, &same);
        adult
            .edit(
                &[ai],
                &[ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                }],
            )
            .unwrap();
        let task = receipt(&mut device, &target.info().id, vec![same.clone()]);
        Self {
            catalog: TagCatalog::open(&app).unwrap(),
            workspace: Workspace::open(&app).unwrap(),
            dir,
            device,
            adult: Some(adult),
            target,
            same,
            target_image,
            task,
        }
    }
    fn open(&mut self) -> kinshoko_core::workspace::ImportPreviewSession {
        self.workspace
            .open_import_preview(
                &mut self.device,
                &mut self.catalog,
                &self.target.info().id,
                &self.task,
                true,
            )
            .unwrap()
    }
    fn resolve(
        &mut self,
        session: &kinshoko_core::workspace::ImportPreviewSession,
    ) -> kinshoko_core::workspace::ResolvedImportPreview {
        self.workspace
            .prepare_import_preview(
                &mut self.device,
                &mut self.catalog,
                &session.id,
                &session.items[0],
                true,
                240,
            )
            .unwrap()
            .resolve()
            .unwrap()
    }
}

#[path = "support/eagle.rs"]
mod eagle;
#[test]
fn eagle_refreshed_successes_do_not_leak_a_sealed_only_total() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let fixture = eagle::build(&dir.path().join("source.library"), "4.0.0", 1);
    let mut device = DeviceLibraries::open(&app).unwrap();
    let adult = device.create(&dir.path().join("adult"), "Adult").unwrap();
    let target = device.create(&dir.path().join("target"), "Target").unwrap();
    let ai = import_one(&adult, &fixture.original(0));
    adult
        .edit(
            &[ai],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    receipt(&mut device, &target.info().id, vec![fixture.root.clone()]);
    let second = receipt(&mut device, &target.info().id, vec![fixture.root]);
    let raw = device.import_task(&second).unwrap().report.unwrap();
    assert!(matches!(
        raw.items[0].outcome,
        kinshoko_core::library::ImportOutcome::Refreshed { .. }
    ));
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let report = workspace
        .import_receipts(&mut device, &mut catalog, true)
        .unwrap()
        .into_iter()
        .find(|r| r.task_id == second)
        .unwrap()
        .report
        .unwrap();
    assert!(report.sealed_duplicates && report.private_summary && report.items.is_empty());
    let json = serde_json::to_string(&report).unwrap();
    assert!(!json.contains("refreshed") && !json.contains("imageId") && !json.contains("图0000"));
}

#[test]
fn completed_progress_minus_failures_cannot_reveal_the_sealed_success_count() {
    let mut f = Fixture::new();
    let missing = f.same.parent().unwrap().join("actual-missing-file.png");
    let task = receipt(
        &mut f.device,
        &f.target.info().id,
        vec![f.same.clone(), missing],
    );
    let raw = f.device.import_task(&task).unwrap();
    assert_eq!(
        (raw.progress.done, raw.progress.total),
        (2, 2),
        "the real task owner retains normal processing progress"
    );
    let projected = f
        .workspace
        .import_receipts(&mut f.device, &mut f.catalog, true)
        .unwrap()
        .into_iter()
        .find(|r| r.task_id == task)
        .unwrap();
    assert!(projected.report.as_ref().unwrap().sealed_duplicates);
    assert_eq!(
        projected.report.as_ref().unwrap().items.len(),
        1,
        "real retry failure remains available"
    );
    assert_eq!(
        (projected.progress.done, projected.progress.total),
        (0, 0),
        "completed progress minus the public failure must not reveal one sealed success"
    );
}

#[test]
fn closing_after_the_first_published_chunk_stops_remaining_content() {
    let mut f = Fixture::new();
    let session = f.open();
    let resolved = f.resolve(&session);
    let content = f
        .workspace
        .complete_import_preview(&mut f.device, &mut f.catalog, resolved, true)
        .unwrap();
    let mut published = Vec::new();
    let offset = f
        .device
        .commit_import_preview_chunk(&content, 0, 1, true, |bytes| {
            published.extend_from_slice(bytes);
            Ok(())
        })
        .unwrap();
    assert_eq!(
        published,
        [137],
        "the actual PNG's first byte is published while consent is current"
    );
    f.device.close_import_preview(Some(&session.id));
    let next = f
        .device
        .commit_import_preview_chunk(&content, offset, 1023, true, |bytes| {
            published.extend_from_slice(bytes);
            Ok(())
        });
    assert!(
        next.is_err(),
        "close must reject the remaining real original bytes before they are published"
    );
    assert_eq!(
        published,
        [137],
        "no late remainder or completion marker may follow close"
    );
}

#[test]
fn streamed_content_is_revoked_by_new_consent_library_mode_and_source_changes() {
    for boundary in [
        "new consent",
        "library switch",
        "mode generation",
        "source edit",
    ] {
        let mut f = Fixture::new();
        let session = f.open();
        let resolved = f.resolve(&session);
        let content = f
            .workspace
            .complete_import_preview(&mut f.device, &mut f.catalog, resolved, true)
            .unwrap();
        let mut published = Vec::new();
        let offset = f
            .device
            .commit_import_preview_chunk(&content, 0, 1, true, |bytes| {
                published.extend_from_slice(bytes);
                Ok(())
            })
            .unwrap();
        match boundary {
            "new consent" => {
                f.open();
            }
            "library switch" => {
                f.device
                    .switch(&f.adult.as_ref().unwrap().info().id)
                    .unwrap();
            }
            "mode generation" => {
                assert!(
                    f.device
                        .commit_import_preview_chunk(&content, offset, 1, false, |_| Ok(()))
                        .is_err()
                );
            }
            "source edit" => {
                f.target
                    .edit(std::slice::from_ref(&f.target_image), &[ImageEdit::Delete])
                    .unwrap();
            }
            _ => unreachable!(),
        }
        assert!(
            f.device
                .commit_import_preview_chunk(&content, offset, 1023, true, |bytes| {
                    published.extend_from_slice(bytes);
                    Ok(())
                })
                .is_err(),
            "{boundary} must stop a partial stream"
        );
        assert!(
            f.device
                .commit_import_preview_chunk(&content, content.bytes().len(), 1023, true, |_| {
                    published.push(0);
                    Ok(())
                })
                .is_err(),
            "{boundary} must also reject a late completion marker"
        );
        assert_eq!(
            published,
            [137],
            "{boundary} must not publish a remainder or complete image"
        );
        assert!(
            f.target.safe_mode(),
            "scoped preview must not turn off the provider mode"
        );
    }
}

#[path = "import_preview_revocation.rs"]
mod revocation;

#[test]
fn repeated_polls_preserve_visible_rows_and_reproject_cross_library_trash() {
    let mut f = Fixture::new();
    let paths: Vec<_> = (0..32)
        .map(|i| png(f.dir.path(), &format!("batch-{i}.png"), i))
        .collect();
    let task = receipt(&mut f.device, &f.target.info().id, paths.clone());
    let raw = f.device.import_task(&task).unwrap();
    let poll = |f: &mut Fixture, safe| {
        f.workspace
            .import_receipts(&mut f.device, &mut f.catalog, safe)
            .unwrap()
            .into_iter()
            .find(|r| r.task_id == task)
            .unwrap()
    };
    let single = |f: &mut Fixture, safe| {
        f.workspace
            .import_receipt(&mut f.device, &mut f.catalog, safe, &task)
            .unwrap()
            .unwrap()
    };
    let expected = serde_json::to_value(&raw).unwrap();
    assert_eq!(
        serde_json::to_value(single(&mut f, true)).unwrap(),
        expected
    );
    for _ in 0..2 {
        assert_eq!(serde_json::to_value(poll(&mut f, true)).unwrap(), expected);
    }

    let adult = f.adult.as_ref().unwrap();
    let id = import_one(adult, &paths[0]);
    adult
        .edit(
            &[id],
            &[
                ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                },
                ImageEdit::Delete,
            ],
        )
        .unwrap();
    let projected = poll(&mut f, true);
    assert_eq!(
        serde_json::to_value(single(&mut f, true)).unwrap(),
        serde_json::to_value(&projected).unwrap()
    );
    let report = projected.report.unwrap();
    assert!(report.private_summary && report.sealed_duplicates && report.items.is_empty());
    assert!(!report.trash_duplicates);
    assert_eq!(serde_json::to_value(poll(&mut f, false)).unwrap(), expected);
    assert_eq!(
        serde_json::to_value(single(&mut f, false)).unwrap(),
        expected
    );
}

#[test]
fn receipt_and_preview_scan_budget_excludes_full_inventory_and_batch_reads() {
    // Structural budget independent of filesystem speed and CI load. Count full scans,
    // including the receipt clone hidden behind import_task, on the per-image path.
    let source: String = include_str!("../src/workspace/import_preview.rs")
        .split_whitespace()
        .collect();
    assert_eq!(source.matches(".images.iter()").count(), 0);
    let reads = source.split_once("fnvalidate_import_preview(").unwrap().1;
    for scan in [
        ".import_task(",
        ".entries.values()",
        ".entries.iter()",
        ".provider_snapshot(",
    ] {
        assert_eq!(reads.matches(scan).count(), 0, "per-image scan: {scan}");
    }
}
