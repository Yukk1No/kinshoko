//! 跨命令共享的测试夹具，以及应用壳装配与跨资料库行为的集成测试。
//! 翻译表装配（#76 Core3、#77 C1）走生产代码同一条路径——[`LibraryState::new`]
//! 取 [`bundled_translations`]，[`forward_events`] 调 [`LibraryState::configure_library`]。
//! 不启动 Tauri；资料库是临时目录里的真库。

use kinshoko_core::library::{FactSource, ImportOutcome, SourceTag, TagNamespace, TagRef};
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::search::Search;
use serde_json::{Value, json};
use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

use super::*;
use crate::app_notice::AppNotices;

/// 命令测试共用的一份应用壳：资料库状态、按需造出的真库与集中记录的通知。
pub(super) struct CommandFixture {
    pub(super) app: tauri::App<MockRuntime>,
    pub(super) library_id: String,
    pub(super) image_id: String,
    pub(super) ids: Vec<String>,
    pub(super) _dir: tempfile::TempDir,
}

#[derive(Default)]
struct NoticeLog(Mutex<Vec<&'static str>>);

fn record_notice(app: &AppHandle<MockRuntime>, notice: &AppNotice) {
    let label = match notice {
        AppNotice::LibraryWriteCommitted => "write",
        AppNotice::TagGroupsChanged => "groups",
        AppNotice::PersonalApproxChanged => "approx",
        AppNotice::CatalogLabelsChanged(_) => "labels",
        _ => return,
    };
    crate::sync::lock(&app.state::<NoticeLog>().0).push(label);
}

fn import_image(library: &Library, dir: &Path, shade: u8) -> String {
    let png = dir.join(format!("{shade}.png"));
    image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, 2, 3, 255]))
        .save(&png)
        .unwrap();
    let report = library.import(ImportSource { paths: vec![png] }).wait();
    report.items[0].outcome.image_id().unwrap().to_string()
}

/// `shades` 为空时只装配应用壳（分组、定义发布等不需要资料库的命令）；否则登记库 A
/// 并逐张导入这些灰度的 PNG。文件名保持 `<灰度>.png`，跨库副本测试直接复用它们。
pub(super) fn command_fixture(safe_mode: bool, shades: &[u8]) -> CommandFixture {
    let dir = tempfile::tempdir().unwrap();
    let app = mock_builder()
        .manage(LibraryState::new(
            dir.path().join("device"),
            SafeMode::from(safe_mode),
        ))
        .manage(NoticeLog::default())
        .manage(AppNotices::<MockRuntime>::new(vec![record_notice]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let (library_id, ids) = if shades.is_empty() {
        (String::new(), Vec::new())
    } else {
        let library = app
            .state::<LibraryState>()
            .session
            .with_libraries(|device| device.create(&dir.path().join("A"), "A"))
            .unwrap();
        let ids = shades
            .iter()
            .map(|shade| import_image(&library, dir.path(), *shade))
            .collect::<Vec<_>>();
        (library.info().id.clone(), ids)
    };
    let image_id = ids.first().cloned().unwrap_or_default();
    CommandFixture {
        app,
        library_id,
        image_id,
        ids,
        _dir: dir,
    }
}

impl CommandFixture {
    pub(super) fn handle(&self) -> AppHandle<MockRuntime> {
        self.app.handle().clone()
    }

    pub(super) fn writer(&self) -> Arc<Library> {
        self.app
            .state::<LibraryState>()
            .session
            .with_libraries(|device| device.write(&self.library_id))
            .unwrap()
    }

    fn notices(&self) -> Vec<&'static str> {
        crate::sync::lock(&self.app.state::<NoticeLog>().0).clone()
    }

    pub(super) fn take_notices(&self) -> Vec<&'static str> {
        std::mem::take(&mut *crate::sync::lock(&self.app.state::<NoticeLog>().0))
    }

    fn notice_count(&self, label: &str) -> usize {
        self.notices()
            .iter()
            .filter(|notice| **notice == label)
            .count()
    }

    pub(super) fn writes(&self) -> usize {
        self.notice_count("write")
    }

    pub(super) fn group_changes(&self) -> usize {
        self.notice_count("groups")
    }
}

pub(super) fn run<T>(command: impl std::future::Future<Output = T>) -> T {
    tauri::async_runtime::block_on(command)
}

/// 错误送到界面的 JSON 与写进运行日志的原文。
pub(super) fn rejected<E: serde::Serialize + std::fmt::Display>(error: &E) -> (Value, String) {
    (serde_json::to_value(error).unwrap(), error.to_string())
}

pub(super) fn rejection<T, E: serde::Serialize + std::fmt::Display>(
    result: Result<T, E>,
) -> (Value, String) {
    let Err(error) = result else {
        panic!("the command succeeded")
    };
    rejected(&error)
}

pub(super) fn unknown_library() -> (Value, String) {
    (
        json!({ "code": "unknownLibrary" }),
        DeviceLibraryError::UnknownLibrary.to_string(),
    )
}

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
fn deletion_rechecks_workspace_membership_after_a_preview() {
    let fixture = command_fixture(true, &[10, 200]);
    fixture
        .writer()
        .edit(&fixture.ids[..1], &[ImageEdit::Delete])
        .unwrap();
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
        vec![LibraryTarget {
            library_id: a.clone(),
            image_id: fixture.ids[0].clone(),
        }],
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

#[test]
fn tagging_writer_reuses_live_handle_without_inspecting_until_registry_or_io_error() {
    use crate::app_notice::AppNotices;
    use std::sync::atomic::Ordering;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    let dir = tempfile::tempdir().unwrap();
    let root_a = dir.path().join("lib-a");
    let root_b = dir.path().join("lib-b");
    let state = LibraryState::new(dir.path().join("device"), SafeMode::from(false));
    let library_a = state
        .session
        .with_libraries(|device| device.create(&root_a, "lib-a"))
        .unwrap();
    let id_a = library_a.info().id.clone();

    // Create a second library on disk and register it without opening a live writer handle.
    let lib_b_id = {
        let lib_b = Library::create(&root_b, "lib-b").unwrap();
        lib_b.info().id.clone()
    };
    state
        .session
        .with_libraries(|device| device.add_registration(&root_b))
        .unwrap();

    let app = mock_builder()
        .manage(state)
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let app = app.handle();
    let inspects = || {
        app.state::<LibraryState>()
            .tagging_writers
            .inspect_calls
            .load(Ordering::Relaxed)
    };

    // Already-open library A hits the fast path with zero folder inspections.
    for _ in 0..5 {
        let reused = tagging_writer(app, &id_a, |_| false).unwrap();
        assert!(Arc::ptr_eq(&reused, &library_a));
    }
    assert_eq!(inspects(), 0, "already-open library must not re-inspect");

    // Unopened registered library B falls back to full folder inspection once to open its writer,
    // then reuses the live handle on subsequent polls.
    let opened_b = tagging_writer(app, &lib_b_id, |_| false).unwrap();
    assert_eq!(inspects(), 1, "opening a new writer must inspect once");
    for _ in 0..5 {
        let reused_b = tagging_writer(app, &lib_b_id, |_| false).unwrap();
        assert!(Arc::ptr_eq(&reused_b, &opened_b));
    }
    assert_eq!(
        inspects(),
        1,
        "reusing newly opened writer must not re-inspect"
    );

    // After a registry change, tagging_writer falls back to full folder inspection once per library.
    invalidate_tagging_writers(app);
    let verified_a = tagging_writer(app, &id_a, |_| false).unwrap();
    assert!(Arc::ptr_eq(&verified_a, &library_a));
    assert_eq!(inspects(), 2, "RegistryChanged must trigger re-inspection");
    let reused_again = tagging_writer(app, &id_a, |_| false).unwrap();
    assert!(Arc::ptr_eq(&reused_again, &library_a));
    assert_eq!(
        inspects(),
        2,
        "subsequent calls after verification use fast path"
    );

    // After an I/O error on library A, tagging_writer falls back to full inspection once.
    invalidate_tagging_writer(app, &id_a);
    let recovered = tagging_writer(app, &id_a, |_| false).unwrap();
    assert!(Arc::ptr_eq(&recovered, &library_a));
    assert_eq!(inspects(), 3, "writer I/O error must trigger re-inspection");
    let fast_again = tagging_writer(app, &id_a, |_| false).unwrap();
    assert!(Arc::ptr_eq(&fast_again, &library_a));
    assert_eq!(inspects(), 3);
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
