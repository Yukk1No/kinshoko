//! 应用壳的翻译表装配（#76 Core3、#77 C1）：走生产代码同一条路径——[`LibraryState::new`]
//! 取 [`bundled_translations`]，[`forward_events`] 调 [`LibraryState::configure_library`]。
//! 不启动 Tauri；资料库是临时目录里的真库。

use kinshoko_core::library::{FactSource, ImportOutcome, SourceTag, TagNamespace, TagRef};
use kinshoko_core::search::Search;

use super::*;

fn library_with_image(dir: &Path, name: &str) -> (Library, String) {
    let library = Library::create(&dir.join(name), name).unwrap();
    let path = dir.join(format!("{name}.png"));
    image::RgbaImage::from_pixel(4, 4, image::Rgba([1, 2, 3, 255]))
        .save(&path)
        .unwrap();
    let report = library.import(ImportSource { paths: vec![path] }).wait();
    let ImportOutcome::Imported { image_id } = &report.items[0].outcome else {
        panic!("未导入：{:?}", report.items[0].outcome);
    };
    let id = image_id.clone();
    (library, id)
}

fn tag_blue_eyes(library: &Library, image_id: &str) {
    library
        .replace_source_tags(
            &FactSource::model("pixai-v1.0"),
            image_id,
            &[SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "blue_eyes".into(),
                },
                score: Some(0.9),
            }],
        )
        .unwrap();
}

fn names(library: &Library, image_id: &str) -> Vec<(String, bool)> {
    library
        .image_tags(image_id, "zh-CN")
        .unwrap()
        .tags
        .into_iter()
        .map(|t| (t.tag.name, t.tag.untranslated))
        .collect()
}

fn state() -> (tempfile::TempDir, LibraryState) {
    let dir = tempfile::tempdir().unwrap();
    let state = LibraryState::new(dir.path().join("device"), SafeMode::from(true));
    (dir, state)
}

#[test]
fn registry_transition_preserves_the_failed_phase_and_callback_error() {
    use kinshoko_core::session::TransitionCommitError;

    #[derive(Debug, PartialEq, Eq)]
    struct CallbackError(u8);

    let (dir, state) = state();
    let session = &state.session;
    let lookup: Result<_, DeviceLibraryError> =
        session.with_libraries(|libraries| libraries.switch("missing"));
    assert!(matches!(lookup, Err(DeviceLibraryError::UnknownLibrary)));

    let rejected = session.with_transition_commit(
        |libraries| libraries.switch("missing"),
        |_| -> Result<(), CallbackError> { panic!("failed commit ran its callback") },
    );
    assert!(matches!(
        rejected,
        Err(TransitionCommitError::Commit(
            DeviceLibraryError::UnknownLibrary
        ))
    ));

    let committed = session.with_transition_commit(
        |libraries| libraries.remember_new_library_parent(dir.path()),
        |()| Err::<(), _>(CallbackError(7)),
    );
    assert!(matches!(
        committed,
        Err(TransitionCommitError::AfterCommit(CallbackError(7)))
    ));
    let memory = session
        .with_libraries(|libraries| Ok(libraries.save_memory()))
        .unwrap();
    assert_eq!(memory.new_library_parent.as_deref(), Some(dir.path()));
}

#[test]
fn creating_an_unopened_library_waits_for_the_transition() {
    use crate::app_notice::AppNotices;
    use std::sync::mpsc;
    use std::time::Duration;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    let (dir, state) = state();
    let app = mock_builder()
        .manage(state)
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let session = &app.state::<LibraryState>().inner().session;
    let registered = std::thread::scope(|scope| {
        let transition = session.transition();
        let (started_tx, started_rx) = mpsc::channel();
        let (done_tx, done_rx) = mpsc::channel();
        let app_handle = app.handle().clone();
        let parent = dir.path().to_path_buf();
        scope.spawn(move || {
            started_tx.send(()).unwrap();
            let result = tauri::async_runtime::block_on(create_library_unopened(
                app_handle,
                parent,
                "new".into(),
            ));
            done_tx.send(result).unwrap();
        });

        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(
            done_rx.recv_timeout(Duration::from_millis(200)).err(),
            Some(mpsc::RecvTimeoutError::Timeout)
        );
        assert!(!dir.path().join("new").exists());
        drop(transition);

        done_rx
            .recv_timeout(Duration::from_secs(10))
            .unwrap()
            .unwrap()
    });
    session
        .with_libraries(|libraries| {
            assert_eq!(libraries.libraries(), &[registered]);
            assert!(libraries.current().is_none());
            Ok(())
        })
        .unwrap();
}

/// 恢复出的资料库全部登记或一个也不登记（#888）：第 2 个位置不可用时登记表不变，盘上也没有。
#[test]
fn restoring_registers_none_when_the_second_library_is_unavailable() {
    use crate::app_notice::AppNotices;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    let (dir, state) = state();
    let device_dir = state.device_dir().to_path_buf();
    let restored = Library::create(&dir.path().join("restored"), "restored").unwrap();
    let restored = restored.info().clone();
    let app = mock_builder()
        .manage(state)
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();

    let roots = [restored.root.clone(), dir.path().join("missing")];
    assert!(register_restored(app.handle(), &roots).is_err());
    assert!(registered(app.handle()).unwrap().is_empty());
    assert!(
        DeviceRegistry::open(&device_dir)
            .unwrap()
            .libraries()
            .is_empty()
    );

    register_restored(app.handle(), &roots[..1]).unwrap();
    assert_eq!(registered(app.handle()).unwrap().len(), 1);
}

#[test]
fn the_injection_point_hands_out_the_shipped_table() {
    let (_dir, state) = state();
    assert_eq!(*state.translations, TagTranslations::bundled());
    assert!(
        state
            .translations
            .entries
            .iter()
            .any(|e| e.external == "blue_eyes" && e.names["zh-CN"] == "蓝瞳")
    );
}

#[test]
fn a_library_assembled_by_the_app_names_model_tags_and_finds_them_by_chinese_names() {
    let (dir, state) = state();
    let (library, image) = library_with_image(dir.path(), "new");
    state.configure_library(&library);
    tag_blue_eyes(&library, &image);

    assert_eq!(names(&library, &image), [("蓝瞳".to_owned(), false)]);
    let search = Search::new(
        &library.vocabulary().unwrap(),
        state.search().builtin_approx(),
    );
    for text in ["蓝瞳", "蓝眼睛"] {
        let found = search.candidates(text, "zh-CN", 5);
        assert_eq!(found.len(), 1, "{text}");
        assert_eq!(found[0].tag.name, "蓝瞳");
    }
}

#[test]
fn opening_a_legacy_library_preserves_untranslated_display_until_explicit_migration() {
    let (dir, state) = state();
    let (library, image) = library_with_image(dir.path(), "old");
    tag_blue_eyes(&library, &image);
    assert_eq!(names(&library, &image), [("blue eyes".to_owned(), true)]);

    state.configure_library(&library);
    assert_eq!(names(&library, &image), [("blue eyes".to_owned(), true)]);
}

#[test]
fn the_eagle_wizard_matches_chinese_tag_names_with_the_same_table() {
    let (_dir, state) = state();
    let vocabulary = ExternalVocabulary::new(Vec::new(), &state.translations);
    assert_eq!(vocabulary.by_translation("蓝瞳"), ["blue_eyes"]);
}

/// 三条可写入口（自动打标、保存目标、发布标签定义）取到的句柄都经 `configure_library` 按设置
/// 设开关（#932），与活动库的装配同一条路径。新句柄先是封存的：先把句柄设成与设置相反的值，
/// 再核对入口把它改回设置的值；两种设置各走一遍。
#[test]
fn every_writable_entry_assembles_the_saved_safe_mode() {
    use crate::app_notice::AppNotices;
    use kinshoko_core::library::SaveDestination;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    for on in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let state = LibraryState::new(dir.path().join("device"), SafeMode::from(on));
        let library = state
            .session
            .with_libraries(|device| device.create(&dir.path().join("a"), "a"))
            .unwrap();
        let id = library.info().id.clone();
        let app = mock_builder()
            .manage(state)
            .manage(AppNotices::<MockRuntime>::new(vec![]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();

        library.set_safe_mode(!on);
        let tagged = tagging_writer(app, &id, |_| false).unwrap();
        assert!(Arc::ptr_eq(&tagged, &library));
        assert_eq!(
            tagged.safe_mode(),
            !on,
            "a handle tagging already holds is left alone"
        );
        tagging_writer(app, &id, |_| true).unwrap();
        assert_eq!(library.safe_mode(), on, "tagging_writer, setting {on}");

        library.set_safe_mode(!on);
        let destination = SaveDestination {
            library_id: id.clone(),
            folder_id: None,
        };
        let saved = save_destination::fixed_library(app, &destination).unwrap();
        assert!(Arc::ptr_eq(&saved, &library));
        assert_eq!(library.safe_mode(), on, "fixed_library, setting {on}");

        library.set_safe_mode(!on);
        publish_definition_dependencies(app, &id).unwrap();
        assert_eq!(
            library.safe_mode(),
            on,
            "publish_definition_dependencies, setting {on}"
        );
    }
}

/// 界面视角与设置取并集（#932）：有一个开着就按开着，范围总按设置；还没有资料库状态时按开着。
/// 订阅预览经它决定是否过滤，不自己取“或”。
#[test]
fn a_view_lens_is_joined_with_the_saved_safe_mode() {
    use kinshoko_core::library::SafeModeScope;
    use tauri::test::{mock_builder, mock_context, noop_assets};

    let scope = SafeModeScope::Explicit;
    for saved in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let state = LibraryState::new(dir.path().join("device"), SafeMode::new(saved, scope));
        let app = mock_builder()
            .manage(state)
            .build(mock_context(noop_assets()))
            .unwrap();
        for view in [false, true] {
            assert_eq!(
                effective_safe_mode(app.handle(), view),
                SafeMode::new(view || saved, scope),
                "view {view}, saved {saved}"
            );
        }
    }

    let bare = mock_builder().build(mock_context(noop_assets())).unwrap();
    for view in [false, true] {
        assert!(effective_safe_mode(bare.handle(), view).on);
    }
}
