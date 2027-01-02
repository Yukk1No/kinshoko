//! Save actions resolve one identity-checked provider under a short registry lock.
//! The returned Arc stays with the work; browsing never selects its destination.

use super::*;
use crate::command_error::CommandError;
use kinshoko_core::safe_mode::LensStale;
use kinshoko_core::session::VisibilityPermit;
use kinshoko_core::{DefinitionPublicationError, ImportTaskSnapshot, library::SaveDestination};

pub(super) fn fixed_library<R: Runtime>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
) -> Result<Arc<Library>, CommandError> {
    with_fixed_library(app, destination, Ok)
}

fn with_fixed_library<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    action: impl FnOnce(Arc<Library>) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    let library = with_libraries(&state, |device| device.write(&destination.library_id))?;
    library
        .validate_destination(destination)
        .map_err(CommandError::from)?;
    state.configure_library(&library);
    action(library)
}

/// 截图收藏换位置（#149）取一个资料库：在切换锁下短取登记表，交回按登记身份核对过的独立句柄。
/// 不在调用方的任何锁里调用。
pub fn library_for_move<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<Arc<Library>, CommandError> {
    fixed_library(
        app,
        &SaveDestination {
            library_id: library_id.to_owned(),
            folder_id: None,
        },
    )
}

/// 截图收藏固定一次目标（#149）：显式目标只核对，缺省按截图收藏的记忆与登记顺序解析。
/// 与 [`with_fixed_library`] 同样在切换锁下短取登记表，交回按身份核对过的独立句柄。
pub fn fixed_capture_destination<R: Runtime>(
    app: &AppHandle<R>,
    explicit: Option<&SaveDestination>,
) -> Result<kinshoko_core::FixedCaptureDestination, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    let fixed = with_libraries(&state, |device| device.capture_destination(explicit))?;
    state.configure_library(&fixed.library);
    Ok(fixed)
}

/// 在同一个安全模式代次里读这个资料库（#149 收藏回执的整份投影）：先记下代次，门外按登记身份
/// 取句柄（按此刻的设置配置视角）交给 `read`，再进可见性许可复核代次。中途提交过安全模式就整份
/// 重读；几次都没稳下来，或资料库此刻打不开，交给 `read` 的是 `None`（回执只给受保护的摘要）。
pub fn under_one_generation<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    read: impl Fn(Option<&Library>) -> T,
) -> T {
    let state = app.state::<LibraryState>();
    let unassigned = SaveDestination {
        library_id: library_id.to_owned(),
        folder_id: None,
    };
    for _ in 0..4 {
        let projected = VisibilityPermit::commit(
            &state.session,
            |_| {
                let library = fixed_library(app, &unassigned).ok();
                Ok::<_, LensStale>(read(library.as_deref()))
            },
            |_, value| Ok(value),
        );
        if let Ok(value) = projected {
            return value;
        }
    }
    read(None)
}

/// 收藏的内容已提交：发布它带来的定义并合并发出图库写入与截图历史失效通知。
/// 定义发布失败时内容仍在，通知照发，由调用方把定义发布失败作为警告公开。
pub fn publish_collected<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), CommandError> {
    publish_saved_with(app, library, AppNotice::CaptureCollectionCommitted)
}

/// 显式收藏成功后记下截图收藏的目标（#149）；按登记身份复核，库刚被取消登记时不记。
/// 返回写后的全部记忆。
pub fn remember_capture_destination<R: Runtime>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
) -> Result<kinshoko_core::SaveMemory, CommandError> {
    let state = app.state::<LibraryState>();
    with_libraries(&state, |device| {
        device.remember_capture_destination(destination)?;
        Ok(device.save_memory())
    })
}

/// 导入（文件、参考组包）到哪里：没给保存目标时是资料库的根；给了就必须属于这个资料库。
pub fn import_destination(
    library_id: String,
    destination: Option<SaveDestination>,
) -> Result<SaveDestination, CommandError> {
    let destination = destination.unwrap_or(SaveDestination {
        library_id: library_id.clone(),
        folder_id: None,
    });
    if destination.library_id != library_id {
        return Err(CommandError::new(
            ErrorKind::SaveTargetMismatch,
            "保存目标资料库与任务归属不一致",
        ));
    }
    Ok(destination)
}

/// A fixed owner is retained through content writes and optional definition publication.
fn save<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    publish_definitions: bool,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    let library = fixed_library(app, destination)?;
    let bound = library.for_destination(destination)?;
    let value = f(&bound)?;
    if publish_definitions {
        publish_saved(app, &library)?;
    } else {
        publish(app, AppNotice::LibraryWriteCommitted);
    }
    Ok(value)
}
pub fn with_destination<R: Runtime, T>(
    app: &AppHandle<R>,
    destination: &SaveDestination,
    f: impl FnOnce(&Library) -> Result<T, CommandError>,
) -> Result<T, CommandError> {
    save(app, destination, false, f)
}
pub(super) fn publish_saved<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), CommandError> {
    publish_saved_with(app, library, AppNotice::LibraryWriteCommitted)
}

fn publish_saved_with<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
    notice: AppNotice,
) -> Result<(), CommandError> {
    let publication = publish_definitions(app, library);
    // The content commit has already landed even if its definitions could not be saved.
    publish(app, notice);
    publication.map_err(|error| {
        let text = error.to_string();
        CommandError::new(error.into(), text)
    })
}

fn publish_definitions<R: Runtime>(
    app: &AppHandle<R>,
    library: &Library,
) -> Result<(), DefinitionPublicationError> {
    let state = app.state::<LibraryState>();
    library
        .validate_destination(&SaveDestination {
            library_id: library.info().id.clone(),
            folder_id: None,
        })
        .map_err(DefinitionPublicationError::Processed)?;
    // Same catalog lock and logged site as `session.with_catalog`, but the failure keeps its type.
    state
        .session
        .search()
        .with_catalog(|catalog| catalog.publish_library_definitions(library))
        .map_err(DefinitionPublicationError::Saved)
}
fn complete<R: Runtime>(
    app: &AppHandle<R>,
    owner: &str,
    id: &str,
    failure: Option<DefinitionPublicationError>,
) {
    let state = app.state::<LibraryState>();
    match with_libraries(&state, |device| {
        device.complete_import_publication(owner, id, failure)
    }) {
        Ok(true) => publish(app, AppNotice::LibraryWriteCommitted),
        Ok(false) => (),
        Err(error) => crate::run_log::error("无法记录原导入任务的收尾结果", error),
    }
}

fn wait_for_import(
    events: impl IntoIterator<Item = LibraryEvent>,
    id: &str,
    _input: Option<kinshoko_core::tagging::TaggingInput>,
) -> bool {
    events
        .into_iter()
        .any(|e| matches!(e, LibraryEvent::TaskFinished { task_id, .. } if task_id == id))
}

pub(super) fn begin<R: Runtime>(
    app: &AppHandle<R>,
    destination: SaveDestination,
    source: ImportSource,
    folders: Vec<ImportFolder>,
    options: ImportOptions,
) -> Result<String, CommandError> {
    let state = app.state::<LibraryState>();
    let input = crate::tagging::begin_input(app);
    let (library, events, id, palettes) = with_fixed_library(app, &destination, |library| {
        // Subscribe to the fixed writer before its task starts, under the same transition lock.
        let events = library.events();
        let (id, palettes) = state
            .session
            .start_import_with_palettes(destination.clone(), source, folders, options)
            .map_err(CommandError::from)?;
        Ok((library, events, id, palettes))
    })?;
    // Scanning can take seconds before the first TaskProgress. Register
    // before the owner can deliver even an immediately finished task.
    crate::onboarding::record(app, crate::onboarding::Action::ImportStarted(id.clone()));
    let (worker, task_id) = (app.clone(), id.clone());
    if let Err(error) = std::thread::Builder::new()
        .name("kinshoko-import-owner".into())
        .spawn(move || {
            worker
                .state::<LibraryState>()
                .session
                .cache_import_palettes(palettes);
            if wait_for_import(events, &task_id, input) {
                let failure = publish_definitions(&worker, &library).err();
                complete(&worker, &library.info().id, &task_id, failure);
                report_finished_import(&worker, &task_id);
            }
        })
    {
        // Content work has already started. Return its real ID and record the unavailable follow-up.
        complete(
            app,
            &destination.library_id,
            &id,
            Some(DefinitionPublicationError::NotStarted(error)),
        );
    }
    Ok(id)
}

// Only call on receipts projected for the current safety lens. The raw
// TaskFinished event is unsuitable even when every item succeeded.
fn guide_outcome(receipt: &ImportTaskSnapshot) -> Option<bool> {
    use kinshoko_core::library::ImportOutcome;
    if receipt.finishing {
        return None;
    }
    let report = receipt.report.as_ref()?;
    Some(
        !report.private_summary
            && report.items.iter().any(|item| {
                matches!(
                    item.outcome,
                    ImportOutcome::Imported { .. }
                        | ImportOutcome::NewVersion { .. }
                        | ImportOutcome::Merged { .. }
                        | ImportOutcome::Refreshed { .. }
                )
            }),
    )
}

// Main and its receipt poller may already be gone. TaskFinished can precede
// the worker's return by a scheduling turn. Retry outside all locks, then
// leave a stale lens or a still-processing task to the normal receipt reads.
fn report_finished_import<R: Runtime>(app: &AppHandle<R>, id: &str) {
    use crate::onboarding::{Action, awaits_import, record};
    let state = app.state::<LibraryState>();
    for delay in [0, 10, 50] {
        if !awaits_import(app, id) {
            return;
        }
        if delay > 0 {
            std::thread::sleep(std::time::Duration::from_millis(delay));
        }
        let receipt = state
            .session
            .with_current_lens(lens_changed, |w, d, c, safe| {
                w.import_receipt(d, c, safe, id)
            });
        if let Ok(Some(receipt)) = receipt
            && let Some(visible) = guide_outcome(&receipt)
        {
            record(app, Action::ImportFinished(id, visible));
            return;
        }
    }
}

#[tauri::command]
pub(super) async fn import_tasks<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ImportTaskSnapshot>, CommandError> {
    blocking::command(move || {
        let receipts = import_preview::receipts(&app)?;
        use crate::onboarding::{Action, awaits_import, record};
        for receipt in &receipts {
            if awaits_import(&app, &receipt.task_id)
                && let Some(visible) = guide_outcome(receipt)
            {
                record(&app, Action::ImportFinished(&receipt.task_id, visible));
            }
        }
        Ok(receipts)
    })
    .await
}
#[tauri::command]
pub(super) async fn dismiss_import<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    task_id: String,
) -> Result<(), crate::command_error::CommandError> {
    crate::blocking::command(move || {
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|permit| {
            permit.revoke_import_preview();
            state
                .session
                .with_libraries(|device| device.dismiss_import(&library_id, &task_id))
                .map_err(crate::command_error::CommandError::from)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::tests::command_fixture;

    #[test]
    fn import_input_ends_on_its_own_finish_or_disconnect() {
        let dir = tempfile::tempdir().unwrap();
        let (t, input) = crate::tagging::startup_fixture(dir.path());
        let open = || {
            t.snapshot()
                .feedback
                .unwrap()
                .wave
                .is_some_and(|w| w.input_open)
        };
        let events = ["other", "owner", "unexpected"].into_iter().map(|id| {
            assert_ne!(id, "unexpected");
            assert!(open());
            LibraryEvent::TaskFinished {
                library_id: "lib".into(),
                task_id: id.into(),
                report: kinshoko_core::library::ImportReport {
                    cancelled: true,
                    ..Default::default()
                },
            }
        });
        assert!(wait_for_import(events, "owner", Some(input)));
        assert!(!open());
        assert!(!wait_for_import([], "owner", Some(t.begin_input())));
        assert!(!open());
    }

    #[test]
    fn under_one_generation_restarts_the_whole_projection_after_a_mode_change() {
        use kinshoko_core::desktop::{
            CaptureCollectItem, CollectFacts, CollectedCapture, CollectedItem, PlaceLabelParts,
            ReceiptItem,
        };
        let fixture = command_fixture(false, &[1]);
        let app = fixture.handle();
        let state = app.state::<LibraryState>();
        let destination = SaveDestination {
            library_id: fixture.library_id.clone(),
            folder_id: None,
        };
        let items = ["first", "second"].map(|id| ReceiptItem {
            item: CollectedItem::Collected {
                capture_id: id.into(),
                collected: CollectedCapture {
                    library_id: fixture.library_id.clone(),
                    image_id: id.into(),
                },
                created: false,
                placement_id: id.into(),
            },
            ready: true,
        });
        let facts = CollectFacts::new(
            "batch".into(),
            destination,
            PlaceLabelParts::default(),
            items.into(),
        );
        let first_reads = std::cell::Cell::new(0);
        let read = |library: Option<&Library>| {
            facts.receipt(|image| {
                let on = library?.safe_mode();
                if image.image_id == "first" {
                    first_reads.set(first_reads.get() + 1);
                    if !on {
                        state
                            .session
                            .visibility()
                            .try_commit_safe_mode(|mode| mode.on = true, |_| Ok::<_, ()>(()))
                            .unwrap();
                    }
                    return (!on).then(Vec::new);
                }
                Some(Vec::new())
            })
        };
        let receipt = under_one_generation(&app, &fixture.library_id, read);
        assert!(receipt.private_summary);
        assert!(
            receipt
                .items
                .iter()
                .all(|item| matches!(item, CaptureCollectItem::Protected { .. }))
        );
        assert_eq!(first_reads.get(), 2);
    }

    #[test]
    fn publish_collected_deduplicates_capture_history_broadcast_and_wakes_workspace() {
        use crate::app_notice::AppNotices;
        use serde_json::{Value, json};
        use std::sync::mpsc;
        use tauri::Listener;
        use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
            ))
            .manage(AppNotices::<MockRuntime>::new(vec![
                crate::window_events::on_notice,
                crate::library::wake_on_notice,
            ]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();
        let library = app
            .state::<LibraryState>()
            .session
            .with_libraries(|device| device.create(&dir.path().join("A"), "A"))
            .unwrap();

        let (sender, receiver) = mpsc::channel();
        for name in ["state-changed", "capture-history"] {
            let sender = sender.clone();
            app.listen(name, move |event| {
                let value = serde_json::from_str::<Value>(event.payload()).unwrap();
                sender.send((name, value)).unwrap();
            });
        }

        let wake_before_collected = workspace_wake_count_for_test(app);
        publish_collected(app, &library).unwrap();
        assert_eq!(
            receiver.try_iter().collect::<Vec<_>>(),
            [
                ("state-changed", json!({"topics": ["capture-history"]})),
                ("capture-history", Value::Null),
            ],
        );
        assert!(workspace_wake_count_for_test(app) > wake_before_collected);

        let wake_before_saved = workspace_wake_count_for_test(app);
        publish_saved(app, &library).unwrap();
        assert_eq!(
            receiver.try_iter().collect::<Vec<_>>(),
            [("state-changed", json!({"topics": ["capture-history"]}))],
        );
        assert!(workspace_wake_count_for_test(app) > wake_before_saved);
    }

    #[test]
    fn a_real_import_completes_with_no_main_window_polling_receipts() {
        use crate::onboarding::read_guide_activity;
        use kinshoko_core::onboarding::activity::Activity;
        use std::time::{Duration, Instant};

        let fixture = command_fixture(true, &[1]);
        let app = fixture.handle();
        app.manage(std::sync::Mutex::new(Activity::default()));
        let png = fixture._dir.path().join("second.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([9, 3, 2, 255]))
            .save(&png)
            .unwrap();
        begin(
            &app,
            SaveDestination {
                library_id: fixture.library_id.clone(),
                folder_id: None,
            },
            ImportSource { paths: vec![png] },
            vec![],
            ImportOptions::default(),
        )
        .unwrap();
        let until = Instant::now() + Duration::from_secs(15);
        while read_guide_activity(app.clone()).importing {
            assert!(Instant::now() < until);
            std::thread::sleep(Duration::from_millis(10));
        }
        let facts = read_guide_activity(app);
        assert_eq!(facts.imports_finished, 1);
        assert!(facts.added);
    }

    #[test]
    fn the_guide_waits_for_a_projected_receipt_and_counts_only_available_content() {
        use kinshoko_core::library::{ImportItem, ImportOutcome, ImportReport};
        let mut receipt = ImportTaskSnapshot {
            task_id: "task".into(),
            destination: SaveDestination {
                library_id: "lib".into(),
                folder_id: None,
            },
            library_name: String::new(),
            folder_name: None,
            progress: Default::default(),
            report: None,
            finishing: false,
            warnings: vec![],
        };
        assert_eq!(guide_outcome(&receipt), None);
        let report = ImportReport {
            items: vec![ImportItem {
                path: "a".into(),
                outcome: ImportOutcome::Imported {
                    image_id: "a".into(),
                },
            }],
            ..Default::default()
        };
        receipt.report = Some(report.clone());
        receipt.finishing = true;
        assert_eq!(guide_outcome(&receipt), None);
        receipt.finishing = false;
        assert_eq!(guide_outcome(&receipt), Some(true));
        receipt.report = Some(report.without_content_details());
        assert_eq!(guide_outcome(&receipt), Some(false));
        receipt.report = Some(ImportReport {
            cancelled: true,
            ..Default::default()
        });
        assert_eq!(guide_outcome(&receipt), Some(false));
    }
}
