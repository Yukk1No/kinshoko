//! Thin adapter for application groups. No active library is required or mutated.
//! 命令拒绝在应用壳投影（#870）；新建与撤销仍经 core 包装的会话入口，在边界转一次。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::tag_catalog::{CatalogGroupEdit, CatalogGroupView, DeletedCatalogGroup};

#[tauri::command]
pub(super) async fn shared_tag_groups<R: Runtime>(
    app: AppHandle<R>,
    lang: String,
    safe_mode: bool,
) -> Result<Vec<CatalogGroupView>, CommandError> {
    verbs::lens(
        app,
        safe_mode,
        Hold::Stable,
        move |workspace, device, catalog| {
            workspace.shared_tag_groups(device, catalog, &lang, safe_mode)
        },
    )
    .await
}

#[tauri::command]
pub(super) async fn create_shared_tag_group<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    namespace: Option<TagNamespace>,
) -> Result<String, CommandError> {
    blocking::command(move || {
        let mut created = None;
        let outcome = app.state::<LibraryState>().session.with_current_lens(
            kinshoko_core::CommandError::from,
            |workspace, device, catalog, safe| {
                // Existing source groups enroll before a new group is appended.
                workspace.status(device, catalog, safe)?;
                let id = catalog.create_group(&name, namespace)?;
                created = Some(id.clone());
                Ok(id)
            },
        );
        let id = match outcome {
            Ok(id) => id,
            Err(error) if error.kind == ErrorKind::LensChanged => {
                let Some(id) = created else {
                    return Err(error.into());
                };
                id
            }
            Err(error) => return Err(error.into()),
        };
        publish(&app, AppNotice::TagGroupsChanged);
        Ok(id)
    })
    .await
}

#[tauri::command]
pub(super) async fn edit_shared_tag_group<R: Runtime>(
    app: AppHandle<R>,
    edit: CatalogGroupEdit,
    safe_mode: bool,
) -> Result<(), CommandError> {
    blocking::command(move || {
        let mut committed = false;
        let outcome = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Confirmed,
            Location::caller(),
            |workspace, device, catalog| {
                workspace.edit_group(device, catalog, &edit, safe_mode)?;
                committed = true;
                Ok(())
            },
        );
        if committed {
            publish(&app, AppNotice::TagGroupsChanged);
        }
        outcome?;
        Ok(())
    })
    .await
}

/// 删除分组（#479）：不先确认，返回删掉的内容，界面留着它给“撤销”用（[`restore_shared_tag_group`]）。
#[tauri::command]
pub(super) async fn delete_shared_tag_group<R: Runtime>(
    app: AppHandle<R>,
    group_id: String,
    safe_mode: bool,
) -> Result<DeletedCatalogGroup, CommandError> {
    blocking::command(move || {
        // 删除一提交就把快照交回界面：这之后即使安全模式变了也不再报错，否则撤销就丢了。
        let deleted = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Read,
            Location::caller(),
            |_, _, catalog| catalog.delete_group(&group_id),
        )?;
        publish(&app, AppNotice::TagGroupsChanged);
        Ok(deleted)
    })
    .await
}

/// 撤销删除分组：把 [`delete_shared_tag_group`] 返回的内容原样放回全局目录。
#[tauri::command]
pub(super) async fn restore_shared_tag_group<R: Runtime>(
    app: AppHandle<R>,
    deleted: DeletedCatalogGroup,
) -> Result<(), CommandError> {
    blocking::command(move || {
        // 撤销只放回配置，不看哪种显示范围；提示出现后安全模式变了也照样能撤销。
        app.state::<LibraryState>()
            .session
            .with_catalog(|catalog| catalog.restore_group(deleted))?;
        publish(&app, AppNotice::TagGroupsChanged);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    //! 全局标签分组的命令失败时送到界面的错误代码、运行日志的原文与分组通知（#870）。

    use serde_json::{Value, json};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;
    use crate::app_notice::AppNotices;

    #[derive(Default)]
    struct Changes(Mutex<usize>);

    fn count_changes(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        if matches!(notice, AppNotice::TagGroupsChanged) {
            *lock(&app.state::<Changes>().0) += 1;
        }
    }

    /// 错误送到界面的 JSON 与写进运行日志的原文。
    fn rejected<E: serde::Serialize + std::fmt::Display>(error: &E) -> (Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    struct Fixture {
        app: tauri::App<MockRuntime>,
        _dir: tempfile::TempDir,
    }

    /// 设置里安全模式关着。
    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
            ))
            .manage(Changes::default())
            .manage(AppNotices::<MockRuntime>::new(vec![count_changes]))
            .build(mock_context(noop_assets()))
            .unwrap();
        Fixture { app, _dir: dir }
    }

    impl Fixture {
        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn changes(&self) -> usize {
            *lock(&self.app.state::<Changes>().0)
        }
    }

    fn run<T>(command: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(command)
    }

    fn lens_changed() -> (Value, String) {
        (
            json!({ "code": "lensChanged" }),
            "安全模式刚切换过，请重新查找".to_owned(),
        )
    }

    fn unknown_group() -> (Value, String) {
        (
            json!({ "code": "catalogUnknownGroup" }),
            CatalogError::UnknownGroup.to_string(),
        )
    }

    /// 新建与改动分组：失败不发通知，写成后发一次。
    #[test]
    fn group_edits_announce_only_a_write() {
        let fixture = fixture();
        let error = run(create_shared_tag_group(fixture.handle(), " ".into(), None)).unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "catalogInvalidName" }),
                CatalogError::InvalidName.to_string()
            )
        );
        let error = run(edit_shared_tag_group(
            fixture.handle(),
            CatalogGroupEdit::Rename {
                group_id: "nope".into(),
                name: "Eyes".into(),
            },
            false,
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), unknown_group());
        let error = run(delete_shared_tag_group(
            fixture.handle(),
            "nope".into(),
            false,
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), unknown_group());
        assert_eq!(fixture.changes(), 0);

        let id = run(create_shared_tag_group(
            fixture.handle(),
            "Eyes".into(),
            None,
        ))
        .unwrap();
        assert_eq!(fixture.changes(), 1);
        run(edit_shared_tag_group(
            fixture.handle(),
            CatalogGroupEdit::Rename {
                group_id: id.clone(),
                name: "Hair".into(),
            },
            false,
        ))
        .unwrap();
        assert_eq!(fixture.changes(), 2);
        let deleted = run(delete_shared_tag_group(fixture.handle(), id, false)).unwrap();
        assert_eq!(fixture.changes(), 3);
        run(restore_shared_tag_group(fixture.handle(), deleted)).unwrap();
        assert_eq!(fixture.changes(), 4);
    }

    /// 界面按另一种安全模式发来的读取与改动：报视角失效，改动不写、不发通知。
    #[test]
    fn a_request_under_another_safe_mode_is_rejected() {
        let fixture = fixture();
        let id = run(create_shared_tag_group(
            fixture.handle(),
            "Eyes".into(),
            None,
        ))
        .unwrap();
        let changes = fixture.changes();
        let error = run(shared_tag_groups(fixture.handle(), "zh-CN".into(), true)).unwrap_err();
        assert_eq!(rejected(&error), lens_changed());
        let error = run(edit_shared_tag_group(
            fixture.handle(),
            CatalogGroupEdit::Rename {
                group_id: id.clone(),
                name: "Hair".into(),
            },
            true,
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), lens_changed());
        let error = run(delete_shared_tag_group(fixture.handle(), id, true)).unwrap_err();
        assert_eq!(rejected(&error), lens_changed());
        assert_eq!(fixture.changes(), changes);
        let groups = run(shared_tag_groups(fixture.handle(), "zh-CN".into(), false)).unwrap();
        assert!(groups.iter().any(|group| group.name == "Eyes"));
    }
}
