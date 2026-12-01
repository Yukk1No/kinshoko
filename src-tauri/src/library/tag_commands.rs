//! 标签、标签目录、别名与标签组的命令。
//! 命令拒绝在应用壳投影（#870）；会话、定义发布、名称与视角失效仍报 core 包装，经过渡桥转过来。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;

#[tauri::command]
pub(super) async fn inspect_tag_catalog<R: Runtime>(
    app: AppHandle<R>,
) -> Result<TagCatalogWorkspace, CommandError> {
    // 经共享的工作区读（#337）：复用它的快照。
    verbs::current_lens(
        app,
        |_| mapping_safe_mode_changed(),
        |workspace, libraries, catalog, safe| workspace.inspect_catalog(libraries, catalog, safe),
    )
    .await
    .map_err(CommandError::from)
}

#[tauri::command]
pub(super) async fn correct_tag_mapping<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    local_tag_id: String,
    correction: CatalogCorrection,
) -> Result<TagCatalogWorkspace, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        let grant = state.session.grant();
        // 视角失效仍要发布定义、刷新名称：对应已经写进程序，只是结果不能交回界面。
        let result = match state.session.with_current_lens(
            |_| mapping_safe_mode_changed(),
            |workspace, libraries, catalog, safe| {
                let library = libraries
                    .read(&library_id)
                    .map_err(|e| CatalogError::Command(Box::new(e.into())))?;
                library.set_safe_mode(safe);
                catalog.correct(&library, &local_tag_id, correction)?;
                workspace.inspect_catalog(libraries, catalog, safe)
            },
        ) {
            Ok(result) => Some(result),
            Err(error) if error.kind == ErrorKind::TagMappingSafeModeChanged => None,
            Err(error) => return Err(error.into()),
        };
        let publication = publish_definition_dependencies(&app, &library_id);
        names::refresh_labels(&app, &state)?;
        if !state.session.is_grant_current(&grant) {
            return Err(mapping_safe_mode_changed().into());
        }
        publication.map_err(mapping_definitions_not_saved)?;
        let Some(result) = result else {
            return Err(mapping_safe_mode_changed().into());
        };
        Ok(result)
    })
    .await
}

/// 标签对应已保存在程序中，资料库定义没发布成：两件事一起报。
fn mapping_definitions_not_saved(error: impl Into<CommandError>) -> CommandError {
    CommandError::caused_by(
        error,
        |cause| ErrorKind::MappingDefinitionsNotSaved { cause },
        |error| {
            format!(
                "标签对应已保存在程序中，但资料库定义尚未更新：{error}。请在统一标签目录中重试保存标签定义。"
            )
        },
    )
}

/// 标签整理已写入，资料库定义没发布成：两件事一起报。
fn tag_edit_definitions_not_saved(error: impl Into<CommandError>) -> CommandError {
    CommandError::caused_by(
        error,
        |cause| ErrorKind::TagEditDefinitionsNotSaved { cause },
        |error| {
            format!(
                "标签整理已保存，但资料库定义尚未更新：{error}。请在统一标签目录中重试保存标签定义。"
            )
        },
    )
}

/// 对若干参考图批量添加、否决或清除标签决定。
#[tauri::command]
pub(super) async fn edit_tags<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    image_ids: Vec<String>,
    edits: Vec<TagEdit>,
) -> Result<(), CommandError> {
    blocking::command(move || {
        // 写成即发一次写入通知（在许可里）；定义发布失败时内容已写入，报错前不再发第二次。
        organize_commands::write_visible(&app, &library_id, &image_ids, |library| {
            library.edit_tags(&image_ids, &edits)
        })?;
        publish_definition_dependencies(&app, &library_id)
            .map_err(tag_edit_definitions_not_saved)?;
        publish(&app, AppNotice::LibraryWriteCommitted);
        Ok(())
    })
    .await
}

/// 资料库的标签词表：先按 id 取只读句柄，再取统一标签目录的锁。
#[tauri::command]
pub(super) async fn vocabulary<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<Vocabulary, CommandError> {
    let worker = app.clone();
    verbs::browse(app, library_id, move |library| {
        worker
            .state::<LibraryState>()
            .session
            .with_catalog(|catalog| catalog.search_vocabulary(library))
    })
    .await
    .map_err(CommandError::from)
}

/// 侧栏的标签分组及计数，名称按界面语言 `lang`。取锁顺序同 [`vocabulary`]。
#[tauri::command]
pub(super) async fn tag_groups<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    lang: String,
) -> Result<Vec<TagGroupView>, CommandError> {
    let worker = app.clone();
    verbs::browse(app, library_id, move |library| {
        worker
            .state::<LibraryState>()
            .session
            .with_catalog(|catalog| catalog.tag_groups(library, &lang))
    })
    .await
    .map_err(CommandError::from)
}

/// 给标签加一个别名；之后按这个叫法能查到、能添加这个标签。
#[tauri::command]
pub(super) async fn add_tag_alias<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    tag_id: String,
    alias: TagAlias,
) -> Result<(), CommandError> {
    names::edit_local_alias(app, library_id, tag_id, names::LocalAliasEdit::Add(alias))
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub(super) async fn remove_tag_alias<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    tag_id: String,
    alias: String,
) -> Result<(), CommandError> {
    names::edit_local_alias(
        app,
        library_id,
        tag_id,
        names::LocalAliasEdit::Remove(alias),
    )
    .await
    .map_err(CommandError::from)
}

#[cfg(test)]
mod tests {
    //! 标签编辑与定义的命令失败时送到界面的错误代码、运行日志的原文与写入通知（#870）。

    use kinshoko_core::DeviceLibraryError;
    use kinshoko_core::library::TagRef;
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
        image_id: String,
        _dir: tempfile::TempDir,
    }

    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_builder()
            .manage(LibraryState::new(
                dir.path().join("device"),
                SafeMode::from(false),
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
        let png = dir.path().join("a.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([10, 2, 3, 255]))
            .save(&png)
            .unwrap();
        let report = library.import(ImportSource { paths: vec![png] }).wait();
        Fixture {
            library_id: library.info().id.clone(),
            image_id: report.items[0].outcome.image_id().unwrap().to_string(),
            app,
            _dir: dir,
        }
    }

    impl Fixture {
        fn handle(&self) -> AppHandle<MockRuntime> {
            self.app.handle().clone()
        }

        fn writer(&self) -> Arc<Library> {
            let state = self.app.state::<LibraryState>();
            let id = &self.library_id;
            state.session.with_libraries(|d| d.write(id)).unwrap()
        }

        fn writes(&self) -> usize {
            *lock(&self.app.state::<Writes>().0)
        }
    }

    fn run<T>(command: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(command)
    }

    fn unknown_library() -> (Value, String) {
        (
            json!({ "code": "unknownLibrary" }),
            DeviceLibraryError::UnknownLibrary.to_string(),
        )
    }

    fn add(name: &str) -> Vec<TagEdit> {
        vec![TagEdit::Add {
            tag: TagRef::External {
                namespace: TagNamespace::General,
                name: name.into(),
            },
        }]
    }

    /// 标签整理在锁里复核图此刻可见：失败不发写入通知；写成后整理与定义发布各发一次。
    #[test]
    fn edit_tags_checks_visibility_and_announces_the_write_and_the_publication() {
        let fixture = fixture();
        let error = run(edit_tags(
            fixture.handle(),
            "nope".into(),
            vec![fixture.image_id.clone()],
            add("blue_eyes"),
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
        let error = run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec!["nope".into()],
            add("blue_eyes"),
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "unknownImage" }),
                kinshoko_core::library::Error::UnknownImage.to_string()
            )
        );
        assert_eq!(fixture.writes(), 0);
        run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec![fixture.image_id.clone()],
            add("blue_eyes"),
        ))
        .unwrap();
        assert_eq!(fixture.writes(), 2);
    }

    /// 词表与侧栏分组先按 id 取只读句柄：未登记的资料库报 `unknownLibrary`。
    #[test]
    fn library_reads_reject_an_unknown_library() {
        let fixture = fixture();
        run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec![fixture.image_id.clone()],
            add("blue_eyes"),
        ))
        .unwrap();
        let error = run(vocabulary(fixture.handle(), "nope".into())).unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
        let error = run(tag_groups(fixture.handle(), "nope".into(), "zh-CN".into())).unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
        let words = run(vocabulary(fixture.handle(), fixture.library_id.clone())).unwrap();
        assert!(!words.tags.is_empty());
        run(tag_groups(
            fixture.handle(),
            fixture.library_id.clone(),
            "zh-CN".into(),
        ))
        .unwrap();
    }

    /// 改标签对应：读不到资料库、没有这个对应时直接报错，不发布定义、不发写入通知。
    #[test]
    fn correcting_a_mapping_rejects_an_unknown_library_or_mapping() {
        let fixture = fixture();
        run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec![fixture.image_id.clone()],
            add("blue_eyes"),
        ))
        .unwrap();
        let writes = fixture.writes();
        let error = run(correct_tag_mapping(
            fixture.handle(),
            "nope".into(),
            "tag".into(),
            CatalogCorrection::Separate,
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
        let error = run(correct_tag_mapping(
            fixture.handle(),
            fixture.library_id.clone(),
            "nope".into(),
            CatalogCorrection::Separate,
        ))
        .unwrap_err();
        assert_eq!(
            rejected(&error),
            (
                json!({ "code": "catalogUnknownMapping" }),
                CatalogError::UnknownMapping.to_string()
            )
        );
        assert_eq!(fixture.writes(), writes);
        let workspace = run(inspect_tag_catalog(fixture.handle())).unwrap();
        assert!(!workspace.catalog.tags.is_empty());
    }

    /// 别名经名称入口：未登记的资料库报 `unknownLibrary`。
    #[test]
    fn alias_edits_reject_an_unknown_library() {
        let fixture = fixture();
        let error = run(remove_tag_alias(
            fixture.handle(),
            "nope".into(),
            "tag".into(),
            "alias".into(),
        ))
        .unwrap_err();
        assert_eq!(rejected(&error), unknown_library());
    }

    /// 发布标签定义的失败：代码包在 `tagDefinitionsNotSaved` 里，原文带“标签定义未保存：”。
    #[test]
    fn definition_failures_keep_their_codes_and_text() {
        let fixture = fixture();
        run(edit_tags(
            fixture.handle(),
            fixture.library_id.clone(),
            vec![fixture.image_id.clone()],
            [add("blue_eyes"), add("aqua_eyes")].concat(),
        ))
        .unwrap();
        let library = fixture.writer();
        let bindings = library.tag_definition_dependencies().unwrap();
        assert_eq!(bindings.len(), 2);
        let rejected = |bindings: &[kinshoko_core::portable_tags::PortableTagBinding]| {
            rejected(&CommandError::from(
                library.publish_tag_definitions(bindings).unwrap_err(),
            ))
        };
        let not_saved = |code: &str, text: &str| {
            (
                json!({ "code": "tagDefinitionsNotSaved", "cause": { "code": code } }),
                format!("标签定义未保存：{text}"),
            )
        };

        let mut invalid = bindings[0].clone();
        invalid.definition.id = String::new();
        assert_eq!(
            rejected(&[invalid]),
            not_saved("invalidTagIdentity", "统一标签身份无效")
        );
        assert_eq!(
            rejected(&[bindings[0].clone(), bindings[0].clone()]),
            not_saved("duplicateTagMapping", "本地标签对应重复")
        );
        let mut conflicting = bindings[1].clone();
        conflicting.definition.id = bindings[0].definition.id.clone();
        assert_eq!(
            rejected(&[bindings[0].clone(), conflicting]),
            not_saved("conflictingTagDefinitions", "同一身份包含不同定义")
        );
        let mut moved = bindings[0].clone();
        moved.definition.namespace = TagNamespace::Character;
        assert_eq!(
            rejected(&[moved]),
            not_saved("tagNamespaceMismatch", "命名空间不一致")
        );
    }

    /// 订阅收进来的原图没能进库：投影成带原文的 `message`。
    #[test]
    fn a_subscription_image_that_is_not_imported_keeps_its_text() {
        let fixture = fixture();
        let library = fixture.writer();
        let page = kinshoko_core::library::SubscriptionPage {
            source: "pixiv".into(),
            work_id: "1".into(),
            page: 0,
            original_name: "1_p0.png".into(),
            page_url: "https://www.pixiv.net/artworks/1".into(),
            author: None,
            tags: Vec::new(),
            explicit: false,
            collected_at: 1,
        };
        let message = |bytes: &[u8]| {
            rejected(&CommandError::from(
                library
                    .import_from_subscription(page.clone(), bytes)
                    .unwrap_err(),
            ))
        };
        let text = |why: &str| format!("订阅收进来的图没能导入：{why}");
        assert_eq!(
            message(b""),
            (
                json!({ "code": "message", "message": text("Empty file") }),
                text("Empty file")
            )
        );
        assert_eq!(
            message(b"not an image"),
            (
                json!({ "code": "message", "message": text("不是支持的图片格式") }),
                text("不是支持的图片格式")
            )
        );
    }

    /// 参考组包里的原图没能进库：原因包在 `packageImage` 里。
    #[test]
    fn a_package_image_that_is_not_imported_keeps_its_cause() {
        let fixture = fixture();
        let library = fixture.writer();
        let snapshot = library
            .take_reference_lens()
            .unwrap()
            .snapshot(&fixture.image_id)
            .unwrap();
        let origin = kinshoko_core::library::PackageOrigin {
            package_id: "fixture".into(),
            source_library_id: fixture.library_id.clone(),
            source_image_id: fixture.image_id.clone(),
            group_id: "fixture-group".into(),
            group_name: "参考组".into(),
            exported_at: 1,
            location: "fixture.kinshoko-group".into(),
        };
        let rejected = |bytes: &[u8]| {
            rejected(&CommandError::from(
                library
                    .import_from_package(&origin, bytes, &snapshot)
                    .unwrap_err(),
            ))
        };
        let not_imported = |cause: Value, why: &str| {
            (
                json!({ "code": "packageImage", "cause": cause }),
                format!("参考组包里的原图没能导入：{why}"),
            )
        };
        assert_eq!(
            rejected(b""),
            not_imported(json!({ "code": "importEmptyFile" }), "Empty file")
        );
        assert_eq!(
            rejected(b"not an image"),
            not_imported(
                json!({ "code": "packageImageUnsupported" }),
                "不是支持的图片格式"
            )
        );
        let mut other = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(4, 4, image::Rgba([200, 2, 3, 255]))
            .write_to(&mut other, image::ImageFormat::Png)
            .unwrap();
        assert_eq!(
            rejected(other.get_ref()),
            not_imported(
                json!({ "code": "packageShaMismatch" }),
                "与参考组包记录的 SHA-256 不符"
            )
        );
    }

    /// 内容已写入、定义没发布成：代码包住原因，原文两件事都说。
    #[test]
    fn unsaved_definitions_keep_their_codes_and_text() {
        let cause = || kinshoko_core::CommandError::from(DeviceLibraryError::UnknownLibrary);
        let (code, text) = unknown_library();
        let retry = "。请在统一标签目录中重试保存标签定义。";
        assert_eq!(
            rejected(&mapping_definitions_not_saved(cause())),
            (
                json!({ "code": "mappingDefinitionsNotSaved", "cause": code }),
                format!("标签对应已保存在程序中，但资料库定义尚未更新：{text}{retry}")
            )
        );
        assert_eq!(
            rejected(&tag_edit_definitions_not_saved(cause())),
            (
                json!({ "code": "tagEditDefinitionsNotSaved", "cause": code }),
                format!("标签整理已保存，但资料库定义尚未更新：{text}{retry}")
            )
        );
    }
}
