//! 编辑、永久删除与文件夹的命令。
//! 命令拒绝在应用壳投影（#869）。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::library::ReferenceGroupsCause;
use kinshoko_core::reference_groups::ReferenceGroups;

/// 整理这个资料库里的这些图（#425）：按需切换可写句柄、等导入收尾，再在锁里复核这些图此刻可见。
pub(super) fn write_visible<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    image_ids: &[String],
    action: impl FnOnce(&Library) -> Result<T, kinshoko_core::library::Error>,
) -> Result<T, CommandError> {
    let writer = writable(app, library_id)?;
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    state.session.with_visibility(|_| {
        let value = state.session.with_workspace_resources(|w, d, c| {
            w.write_visible_images(d, c, state.safe_mode(), &writer, image_ids, action)
        })?;
        state.search().invalidate();
        publish(app, AppNotice::LibraryWriteCommitted);
        Ok(value)
    })
}

/// Recheck every ID in the named library against the workspace before opening
/// the group store. Keep the visibility permit through token validation and use.
fn with_visible_trash<R: Runtime, T>(
    app: &AppHandle<R>,
    library_id: &str,
    ids: &[String],
    action: impl FnOnce(&Library, &ReferenceGroups) -> Result<T, kinshoko_core::library::Error>,
) -> Result<T, CommandError> {
    let writer = writable(app, library_id)?;
    let state = app.state::<LibraryState>();
    state.session.with_visibility(|_| {
        state
            .session
            .with_workspace_resources(|w, d, c| {
                w.write_visible_images(d, c, state.safe_mode(), &writer, ids, |library| {
                    crate::desktop::with_groups(app, |groups| action(library, groups)).transpose()
                })
            })?
            .ok_or_else(groups_not_ready)
    })
}

/// 一次批量整理若干张图，返回重新计算后的详情。
#[tauri::command]
pub(super) async fn edit<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
    edits: Vec<ImageEdit>,
) -> Result<Vec<ImageDetail>, CommandError> {
    blocking::command(move || {
        write_visible(&app, &library_id, &ids, |library| {
            library.edit(&ids, &edits)
        })
    })
    .await
}

/// 永久删除的预览（#67）：回收站里这些图会影响哪些参考组，以及执行时要交回的令牌。
/// 参考组读不懂时报错，不当作没用到。
#[tauri::command]
pub(super) async fn preview_permanent_delete<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
) -> Result<PermanentDeletePreview, CommandError> {
    blocking::command(move || {
        write_visible(&app, &library_id, &ids, |library| {
            crate::desktop::with_groups(&app, |groups| {
                library.preview_permanent_delete(&ids, groups)
            })
            .ok_or_else(|| {
                kinshoko_core::library::Error::reference_groups(ReferenceGroupsCause::NotReady)
            })?
        })
    })
    .await
}

/// 清空回收站的预览（#114）：这个图库回收站里看得见的全部图、受影响的参考组与令牌；
/// 确认后走 `permanent_delete`。
#[tauri::command]
pub(super) async fn preview_empty_trash<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<PermanentDeletePreview, CommandError> {
    blocking::command(move || {
        let library = writable(&app, &library_id)?;
        let state = app.state::<LibraryState>();
        state.session.with_visibility(|_| {
            state
                .session
                .with_workspace_resources(|w, d, c| {
                    crate::desktop::with_groups(&app, |groups| {
                        w.preview_empty_trash(d, c, state.safe_mode(), &library, groups)
                    })
                    .transpose()
                })?
                .ok_or_else(groups_not_ready)
        })
    })
    .await
}

/// 按预览的令牌永久删除回收站里的图。预览之后回收站、参考组或安全模式变了时被拒绝，
/// 界面重新预览。整个执行在参考组的锁里，期间参考组不会被改。
#[tauri::command]
pub(super) async fn permanent_delete<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    ids: Vec<String>,
    token: String,
) -> Result<(), CommandError> {
    blocking::command(move || {
        with_visible_trash(&app, &library_id, &ids, |library, groups| {
            library.permanent_delete(&ids, &token, groups)
        })?;
        publish(&app, AppNotice::ReferenceGroupsChanged);
        publish(&app, AppNotice::LibraryWriteCommitted);
        Ok(())
    })
    .await
}

/// 跨图库的永久删除预览（#112）：按图库分组，逐组按需切换可写句柄再预览；某个图库核对不了
/// （断连等）时只在它那一组带上原因，其他组照常返回。
#[tauri::command]
pub(super) async fn preview_permanent_delete_batch<R: Runtime>(
    app: AppHandle<R>,
    targets: Vec<LibraryTarget>,
) -> Result<Vec<LibraryDeletePreview<CommandError>>, CommandError> {
    blocking::command(move || {
        let previews = each_library(
            group_by_library(&targets),
            |batch| -> Result<_, CommandError> {
                with_visible_trash(
                    &app,
                    &batch.library_id,
                    &batch.image_ids,
                    |library, groups| library.preview_permanent_delete(&batch.image_ids, groups),
                )
            },
        );
        Ok(previews
            .into_iter()
            .map(|(batch, result)| match result {
                Ok(preview) => LibraryDeletePreview {
                    library_id: batch.library_id,
                    preview: Some(preview),
                    error: None,
                },
                Err(error) => LibraryDeletePreview {
                    library_id: batch.library_id,
                    preview: None,
                    error: Some(error),
                },
            })
            .collect())
    })
    .await
}

/// 按各图库的预览令牌逐组永久删除（#112）：每组按需切换可写句柄（等导入收尾），一组失败不影响
/// 其他组；返回没有完成的图库与原因，全部完成时为空。
#[tauri::command]
pub(super) async fn permanent_delete_batch<R: Runtime>(
    app: AppHandle<R>,
    groups: Vec<LibraryDeleteToken>,
) -> Result<Vec<LibraryBatchFailure<CommandError>>, CommandError> {
    blocking::command(move || {
        let results = each_library(groups, |group| -> Result<_, CommandError> {
            with_visible_trash(
                &app,
                &group.library_id,
                &group.image_ids,
                |library, usage| library.permanent_delete(&group.image_ids, &group.token, usage),
            )
        });
        if results.iter().any(|(_, result)| result.is_ok()) {
            publish(&app, AppNotice::ReferenceGroupsChanged);
            publish(&app, AppNotice::LibraryWriteCommitted);
        }
        Ok(results
            .into_iter()
            .filter_map(|(group, result)| {
                result.err().map(|error| LibraryBatchFailure {
                    library_id: group.library_id,
                    error,
                })
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub(super) async fn create_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    name: String,
    parent: Option<String>,
) -> Result<String, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.create_folder(&name, parent.as_deref())
    })
    .await
}

#[tauri::command]
pub(super) async fn rename_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    name: String,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.rename_folder(&folder_id, &name)
    })
    .await
}

/// 删除文件夹及其子文件夹（#114）：图片不删，没有其他文件夹的回到未归类。
/// 返回删掉的内容，界面留着它给“撤销”用（[`restore_folder`]）。
#[tauri::command]
pub(super) async fn delete_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
) -> Result<kinshoko_core::library::DeletedFolders, CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.delete_folder(&folder_id)
    })
    .await
}

/// 撤销删除文件夹（#478）：把 [`delete_folder`] 返回的内容原样放回。
#[tauri::command]
pub(super) async fn restore_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    deleted: kinshoko_core::library::DeletedFolders,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.restore_folder(deleted)
    })
    .await
}

#[tauri::command]
pub(super) async fn move_folder<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    folder_id: String,
    parent: Option<String>,
    position: u32,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.move_folder(&folder_id, parent.as_deref(), position)
    })
    .await
}

#[cfg(test)]
mod tests {
    //! 整理与永久删除失败时送到界面的错误代码、运行日志的原文与写入通知（#869）。
    //! 测试里没有装配桌面插件，参考组一律“还没准备好”；只写活动资料库 A，不切换可写句柄。

    use kinshoko_core::DeviceLibraryError;
    use serde_json::{Value, json};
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
    fn rejected<E: serde::Serialize + std::fmt::Display>(error: &E) -> (Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    struct Fixture {
        app: tauri::App<MockRuntime>,
        library_id: String,
        /// 第一张在回收站里，第二张没有。
        ids: [String; 2],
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
        let library = app
            .state::<LibraryState>()
            .session
            .with_libraries(|device| device.create(&dir.path().join("A"), "A"))
            .unwrap();
        let ids = [10u8, 200].map(|shade| {
            let png = dir.path().join(format!("{shade}.png"));
            image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, 2, 3, 255]))
                .save(&png)
                .unwrap();
            let report = library.import(ImportSource { paths: vec![png] }).wait();
            report.items[0].outcome.image_id().unwrap().to_string()
        });
        library.edit(&ids[..1], &[ImageEdit::Delete]).unwrap();
        Fixture {
            library_id: library.info().id.clone(),
            app,
            ids,
            _dir: dir,
        }
    }

    impl Fixture {
        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn writes(&self) -> usize {
            *lock(&self.app.state::<Writes>().0)
        }

        fn target(&self, library_id: &str) -> LibraryTarget {
            LibraryTarget {
                library_id: library_id.into(),
                image_id: self.ids[0].clone(),
            }
        }
    }

    fn run<T>(command: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(command)
    }

    fn not_ready() -> (Value, String) {
        (
            json!({ "code": "referenceGroupsNotReady" }),
            groups_not_ready().to_string(),
        )
    }

    fn unknown_library() -> (Value, String) {
        (
            json!({ "code": "unknownLibrary" }),
            DeviceLibraryError::UnknownLibrary.to_string(),
        )
    }

    fn note() -> Vec<ImageEdit> {
        vec![ImageEdit::SetNote {
            text: "note".into(),
        }]
    }

    /// 整理在锁里复核图此刻可见：看不见的图被拒绝、不发写入通知；写成后发一次。
    #[test]
    fn edit_checks_visibility_and_announces_only_a_write() {
        let fixture = fixture();
        let library_id = || fixture.library_id.clone();
        let error = run(edit(
            fixture.handle(),
            library_id(),
            vec!["nope".into()],
            note(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "unknownImage" }),
                kinshoko_core::library::Error::UnknownImage.to_string()
            )
        );
        let live = || vec![fixture.ids[1].clone()];
        let error = run(edit(fixture.handle(), "missing".into(), live(), note())).unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
        assert_eq!(fixture.writes(), 0);
        run(edit(fixture.handle(), library_id(), live(), note())).unwrap();
        assert_eq!(fixture.writes(), 1);
    }

    /// 参考组还没准备好：单张预览报“无法核对参考组”并附原因，清空回收站的预览与执行直接报没准备好；
    /// 都不发通知。
    #[test]
    fn deletion_waits_for_reference_groups() {
        let fixture = fixture();
        let library_id = || fixture.library_id.clone();
        let trashed = || vec![fixture.ids[0].clone()];
        let error = run(preview_permanent_delete(
            fixture.handle(),
            library_id(),
            trashed(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({
                    "code": "referenceGroupsUnchecked",
                    "cause": { "code": "referenceGroupsNotReady" }
                }),
                format!("无法核对参考组，未删除：{}", groups_not_ready())
            )
        );
        let error = run(preview_empty_trash(fixture.handle(), library_id())).unwrap_err();
        assert_eq!(rejected(&error), not_ready());
        let token = "token".to_owned();
        let error = run(permanent_delete(
            fixture.handle(),
            library_id(),
            trashed(),
            token,
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), not_ready());
        assert_eq!(fixture.writes(), 0);
    }

    #[test]
    fn empty_trash_preview_only_names_currently_visible_images_and_groups() {
        use kinshoko_core::desktop::{CaptureHistory, SavedPin};
        use kinshoko_core::library::ReferenceImage;
        use kinshoko_core::reference_groups::Desk;

        let fixture = fixture();
        let dir = fixture._dir.path();
        let state = fixture.app.state::<LibraryState>();
        let a = &fixture.library_id;
        let groups = ReferenceGroups::open(&dir.join("groups")).unwrap();
        let mut history = CaptureHistory::open(&dir.join("captures")).unwrap();
        let mut desk = Desk::open(dir, groups.clone(), &mut history).unwrap();
        let hidden = &fixture.ids[0];
        let visible = &fixture.ids[1];
        let image = ReferenceImage {
            id: hidden.clone(),
            width: 4,
            height: 4,
            sealed: false,
        };
        let pin = SavedPin::reference("sample", a, &image, None, Default::default()).unwrap();
        desk.pin(pin, &mut history).unwrap();
        desk.flush().unwrap();
        fixture.app.manage(crate::desktop::DesktopState::new(
            history,
            desk,
            groups.clone(),
        ));
        let writer = state
            .session
            .with_libraries(|device| device.switch(a))
            .unwrap();
        writer
            .edit(std::slice::from_ref(visible), &[ImageEdit::Delete])
            .unwrap();
        let preview = || run(preview_empty_trash(fixture.handle(), a.clone())).unwrap();
        let before = preview();
        assert_eq!(before.image_ids.len(), 2);
        assert_eq!(before.groups[0].image_ids, std::slice::from_ref(hidden));

        let other = state
            .session
            .with_libraries(|device| device.create(&dir.join("B"), "B"))
            .unwrap();
        let imported = other
            .import(ImportSource {
                paths: vec![dir.join("10.png")],
            })
            .wait();
        let copy = imported.items[0].outcome.image_id().unwrap().to_owned();
        other.set_safe_mode(false);
        other
            .edit(
                &[copy],
                &[ImageEdit::SetRating {
                    rating: kinshoko_core::library::ContentRating::Explicit,
                }],
            )
            .unwrap();
        // Keep the mock shell on A; this fixture does not install background tagging.
        state
            .session
            .with_libraries(|device| device.switch(a))
            .unwrap();
        let after = preview();
        assert_eq!(after.image_ids, std::slice::from_ref(visible));
        assert!(after.groups.is_empty());
        let expected = run(preview_permanent_delete(
            fixture.handle(),
            a.clone(),
            vec![visible.clone()],
        ))
        .unwrap();
        assert_eq!(after, expected);
    }

    #[test]
    fn deletion_rechecks_workspace_membership_after_a_preview() {
        let fixture = fixture();
        let state = fixture.app.state::<LibraryState>();
        let a = &fixture.library_id;
        let b = state
            .session
            .with_libraries(|device| device.create(&fixture._dir.path().join("B"), "B"))
            .unwrap();
        let imported = b
            .import(ImportSource {
                paths: vec![fixture._dir.path().join("10.png")],
            })
            .wait();
        let copy = imported.items[0].outcome.image_id().unwrap().to_owned();
        let writer = state
            .session
            .with_libraries(|device| device.switch(a))
            .unwrap();
        let ids = fixture.ids[..1].to_vec();
        let groups = ReferenceGroups::open(&fixture._dir.path().join("groups")).unwrap();
        let preview = writer.preview_permanent_delete(&ids, &groups).unwrap();
        b.set_safe_mode(false);
        b.edit(
            &[copy],
            &[ImageEdit::SetRating {
                rating: kinshoko_core::library::ContentRating::Explicit,
            }],
        )
        .unwrap();

        // The mock shell has no desktop group store. The final destructive
        // callback cannot run, even if a command reaches it by mistake.
        let single = run(permanent_delete(
            fixture.handle(),
            a.clone(),
            ids.clone(),
            preview.token.clone(),
        ))
        .unwrap_err();
        let previews = run(preview_permanent_delete_batch(
            fixture.handle(),
            vec![fixture.target(a)],
        ))
        .unwrap();
        let failures = run(permanent_delete_batch(
            fixture.handle(),
            vec![LibraryDeleteToken {
                library_id: a.clone(),
                image_ids: ids,
                token: preview.token,
            }],
        ))
        .unwrap();
        let codes = [
            rejected(&single).0,
            rejected(previews[0].error.as_ref().unwrap()).0,
            rejected(&failures[0].error).0,
        ];
        assert_eq!(
            codes,
            std::array::from_fn(|_| json!({ "code": "unknownImage" }))
        );
        assert_eq!(fixture.writes(), 0);
    }

    /// 跨资料库：每个资料库各报各的原因，整条命令照常返回；全部失败时不发通知。
    #[test]
    fn batches_list_each_library_and_announce_nothing_when_all_fail() {
        let fixture = fixture();
        let a = fixture.library_id.as_str();
        let targets = vec![fixture.target(a), fixture.target("missing")];
        let previews = run(preview_permanent_delete_batch(fixture.handle(), targets)).unwrap();
        let listed: Vec<_> = previews
            .iter()
            .map(|p| {
                (
                    serde_json::to_value(p).unwrap(),
                    p.error.as_ref().unwrap().to_string(),
                )
            })
            .collect();
        let expected = |library_id: &str, (code, text): (Value, String), preview: bool| {
            let mut wire = json!({ "libraryId": library_id, "error": code });
            if preview {
                wire["preview"] = Value::Null;
            }
            (wire, text)
        };
        assert_eq!(
            listed,
            vec![
                expected(a, not_ready(), true),
                expected("missing", unknown_library(), true),
            ]
        );
        let groups = [a, "missing"]
            .map(|library_id| LibraryDeleteToken {
                library_id: library_id.into(),
                image_ids: vec![fixture.ids[0].clone()],
                token: "token".into(),
            })
            .to_vec();
        let failures = run(permanent_delete_batch(fixture.handle(), groups)).unwrap();
        let listed: Vec<_> = failures
            .iter()
            .map(|f| (serde_json::to_value(f).unwrap(), f.error.to_string()))
            .collect();
        assert_eq!(
            listed,
            vec![
                expected(a, not_ready(), false),
                expected("missing", unknown_library(), false),
            ]
        );
        assert_eq!(fixture.writes(), 0);
    }

    /// “参考组还没有准备好”的原文在 core（单张预览的原因）与应用壳（直接拒绝）各有一份，逐字相同。
    #[test]
    fn not_ready_reads_the_same_in_core_and_shell() {
        assert_eq!(
            kinshoko_core::library::ReferenceGroupsCause::NotReady.to_string(),
            groups_not_ready().to_string()
        );
    }

    /// 文件夹命令：取不到可写句柄时报资料库的原因，资料库的拒绝照原样交出。
    #[test]
    fn folder_commands_keep_library_failures() {
        let fixture = fixture();
        let name = || "F".to_owned();
        let error = run(create_folder(
            fixture.handle(),
            "missing".into(),
            name(),
            None,
        ));
        assert_eq!(rejected(&error.unwrap_err()), unknown_library());
        let folder = "nope".to_owned();
        let library_id = fixture.library_id.clone();
        let error = run(rename_folder(fixture.handle(), library_id, folder, name()));
        assert_eq!(
            rejected(&error.unwrap_err()),
            (
                json!({ "code": "unknownFolder" }),
                kinshoko_core::library::Error::UnknownFolder.to_string()
            )
        );
    }
}
