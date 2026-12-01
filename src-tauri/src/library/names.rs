//! Formal IPC adapter for shared tag-name actions.
//! 命令拒绝在应用壳投影（#871）；别名编辑读资料库和统一目录仍经 core 包装的会话入口，在边界转一次。

use super::*;
use crate::app_notice::VocabularyRevision;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::session::{Grant, WorkspaceLensError};
use kinshoko_core::tag_catalog::CatalogNameEdit;
use kinshoko_core::tag_catalog::CatalogTag;
use kinshoko_core::workspace::Workspace;

#[tauri::command]
pub(super) async fn tag_name_conflict_tags<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    tag_id: String,
) -> Result<Vec<CatalogTag>, CommandError> {
    let workspace = super::tag_commands::inspect_tag_catalog(app).await?;
    workspace
        .catalog
        .name_conflict_tags(&library_id, &tag_id)
        .map_err(|error| WorkspaceLensError::Catalog(error).into())
}

pub(super) fn refresh_labels<R: Runtime>(
    app: &AppHandle<R>,
    state: &LibraryState,
) -> Result<(), CommandError> {
    let revision = state
        .active()
        .ok()
        .map(|active| {
            active
                .vocabulary_revision()
                .map(|revision| VocabularyRevision {
                    library_id: active.info().id.clone(),
                    revision,
                })
        })
        .transpose();
    match revision {
        Ok(revision) => {
            publish(app, AppNotice::CatalogLabelsChanged(revision));
            Ok(())
        }
        Err(error) => {
            publish(app, AppNotice::CatalogLabelsChanged(None));
            Err(error.into())
        }
    }
}

pub(crate) fn refresh_search_on_notice<R: Runtime>(app: &AppHandle<R>, notice: &AppNotice) {
    if matches!(
        notice,
        AppNotice::CatalogLabelsChanged(_)
            | AppNotice::Library(
                LibraryEvent::VocabularyChanged { .. }
                    | LibraryEvent::ImagesChanged { .. }
                    | LibraryEvent::ListStale { .. }
                    | LibraryEvent::SafeModeChanged { .. }
            )
    ) {
        // Invalidate before the window adapter asks consumers to read again.
        app.state::<LibraryState>().search().invalidate();
    }
}

fn tag_names_safe_mode_changed() -> CommandError {
    CommandError::new(
        ErrorKind::TagNamesSafeModeChanged,
        "安全模式已变化，请重新读取标签名称",
    )
}

/// 改统一目录的名称，事后按开头记下的 `grant` 复核。改成之后不论视角是否失效都刷新名称；视角在这之间
/// 变过就报 `lapsed`，不把结果交回界面。改之前的失败直接报出，不刷新。
#[track_caller]
pub(super) fn write_names<R: Runtime, T>(
    app: &AppHandle<R>,
    grant: Grant,
    lapsed: fn() -> CommandError,
    write: impl FnOnce(
        &mut Workspace,
        &mut DeviceLibraries,
        &mut TagCatalog,
        bool,
    ) -> Result<T, CatalogError>,
) -> Result<T, CommandError> {
    let state = app.state::<LibraryState>();
    // 写入按此刻设置里的开关检查可见性，和读取一样；`grant` 只用来事后复核。
    let safe = state.session.safe_mode().lens().on();
    let written = state
        .session
        .with_workspace_resources(|workspace, libraries, catalog| {
            write(workspace, libraries, catalog, safe)
        })?;
    refresh_labels(app, &state)?;
    if !state.session.is_grant_current(&grant) {
        return Err(lapsed());
    }
    Ok(written)
}

#[tauri::command]
pub(super) async fn edit_tag_name<R: Runtime>(
    app: AppHandle<R>,
    catalog_id: String,
    edit: CatalogNameEdit,
) -> Result<TagCatalogWorkspace, CommandError> {
    blocking::command(move || {
        let grant = app.state::<LibraryState>().session.grant();
        // 经共享的工作区读可见目录（#337）：复用它的快照。
        write_names(
            &app,
            grant,
            tag_names_safe_mode_changed,
            |workspace, libraries, catalog, safe| {
                let visible = workspace.inspect_catalog(libraries, catalog, safe)?;
                if !visible.catalog.tags.iter().any(|tag| tag.id == catalog_id) {
                    return Err(CatalogError::UnknownTag);
                }
                match edit {
                    CatalogNameEdit::Prefer { name } => {
                        catalog.set_name_preference(&catalog_id, &name)?;
                    }
                    CatalogNameEdit::Reset { lang } => {
                        catalog.reset_name_preference(&catalog_id, &lang)?;
                    }
                    CatalogNameEdit::AddAlias { alias } => {
                        catalog.add_alias(&catalog_id, &alias)?;
                    }
                    CatalogNameEdit::RemoveAlias { alias } => {
                        catalog.remove_alias(&catalog_id, &alias)?;
                    }
                }
                workspace.inspect_catalog(libraries, catalog, safe)
            },
        )
    })
    .await
}

pub(super) enum LocalAliasEdit {
    Add(TagAlias),
    Remove(String),
}

pub(super) async fn edit_local_alias<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    local_id: String,
    edit: LocalAliasEdit,
) -> Result<(), CommandError> {
    blocking::command(move || {
        // 别名记在本设备的统一目录里，资料库只读核对：不必是可写库（ADR-0008）。
        let library = readable(&app, &library_id)?;
        let state = app.state::<LibraryState>();
        state.session.with_catalog(|catalog| {
            let snapshot = catalog.synchronize(&library)?;
            let mapping = snapshot
                .mappings
                .iter()
                .find(|mapping| {
                    mapping.library_id == library_id && mapping.local_tag_id == local_id
                })
                .ok_or(CatalogError::UnknownMapping)?;
            if !library
                .vocabulary()?
                .tags
                .iter()
                .any(|tag| tag.id == local_id)
            {
                return Err(CatalogError::UnknownMapping);
            }
            match edit {
                LocalAliasEdit::Add(alias) => {
                    catalog.add_alias(&mapping.catalog_id, &alias)?;
                }
                LocalAliasEdit::Remove(name) => {
                    if let Some(tag) = snapshot
                        .tags
                        .iter()
                        .find(|tag| tag.id == mapping.catalog_id)
                    {
                        for alias in tag.aliases.iter().filter(|alias| alias.name == name) {
                            catalog.remove_alias(&mapping.catalog_id, alias)?;
                        }
                    }
                }
            }
            Ok(())
        })?;
        refresh_labels(&app, &state)
    })
    .await
}

#[cfg(test)]
mod tests {
    //! 名称与近似查找的命令失败时送到界面的错误代码、运行日志的原文与刷新通知（#871）。

    use kinshoko_core::library::{TagEdit, TagRef};
    use kinshoko_core::tag_catalog::CatalogApproxEdit;
    use serde_json::{Value, json};
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::super::approx::edit_shared_approx;
    use super::super::name_migration::{confirm_legacy_names, plan_legacy_names};
    use super::*;
    use crate::app_notice::AppNotices;

    #[derive(Default)]
    struct Seen(Mutex<Vec<&'static str>>);

    fn record(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        let seen = match notice {
            AppNotice::CatalogLabelsChanged(_) => "labels",
            AppNotice::PersonalApproxChanged => "approx",
            _ => return,
        };
        lock(&app.state::<Seen>().0).push(seen);
    }

    /// 错误送到界面的 JSON 与写进运行日志的原文。
    fn rejected<E: serde::Serialize + std::fmt::Display>(error: &E) -> (Value, String) {
        (serde_json::to_value(error).unwrap(), error.to_string())
    }

    struct Fixture {
        app: tauri::App<MockRuntime>,
        library_id: String,
        _dir: tempfile::TempDir,
    }

    /// 一个资料库、一张图、一个标签：统一目录里有一条标签和它的对应。
    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
            ))
            .manage(Seen::default())
            .manage(AppNotices::<MockRuntime>::new(vec![record]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let library = app
            .state::<LibraryState>()
            .session
            .with_libraries(|device| device.create(&dir.path().join("A"), "A"))
            .unwrap();
        let png = dir.path().join("a.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([10, 2, 3, 255]))
            .save(&png)
            .unwrap();
        let report = library.import(ImportSource { paths: vec![png] }).wait();
        let image_id = report.items[0].outcome.image_id().unwrap().to_string();
        let fixture = Fixture {
            library_id: library.info().id.clone(),
            app,
            _dir: dir,
        };
        run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec![image_id],
            vec![TagEdit::Add {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "blue_eyes".into(),
                },
            }],
        ))
        .unwrap();
        fixture.seen();
        fixture
    }

    impl Fixture {
        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        /// 取走到目前为止的刷新通知。
        fn seen(&self) -> Vec<&'static str> {
            std::mem::take(&mut *lock(&self.app.state::<Seen>().0))
        }

        fn catalog(&self) -> kinshoko_core::tag_catalog::CatalogInspection {
            run(super::super::tag_commands::inspect_tag_catalog(
                self.handle(),
            ))
            .unwrap()
            .catalog
        }
    }

    fn run<T>(command: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(command)
    }

    fn alias(name: &str) -> CatalogNameEdit {
        CatalogNameEdit::AddAlias {
            alias: TagAlias {
                name: name.into(),
                lang: None,
            },
        }
    }

    /// 改名称：改之前的失败直接报出、不刷新名称；改成后刷新一次。
    #[test]
    fn editing_a_name_refreshes_labels_only_after_the_write() {
        let fixture = fixture();
        let error = run(edit_tag_name(fixture.handle(), "nope".into(), alias("x"))).unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "catalogUnknownTag" }),
                CatalogError::UnknownTag.to_string()
            )
        );
        assert!(fixture.seen().is_empty());

        let id = fixture.catalog().tags[0].id.clone();
        let workspace = run(edit_tag_name(fixture.handle(), id.clone(), alias("aqua"))).unwrap();
        let tag = workspace
            .catalog
            .tags
            .iter()
            .find(|tag| tag.id == id)
            .unwrap();
        assert!(tag.aliases.iter().any(|alias| alias.name == "aqua"));
        assert_eq!(fixture.seen(), ["labels"]);
    }

    /// 授权在写入期间失效：名称已经改进统一目录，照样刷新，再报命令自己的视角失效代码。
    #[test]
    fn a_lapsed_grant_still_refreshes_labels_then_rejects() {
        let fixture = fixture();
        let app = fixture.handle();
        let session = &app.state::<LibraryState>().session;
        let grant = session.grant();
        session.with_visibility(|permit| permit.revoke());
        let mut wrote = false;
        let error = write_names(&app, grant, tag_names_safe_mode_changed, |_, _, _, _| {
            wrote = true;
            Ok(())
        })
        .unwrap_err();
        assert!(wrote);
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "tagNamesSafeModeChanged" }),
                "安全模式已变化，请重新读取标签名称".to_owned()
            )
        );
        assert_eq!(fixture.seen(), ["labels"]);
    }

    /// 同名冲突：没有这个对应时报 `catalogUnknownMapping`。
    #[test]
    fn name_conflicts_reject_an_unknown_mapping() {
        let fixture = fixture();
        let error = run(tag_name_conflict_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            "nope".into(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "catalogUnknownMapping" }),
                CatalogError::UnknownMapping.to_string()
            )
        );
        let mapping = fixture.catalog().mappings[0].clone();
        run(tag_name_conflict_tags(
            fixture.handle(),
            mapping.library_id,
            mapping.local_tag_id,
        ))
        .unwrap();
    }

    /// 本设备的别名：未登记的资料库报 `unknownLibrary`，不刷新名称。
    #[test]
    fn local_alias_edits_reject_an_unknown_library() {
        let fixture = fixture();
        let error = run(edit_local_alias(
            fixture.handle(),
            "nope".into(),
            "tag".into(),
            LocalAliasEdit::Remove("alias".into()),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "unknownLibrary" }),
                kinshoko_core::DeviceLibraryError::UnknownLibrary.to_string()
            )
        );
        assert!(fixture.seen().is_empty());
    }

    /// 名称迁移：计划过期时报 `catalogStaleNameMigration`，不刷新名称；按当前计划确认后刷新一次。
    #[test]
    fn confirming_a_stale_name_migration_is_rejected_before_writing() {
        let fixture = fixture();
        let plan = run(plan_legacy_names(fixture.handle())).unwrap().plan;
        let error = run(confirm_legacy_names(
            fixture.handle(),
            plan.revision + 1,
            Vec::new(),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "catalogStaleNameMigration" }),
                CatalogError::StaleNameMigration.to_string()
            )
        );
        assert!(fixture.seen().is_empty());
        run(confirm_legacy_names(
            fixture.handle(),
            plan.revision,
            Vec::new(),
        ))
        .unwrap();
        assert_eq!(fixture.seen(), ["labels"]);
    }

    /// 近似判断：界面的安全模式与设置不一致时报 `lensChanged`，不发改动通知。
    #[test]
    fn approx_edits_under_a_stale_lens_are_rejected_without_a_notice() {
        let fixture = fixture();
        let edit = || CatalogApproxEdit::Set { rules: Vec::new() };
        let error = run(edit_shared_approx(fixture.handle(), edit(), true)).unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "lensChanged" }),
                kinshoko_core::library::Error::LensChanged.to_string()
            )
        );
        assert!(fixture.seen().is_empty());
        run(edit_shared_approx(fixture.handle(), edit(), false)).unwrap();
        assert_eq!(fixture.seen(), ["approx"]);
    }
}
