//! The selected aggregate source is a complete identity, independent of active browsing.
//! 来源核对在会话的 `Hold::Commit` 里做；失败投影一次，成为应用壳的命令拒绝（#836）。

use std::panic::Location;

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::desktop::ScreenRect;
use kinshoko_core::library::FolderMove;
use kinshoko_core::reference_groups::GroupAddReceipt;
use kinshoko_core::session::VisibilityPermit;
use kinshoko_core::workspace::{WorkspaceSourceTarget, group_sources};

/// 跨图库的多份来源一次整理（#290）：按图库分组，每个图库只切一次可写句柄、调一次整理；
/// 一个图库失败不影响其他图库。返回没有完成的图库与原因，全部完成时为空。
#[tauri::command]
pub(super) async fn workspace_edit_sources<R: Runtime>(
    app: AppHandle<R>,
    targets: Vec<WorkspaceSourceTarget>,
    safe_mode: bool,
    edits: Vec<ImageEdit>,
) -> Result<Vec<LibraryBatchFailure<CommandError>>, CommandError> {
    blocking::command(move || {
        let results = each_library(group_sources(&targets), |batch| {
            let writer = writable(&app, &batch.library_id)?;
            app.state::<LibraryState>()
                .session
                .with_lens_at(safe_mode, Hold::Commit, Location::caller(), |w, d, c| {
                    w.write_sources_with(
                        d,
                        c,
                        &batch.targets,
                        safe_mode,
                        &writer,
                        |library, ids| library.edit_batch(ids, &edits),
                    )
                })
                .map_err(CommandError::from)
        });
        if results.iter().any(|(_, result)| result.is_ok()) {
            app.state::<LibraryState>().search().invalidate();
            publish(&app, AppNotice::LibraryWriteCommitted);
        }
        Ok(results
            .into_iter()
            .filter_map(|(batch, result)| {
                result.err().map(|error| LibraryBatchFailure {
                    library_id: batch.library_id,
                    error,
                })
            })
            .collect())
    })
    .await
}

/// 把同一个图库的多份来源放进文件夹 `folder_id`，并离开画师正看着的那一支 `from`（空时只加入）。
/// 全部做成才提交，返回归属变了的图，交给 `workspace_undo_move_to_folder` 撤销。
#[tauri::command]
pub(super) async fn workspace_move_to_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    targets: Vec<WorkspaceSourceTarget>,
    safe_mode: bool,
    folder_id: String,
    from: Option<String>,
) -> Result<Vec<FolderMove>, CommandError> {
    blocking::command(move || {
        let writer = writable(&app, &library_id)?;
        let moves = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Commit,
            Location::caller(),
            |w, d, c| {
                w.write_sources_with(d, c, &targets, safe_mode, &writer, |library, ids| {
                    library.move_to_folder(ids, &folder_id, from.as_deref())
                })
            },
        )?;
        publish_folder_change(&app, !moves.is_empty());
        Ok(moves)
    })
    .await
}

/// 撤销 `workspace_move_to_folder`：只放回来源核对过的那些图，一起成功才提交。
#[tauri::command]
pub(super) async fn workspace_undo_move_to_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    targets: Vec<WorkspaceSourceTarget>,
    safe_mode: bool,
    moves: Vec<FolderMove>,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let writer = writable(&app, &library_id)?;
        let changed = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Commit,
            Location::caller(),
            |w, d, c| {
                w.write_sources_with(d, c, &targets, safe_mode, &writer, |library, ids| {
                    // 来源和回执一一对应，不能只撤销其中一部分却报告整批成功。
                    if !ids.iter().eq(moves.iter().map(|moved| &moved.image_id)) {
                        return Err(kinshoko_core::library::Error::SourceChanged);
                    }
                    library.undo_folder_move_with_changes(moves)
                })
            },
        )?;
        publish_folder_change(&app, changed);
        Ok(())
    })
    .await
}

fn publish_folder_change<R: Runtime>(app: &AppHandle<R>, changed: bool) {
    if changed {
        app.state::<LibraryState>().search().invalidate();
        publish(app, AppNotice::LibraryWriteCommitted);
    }
}

/// 图库墙“加入参考组”：把这张图加进参考组 `group_id`。那个参考组正摆在桌面上时钉到桌面上。
#[tauri::command]
pub(super) async fn workspace_source_group<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    target: WorkspaceSourceTarget,
    safe_mode: bool,
    group_id: String,
    shown: Option<kinshoko_core::desktop::ScreenRect>,
) -> Result<kinshoko_core::reference_groups::ReferenceGroup, CommandError> {
    // 摆在桌面上的那个参考组：图钉在右键处（`shown`，相对窗口客户区的物理像素），与“钉住”相同。
    let centre = shown.and_then(|s| {
        let origin = window.inner_position().ok()?;
        Some((
            origin.x + s.x + (s.width / 2) as i32,
            origin.y + s.y + (s.height / 2) as i32,
        ))
    });
    blocking::command(move || join_group(&app, &target, safe_mode, &group_id, centre)).await
}

#[tauri::command]
pub(super) async fn workspace_source_group_batch<R: Runtime>(
    app: AppHandle<R>,
    window: tauri::Window<R>,
    targets: Vec<WorkspaceSourceTarget>,
    safe_mode: bool,
    group_id: String,
    shown: Vec<ScreenRect>,
) -> Result<GroupAddReceipt, CommandError> {
    let origin = if shown.is_empty() {
        None
    } else {
        let position = window.inner_position().map_err(CommandError::system)?;
        Some((position.x, position.y))
    };
    blocking::command(move || join_group_chunk(&app, targets, safe_mode, &group_id, shown, origin))
        .await
}

fn join_group_chunk<R: Runtime>(
    app: &AppHandle<R>,
    targets: Vec<WorkspaceSourceTarget>,
    safe: bool,
    group_id: &str,
    shown: Vec<ScreenRect>,
    origin: Option<(i32, i32)>,
) -> Result<GroupAddReceipt, CommandError> {
    let state = app.state::<LibraryState>();
    let session = &state.session;
    let grant = session
        .grant_expecting(safe)
        .map_err(WorkspaceLensError::from)?;
    let _transition = session.transition();
    VisibilityPermit::commit_grant(
        session,
        &grant,
        |e| CommandError::from(WorkspaceLensError::from(e)),
        |_| {
            let (pins, centres, failures) = session.with_workspace_resources(|w, d, c| {
                let mut failures = Vec::<LibraryBatchFailure<_>>::new();
                let mut pins = Vec::new();
                let mut centres = Vec::new();
                for (i, result) in w.source_references(d, c, &targets, safe) {
                    match result {
                        Ok(pin) => {
                            pins.push(pin);
                            centres.push(origin.zip(shown.get(i)).map(|((x, y), r)| {
                                (
                                    x + r.x + (r.width / 2) as i32,
                                    y + r.y + (r.height / 2) as i32,
                                )
                            }));
                        }
                        Err(error) => failures.push(LibraryBatchFailure {
                            library_id: targets[i].library_id.clone(),
                            error,
                        }),
                    }
                }
                Ok((pins, centres, failures))
            })?;
            let added = pins.len();
            if added > 0 {
                crate::desktop::add_reference_batch(app, group_id, pins, centres)
                    .ok_or_else(groups_not_ready)??;
            }
            Ok(GroupAddReceipt { added, failures })
        },
    )
}

/// 来源在视角里核对完、放开锁之后，才改参考组与桌面。
fn join_group<R: Runtime>(
    app: &AppHandle<R>,
    target: &WorkspaceSourceTarget,
    safe_mode: bool,
    group_id: &str,
    centre: Option<(i32, i32)>,
) -> Result<kinshoko_core::reference_groups::ReferenceGroup, CommandError> {
    let pin = app.state::<LibraryState>().session.with_lens_at(
        safe_mode,
        Hold::Commit,
        Location::caller(),
        |w, d, c| w.source_reference(d, c, target, safe_mode),
    )?;
    let group = crate::desktop::add_to_reference_group(app, group_id, pin, centre)
        .ok_or_else(groups_not_ready)??;
    Ok(group)
}

#[cfg(test)]
mod tests {
    //! 来源整理与“加入参考组”失败时的错误代码、原文与写入通知（#859）。

    use std::panic::Location;
    use std::path::PathBuf;

    use kinshoko_core::library::Error as LibraryError;
    use kinshoko_core::workspace::WorkspaceQuery;
    use serde_json::json;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;
    use crate::app_notice::AppNotices;

    #[derive(Default)]
    struct Writes(Mutex<usize>);

    fn count_writes(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        if matches!(notice, AppNotice::LibraryWriteCommitted) {
            *lock(&app.state::<Writes>().0) += 1;
        }
    }

    /// 错误送到界面的 JSON 与写进运行日志的原文。
    fn rejected<E: serde::Serialize + std::fmt::Display>(error: &E) -> (serde_json::Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    struct Fixture {
        app: tauri::App<MockRuntime>,
        /// A、B 两个已登记的资料库各一张不同的图，A 是活动资料库。
        sources: [WorkspaceSourceTarget; 2],
        originals: [PathBuf; 2],
        _dir: tempfile::TempDir,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(true),
            ))
            .manage(Writes::default())
            .manage(AppNotices::<MockRuntime>::new(vec![count_writes]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let session = &app.state::<LibraryState>().inner().session;
        let mut imported = Vec::new();
        for (name, shade) in [("A", 10u8), ("B", 200u8)] {
            let root = dir.path().join(name);
            let library = if name == "A" {
                session
                    .with_libraries(|device| device.create(&root, name))
                    .unwrap()
            } else {
                let library = Arc::new(Library::create(&root, name).unwrap());
                session
                    .with_libraries(|device| device.add_registration(&root))
                    .unwrap();
                library
            };
            let png = dir.path().join(format!("{name}.png"));
            image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, 2, 3, 255]))
                .save(&png)
                .unwrap();
            let report = library.import(ImportSource { paths: vec![png] }).wait();
            let image_id = report.items[0].outcome.image_id().unwrap().to_string();
            let original = library.original_path(&image_id).unwrap();
            imported.push((library.info().id.clone(), image_id, original));
        }
        let cards = session
            .with_lens_at(true, Hold::Read, Location::caller(), |w, d, c| {
                w.browse(
                    d,
                    c,
                    &WorkspaceQuery {
                        scope: Default::default(),
                        conditions: Default::default(),
                        cursor: None,
                        limit: 10,
                        known_placeholders: Vec::new(),
                        stack_sets: false,
                        ..Default::default()
                    },
                    true,
                )
            })
            .unwrap()
            .cards;
        let target = |(library_id, image_id, _): &(String, String, PathBuf)| {
            let card = cards
                .iter()
                .find(|card| card.sources.iter().any(|s| &s.image_id == image_id))
                .unwrap();
            WorkspaceSourceTarget {
                library_id: library_id.clone(),
                image_id: image_id.clone(),
                content_id: card.id.clone(),
            }
        };
        Fixture {
            sources: [target(&imported[0]), target(&imported[1])],
            originals: [imported[0].2.clone(), imported[1].2.clone()],
            app,
            _dir: dir,
        }
    }

    #[test]
    fn group_chunk_reports_unavailable_libraries_without_opening_a_desk() {
        let f = fixture();
        for path in &f.originals {
            std::fs::remove_file(path).unwrap();
        }
        let receipt =
            join_group_chunk(&f.handle(), f.sources.to_vec(), true, "group", vec![], None).unwrap();
        assert_eq!(receipt.added, 0);
        assert_eq!(receipt.failures.len(), 2);
        for (failure, target) in receipt.failures.iter().zip(&f.sources) {
            assert_eq!(failure.library_id, target.library_id);
        }
    }

    impl Fixture {
        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn writes(&self) -> usize {
            *lock(&self.app.state::<Writes>().0)
        }

        fn note(&self, index: usize) -> Option<String> {
            let target = &self.sources[index];
            self.app
                .state::<LibraryState>()
                .session
                .with_libraries(|device| device.read(&target.library_id))
                .unwrap()
                .image(&target.image_id)
                .unwrap()
                .note
                .manual
        }

        fn edit(
            &self,
            targets: Vec<WorkspaceSourceTarget>,
            safe_mode: bool,
        ) -> Vec<LibraryBatchFailure<CommandError>> {
            tauri::async_runtime::block_on(workspace_edit_sources(
                self.handle(),
                targets,
                safe_mode,
                vec![ImageEdit::SetNote {
                    text: "note".into(),
                }],
            ))
            .unwrap()
        }

        fn group(
            &self,
            target: WorkspaceSourceTarget,
            safe_mode: bool,
        ) -> (serde_json::Value, String) {
            let error = join_group(&self.handle(), &target, safe_mode, "group", None).unwrap_err();
            rejected(&error)
        }
    }

    fn changed(target: &WorkspaceSourceTarget) -> WorkspaceSourceTarget {
        WorkspaceSourceTarget {
            content_id: "another-file".into(),
            ..target.clone()
        }
    }

    fn missing(target: &WorkspaceSourceTarget) -> WorkspaceSourceTarget {
        WorkspaceSourceTarget {
            library_id: "missing".into(),
            ..target.clone()
        }
    }

    /// 按资料库的失败：送到界面的 JSON 与运行日志的原文。
    fn listed(failures: &[LibraryBatchFailure<CommandError>]) -> Vec<(serde_json::Value, String)> {
        failures
            .iter()
            .map(|failure| {
                (
                    serde_json::to_value(failure).unwrap(),
                    failure.error.to_string(),
                )
            })
            .collect()
    }

    /// 一个资料库失败不影响另一个：失败的列进结果，写成的发一次写入通知。
    /// （只写活动资料库 A：测试里没有装配打标，不切换可写句柄。）
    #[test]
    fn a_failing_library_is_listed_and_the_written_one_is_announced_once() {
        let fixture = fixture();
        let [a, _] = fixture.sources.clone();
        let failures = fixture.edit(vec![a.clone(), missing(&a)], true);
        assert_eq!(
            listed(&failures),
            vec![(
                json!({ "libraryId": "missing", "error": { "code": "unknownLibrary" } }),
                DeviceLibraryError::UnknownLibrary.to_string()
            )]
        );
        assert_eq!(fixture.note(0).as_deref(), Some("note"));
        assert_eq!(fixture.writes(), 1);
    }

    /// 移到文件夹：写成时交回变了的归属并发一次写入通知；来源变了时整批不做，也不通知。
    #[test]
    fn moving_to_a_folder_reports_the_change_or_nothing_at_all() {
        let fixture = fixture();
        let [a, b] = fixture.sources.clone();
        let handle = fixture.handle();
        let library = writable(&handle, &a.library_id).unwrap();
        let folder = library.create_folder("folder", None).unwrap();
        let search = || {
            handle
                .state::<LibraryState>()
                .search()
                .search(&library, true)
                .unwrap()
        };
        let run = |target: WorkspaceSourceTarget| {
            tauri::async_runtime::block_on(workspace_move_to_folder(
                fixture.handle(),
                a.library_id.clone(),
                vec![target],
                true,
                folder.clone(),
                None,
            ))
        };
        let before = fixture.writes();
        let initial = search();
        for target in [changed(&a), b] {
            let error = run(target).unwrap_err();
            assert_eq!(rejected(&error).0, json!({ "code": "sourceChanged" }));
            assert_eq!(fixture.writes(), before);
            assert!(Arc::ptr_eq(&initial, &search()));
        }
        let moves = run(a.clone()).unwrap();
        assert_eq!(moves.len(), 1);
        assert_eq!(moves[0].image_id, a.image_id);
        assert_eq!(fixture.writes(), before + 1);

        let cached = search();
        assert!(!Arc::ptr_eq(&initial, &cached));
        assert_eq!(run(a.clone()).unwrap(), []);
        assert_eq!(
            (fixture.writes(), Arc::ptr_eq(&cached, &search())),
            (before + 1, true)
        );

        let mismatch = tauri::async_runtime::block_on(workspace_undo_move_to_folder(
            fixture.handle(),
            a.library_id.clone(),
            vec![a.clone()],
            true,
            Vec::new(),
        ))
        .unwrap_err();
        assert_eq!(rejected(&mismatch).0, json!({ "code": "sourceChanged" }));
        assert_eq!(fixture.writes(), before + 1);

        let undo = |target: WorkspaceSourceTarget| {
            tauri::async_runtime::block_on(workspace_undo_move_to_folder(
                fixture.handle(),
                a.library_id.clone(),
                vec![target],
                true,
                moves.clone(),
            ))
        };
        let error = undo(changed(&a)).unwrap_err();
        assert_eq!(rejected(&error).0, json!({ "code": "sourceChanged" }));
        assert_eq!(fixture.writes(), before + 1);
        assert!(Arc::ptr_eq(&cached, &search()));
        undo(a.clone()).unwrap();
        assert_eq!(fixture.writes(), before + 2);
        let restored = search();
        assert!(!Arc::ptr_eq(&cached, &restored));

        undo(a.clone()).unwrap();
        assert_eq!(
            (fixture.writes(), Arc::ptr_eq(&restored, &search())),
            (before + 2, true)
        );
    }

    /// 全部失败时不发写入通知；来源变了、视角失效和取不到可写句柄都按资料库列出，整条命令照常返回。
    #[test]
    fn when_every_library_fails_nothing_is_announced() {
        let fixture = fixture();
        let [a, _] = fixture.sources.clone();
        let failures = fixture.edit(vec![changed(&a), missing(&a)], true);
        assert_eq!(
            listed(&failures),
            vec![
                (
                    json!({ "libraryId": a.library_id, "error": { "code": "sourceChanged" } }),
                    LibraryError::SourceChanged.to_string()
                ),
                (
                    json!({ "libraryId": "missing", "error": { "code": "unknownLibrary" } }),
                    DeviceLibraryError::UnknownLibrary.to_string()
                ),
            ]
        );
        let failures = fixture.edit(vec![a.clone()], false);
        assert_eq!(
            listed(&failures),
            vec![(
                json!({ "libraryId": a.library_id, "error": { "code": "lensChanged" } }),
                LibraryError::LensChanged.to_string()
            )]
        );
        assert_eq!(fixture.note(0), None);
        assert_eq!(fixture.writes(), 0);
    }

    /// 加入参考组先在视角里核对来源，核对不过不碰参考组；核对过了，桌面还没装好时报参考组没准备好。
    #[test]
    fn joining_a_group_checks_the_source_before_the_desktop() {
        let fixture = fixture();
        let [a, b] = fixture.sources.clone();
        assert_eq!(
            fixture.group(changed(&a), true),
            (
                json!({ "code": "sourceChanged" }),
                LibraryError::SourceChanged.to_string()
            )
        );
        assert_eq!(
            fixture.group(a.clone(), false),
            (
                json!({ "code": "lensChanged" }),
                LibraryError::LensChanged.to_string()
            )
        );
        std::fs::remove_file(&fixture.originals[1]).unwrap();
        let (missing, _) = fixture.group(b, true);
        assert_eq!(missing, json!({ "code": "sourceOriginalMissing" }));
        assert_eq!(fixture.group(a, true), rejected(&groups_not_ready()));
        assert_eq!(
            rejected(&groups_not_ready()).0,
            json!({ "code": "referenceGroupsNotReady" })
        );
    }
}
