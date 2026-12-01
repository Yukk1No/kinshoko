//! 查找、安全模式、近似对应与外部词表的命令。

use super::*;
use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::library::VocabularyError;

/// 搜索框打字时的分级候选（#161），与资料库无关。`safe_mode` 是界面当前的视角；应用的安全
/// 模式设置开着时也按开着处理，切换的这一刻不会露出范围内的分级候选。“R18”与要隐藏的分级
/// 按设置里的安全模式范围（#223）。
#[tauri::command]
pub(super) fn rating_candidates(
    state: State<'_, LibraryState>,
    text: String,
    safe_mode: bool,
) -> Vec<RatingCandidate> {
    kinshoko_core::search::rating_candidates(&text, state.safe_mode().effective(safe_mode))
}

/// 搜索框打字时的候选：按命名空间与别名列出，名称按界面语言 `lang`。`safe_mode` 是界面
/// 当前的视角；资料库的安全模式不同（刚切换）时返回错误，候选不会落到另一视角上（#76）。
#[tauri::command]
pub(super) async fn search_candidates<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, LibraryState>,
    library_id: String,
    text: String,
    lang: String,
    limit: u32,
    safe_mode: bool,
) -> Result<Vec<Candidate>, CommandError> {
    let catalog = state.search().clone();
    verbs::browse(app, library_id, move |library| {
        catalog
            .search(library, safe_mode)
            .map(|search| search.candidates(&text, &lang, limit as usize))
    })
    .await
    .map_err(CommandError::from)
}

/// 安全模式是否开启（全局设置）。
#[tauri::command]
pub(super) async fn safe_mode(state: State<'_, LibraryState>) -> Result<bool, CommandError> {
    Ok(state.safe_mode().current().on)
}

/// 开关安全模式：先提交给 [`SafeModeState`] 并保存设置（保存不成时退回原值），再设给开着的
/// 可写资料库；资料库推送 `safeModeChanged`。
/// 安全模式属于本设备，不随资料库变；之后切换到的资料库按保存的设置打开。
#[tauri::command]
pub(super) async fn set_safe_mode<R: Runtime>(
    app: AppHandle<R>,
    on: bool,
) -> Result<bool, CommandError> {
    lens::commit_safe_mode(
        &app,
        format_args!("safe_mode.set on={on}"),
        |mode| mode.on = on,
        || {
            let Some(shell) = app.try_state::<ShellState>() else {
                return Ok(());
            };
            let mut shell = shell.0.lock().map_err(CommandError::system)?;
            shell.settings.set_safe_mode(on).map_err(CommandError::from)
        },
        |state| {
            // 可写库与导入仍持有的库都跟着设置（ADR-0008：可写句柄会按需切换）。
            if let Some(libraries) = lock_libraries(state).as_ref() {
                libraries.set_safe_mode(on);
            }
            publish(
                &app,
                AppNotice::SafeModeCommitted(state.safe_mode().current()),
            );
        },
    )?;
    Ok(on)
}

/// 调整安全模式范围（#223）：与开关安全模式同一条路——先保存设置，再设给开着的可写资料库
/// （它们的修订号前进并推送列表与词表变化），钉图随即按新范围重新核对，收紧时清空确认显示；
/// 之后推送 `safe-mode-setting`（开关不变）与新的工作区状态：工作区修订号随范围变化，界面
/// 重读浏览、查找与计数，正在查看的图回到图片墙。返回新的设置。
/// 安全模式关闭时也照此处理（只改变“R18”的含义）。
#[tauri::command]
pub(super) async fn set_safe_mode_scope<R: Runtime>(
    app: AppHandle<R>,
    scope: SafeModeScope,
) -> Result<kinshoko_core::ShellSettingsView, CommandError> {
    // 与开关相同：进行中的读取与发送都要按新视角重新核对；保存不成时退回原值。
    let view = lens::commit_safe_mode(
        &app,
        format_args!("safe_mode.scope scope={scope:?}"),
        |mode| mode.scope = scope,
        || {
            let shell = app.state::<ShellState>();
            let mut shell = shell.0.lock().map_err(CommandError::system)?;
            shell
                .settings
                .set_safe_mode_scope(scope)
                .map_err(CommandError::from)?;
            Ok::<_, CommandError>(shell.view())
        },
        |state| {
            state.detached.set_safe_mode_scope(scope);
            if let Some(libraries) = lock_libraries(state).as_mut()
                && let Err(error) = libraries.set_safe_mode_scope(scope)
            {
                // 视角已换上；只是修订号没写成，游标与工作区快照仍按视角作废。
                crate::run_log::warn("安全模式范围的修订号未写入", error);
            }
            state.search().invalidate();
            publish(
                &app,
                AppNotice::SafeModeCommitted(state.safe_mode().current()),
            );
        },
    )?;
    Ok(view)
}

/// 在个人近似对应表中记下两个标签相近或不相近（“＋”与“以后都不展开”）。
#[tauri::command]
pub(super) async fn set_tag_approx<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    a: String,
    b: String,
    relation: ApproxRelation,
) -> Result<(), CommandError> {
    verbs::organize(app, library_id, move |library| {
        library.set_tag_approx(&a, &b, relation)
    })
    .await
    .map_err(CommandError::from)
}

/// 随软件分发的翻译表（`crates/kinshoko-core/data/builtin-translation-table.json`），启动时取一次。唯一的注入点：
/// 每个打开的资料库在装配时（[`forward_events`]）装上它，迁入向导的外部词表也按它匹配。
pub(super) fn bundled_translations() -> TagTranslations {
    TagTranslations::bundled()
}

/// 迁入向导的外部词表：内置近似对应表中的名称、本机已就绪模型的词表与翻译表。
/// 会读文件，不要在主线程上调用。
pub(super) fn external_vocabulary<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<ExternalVocabulary, CommandError> {
    let state = app.state::<LibraryState>();
    let csv = crate::tagging::vocabulary_csv(app);
    let mut cached = lock(&state.external_vocabulary);
    if let Some((path, vocabulary)) = cached.as_ref()
        && *path == csv
    {
        return Ok(vocabulary.clone());
    }
    let mut names = ExternalVocabulary::builtin_names(state.search().builtin_approx());
    if let Some(path) = &csv {
        names.extend(ExternalVocabulary::read_tags_csv(path).map_err(vocabulary_rejection)?);
    }
    let vocabulary = ExternalVocabulary::new(names, &state.translations);
    *cached = Some((csv, vocabulary.clone()));
    Ok(vocabulary)
}

/// 打标词表读不成：代码与原文同词表的错误。
fn vocabulary_rejection(error: VocabularyError) -> CommandError {
    let text = error.to_string();
    CommandError::new(error.into(), text)
}

/// 迁入向导“标签的外部对应”：自动匹配还没有外部对应的 Eagle 标签，返回对上与没对上的。
#[tauri::command]
pub(super) async fn eagle_tag_mapping<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    lang: String,
) -> Result<EagleTagMapping, CommandError> {
    let library = save_destination::fixed_library(
        &app,
        &kinshoko_core::library::SaveDestination {
            library_id,
            folder_id: None,
        },
    )
    .map_err(CommandError::from)?;
    blocking::command(move || {
        let vocabulary = external_vocabulary(&app)?;
        let mapping = library
            .map_eagle_tags(&vocabulary, &lang)
            .map_err(CommandError::from)?;
        save_destination::publish_saved(&app, &library)?;
        Ok(mapping)
    })
    .await
}

/// 迁入向导：画师给一个标签补上外部对应。
#[tauri::command]
pub(super) async fn map_tag_external<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    tag_id: String,
    external: String,
) -> Result<MappedExternal, CommandError> {
    let library = save_destination::fixed_library(
        &app,
        &kinshoko_core::library::SaveDestination {
            library_id,
            folder_id: None,
        },
    )
    .map_err(CommandError::from)?;
    blocking::command(move || {
        let vocabulary = external_vocabulary(&app)?;
        let mapping = library
            .map_tag_external(&tag_id, &external, &vocabulary)
            .map_err(CommandError::from)?;
        save_destination::publish_saved(&app, &library)?;
        Ok(mapping)
    })
    .await
}

/// 标签管理：改某个来源名称的语言（纠正按文字判断的误判，#217）。
#[tauri::command]
pub(super) async fn set_source_name_lang<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    tag_id: String,
    name: String,
    lang: String,
) -> Result<(), CommandError> {
    let library = save_destination::fixed_library(
        &app,
        &kinshoko_core::library::SaveDestination {
            library_id,
            folder_id: None,
        },
    )
    .map_err(CommandError::from)?;
    blocking::command(move || {
        library
            .set_source_name_lang(&tag_id, &name, &lang)
            .map_err(CommandError::from)?;
        save_destination::publish_saved(&app, &library).map_err(CommandError::from)
    })
    .await
}

/// 补外部对应时的联想。外部词表属于本设备，不带资料库身份。
#[tauri::command]
pub(super) async fn external_suggestions<R: Runtime>(
    app: AppHandle<R>,
    text: String,
    limit: u32,
) -> Result<Vec<String>, CommandError> {
    blocking::command(move || Ok(external_vocabulary(&app)?.suggest(&text, limit as usize))).await
}

#[cfg(test)]
mod tests {
    //! 查找、近似对应与固定保存目标的命令失败时的错误代码与原文（#860）。

    use kinshoko_core::DeviceLibraryError;
    use kinshoko_core::library::Error as LibraryError;
    use serde_json::json;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    use super::*;
    use crate::app_notice::AppNotices;

    #[derive(Default)]
    struct Writes(std::sync::Mutex<usize>);

    fn count_writes(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
        if matches!(notice, AppNotice::LibraryWriteCommitted) {
            *lock(&app.state::<Writes>().0) += 1;
        }
    }

    /// 错误送到界面的 JSON 与写进运行日志的原文。
    fn rejected<T, E: serde::Serialize + std::fmt::Display>(
        result: Result<T, E>,
    ) -> (serde_json::Value, String) {
        let Err(error) = result else {
            panic!("the command succeeded")
        };
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    struct Fixture {
        app: tauri::App<MockRuntime>,
        library_id: String,
        tag_ids: [String; 2],
        _dir: tempfile::TempDir,
    }

    /// 一个已登记的资料库，带两个标签。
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
        let png = dir.path().join("a.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([10, 2, 3, 255]))
            .save(&png)
            .unwrap();
        let report = library.import(ImportSource { paths: vec![png] }).wait();
        let image_id = report.items[0].outcome.image_id().unwrap().to_string();
        let tags = ["blue_sky", "aqua"].map(|name| kinshoko_core::library::SourceTag {
            tag: kinshoko_core::library::TagRef::External {
                namespace: TagNamespace::General,
                name: name.into(),
            },
            score: None,
        });
        library
            .replace_source_tags(
                &kinshoko_core::library::FactSource::model("test"),
                &image_id,
                &tags,
            )
            .unwrap();
        let tags = library.vocabulary().unwrap().tags;
        let tag_ids = [tags[0].id.clone(), tags[1].id.clone()];
        Fixture {
            library_id: library.info().id.clone(),
            tag_ids,
            app,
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
    }

    fn unknown_library() -> (serde_json::Value, String) {
        (
            json!({ "code": "unknownLibrary" }),
            DeviceLibraryError::UnknownLibrary.to_string(),
        )
    }

    #[test]
    fn approx_rejections_keep_their_codes_and_text() {
        let f = fixture();
        let approx = |library_id: &str, a: &str, b: &str| {
            tauri::async_runtime::block_on(set_tag_approx(
                f.handle(),
                library_id.into(),
                a.into(),
                b.into(),
                ApproxRelation::Similar,
            ))
        };
        let [a, b] = &f.tag_ids;
        assert_eq!(rejected(approx("missing", a, b)), unknown_library());
        assert_eq!(
            rejected(approx(&f.library_id, a, a)),
            (
                json!({ "code": "sameTag" }),
                LibraryError::SameTag.to_string()
            )
        );
        assert_eq!(
            rejected(approx(&f.library_id, a, "no-such-tag")),
            (
                json!({ "code": "unknownTag" }),
                LibraryError::UnknownTag.to_string()
            )
        );
        approx(&f.library_id, a, b).unwrap();
    }

    /// 未登记的资料库与界面视角跟资料库不同（刚切换）时的拒绝。
    #[test]
    fn search_candidates_reject_an_unknown_library_and_a_changed_lens() {
        let f = fixture();
        let candidates = |library_id: &str, safe_mode: bool| {
            tauri::async_runtime::block_on(search_candidates(
                f.handle(),
                f.app.state::<LibraryState>(),
                library_id.into(),
                "blue".into(),
                "en".into(),
                10,
                safe_mode,
            ))
        };
        assert_eq!(rejected(candidates("missing", true)), unknown_library());
        assert_eq!(
            rejected(candidates(&f.library_id, false)),
            (
                json!({ "code": "lensChanged" }),
                LibraryError::LensChanged.to_string()
            )
        );
        assert!(!candidates(&f.library_id, true).unwrap().is_empty());
    }

    /// 打标词表读不成时，应用壳给的代码与原文同核心的转换。
    #[test]
    fn an_unreadable_vocabulary_keeps_its_code_and_text() {
        assert_eq!(
            rejected(Err::<(), _>(vocabulary_rejection(
                VocabularyError::NoNameColumn
            ))),
            (
                json!({ "code": "vocabularyNoNameColumn" }),
                VocabularyError::NoNameColumn.to_string()
            )
        );
        assert_eq!(
            rejected(Err::<(), _>(vocabulary_rejection(
                VocabularyError::NoNameColumn
            ))),
            rejected(Err::<(), _>(kinshoko_core::CommandError::from(
                VocabularyError::NoNameColumn
            )))
        );
    }

    /// 固定保存目标先取到资料库；写不成时不发写入通知，写成了发一次。
    #[test]
    fn source_name_language_resolves_its_library_before_writing() {
        let f = fixture();
        let set = |library_id: &str, tag_id: &str| {
            tauri::async_runtime::block_on(set_source_name_lang(
                f.handle(),
                library_id.into(),
                tag_id.into(),
                "blue_sky".into(),
                "ja".into(),
            ))
        };
        assert_eq!(rejected(set("missing", &f.tag_ids[0])), unknown_library());
        assert_eq!(
            rejected(set(&f.library_id, "no-such-tag")),
            (
                json!({ "code": "unknownTag" }),
                LibraryError::UnknownTag.to_string()
            )
        );
        assert_eq!(f.writes(), 0);
        let mapped = tauri::async_runtime::block_on(map_tag_external(
            f.handle(),
            "missing".into(),
            f.tag_ids[0].clone(),
            "blue_sky".into(),
        ));
        assert_eq!(rejected(mapped), unknown_library());
        let mapping = tauri::async_runtime::block_on(eagle_tag_mapping(
            f.handle(),
            "missing".into(),
            "en".into(),
        ));
        assert_eq!(rejected(mapping), unknown_library());
        assert_eq!(f.writes(), 0);
    }
}
