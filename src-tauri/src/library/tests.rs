//! 跨命令共享的测试夹具，以及应用壳装配与跨资料库行为的集成测试。
//! 翻译表装配（#76 Core3、#77 C1）走生产代码同一条路径——[`LibraryState::new`]
//! 取 [`bundled_translations`]，[`forward_events`] 调 [`LibraryState::configure_library`]。
//! 不启动 Tauri；资料库是临时目录里的真库。

use kinshoko_core::library::{FactSource, ImportOutcome, SourceTag, TagNamespace, TagRef};
use kinshoko_core::reference_groups::{ReferenceGroups, ReferenceSource};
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

/// 恢复出的资料库里有一个位置不可用：另一个照样登记，不可用的连同原因交回；再登记一次不重复。
#[test]
fn restoring_registers_the_available_library_and_reports_the_other() {
    let (dir, state) = state();
    let device_dir = state.device_dir().to_path_buf();
    let restored = Library::create(&dir.path().join("restored"), "restored").unwrap();
    let restored = restored.info().clone();
    let app = mock_builder()
        .manage(state)
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();
    let locations = [
        kinshoko_core::RestoredLocation {
            id: restored.id.clone(),
            root: restored.root.clone(),
        },
        kinshoko_core::RestoredLocation {
            id: "missing".to_owned(),
            root: dir.path().join("missing"),
        },
    ];

    let groups = ReferenceGroups::open(&device_dir.join("reference-groups")).unwrap();
    let batch = write_pending(&device_dir, &locations);
    for _ in 0..2 {
        let failed = register_restored(app.handle(), &groups, &batch);
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].0, locations[1]);
        assert_eq!(registered(app.handle()).unwrap().len(), 1);
    }
    assert_eq!(
        DeviceRegistry::open(&device_dir).unwrap().libraries()[0].id,
        restored.id
    );
}

/// 恢复好但没登记的图库在下次启动时补登记，备份已经不在也可以；补上后待办清空。
#[test]
fn a_restored_library_left_unregistered_is_registered_at_the_next_start() {
    use kinshoko_core::backup::{
        BackupSource, BackupSources, BackupTarget, RestoreRequest, ScopeSelection, Stamp,
        compute_scope, pending_restores,
    };

    let (dir, state) = state();
    let source = Library::create(&dir.path().join("source"), "主库").unwrap();
    let registry = [kinshoko_core::RegisteredLibrary {
        id: source.info().id.clone(),
        name: source.info().name.clone(),
        root: source.info().root.clone(),
    }];
    let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
    let originals = ReferenceGroups::open(&dir.path().join("originals")).unwrap();
    std::fs::write(
        dir.path().join("originals/g1.json"),
        br#"{"format":"kinshoko.reference-group","formatVersion":1,"id":"g1","name":"rain","createdAt":1,"updatedAt":1,"members":[]}"#,
    )
    .unwrap();
    let backup = dir.path().join("backup");
    std::fs::create_dir(&backup).unwrap();
    let target = BackupTarget::new(&backup);
    let at = Stamp::new(1_791_158_400_000, 480);
    let saved = target
        .run(
            &compute_scope(&registry, &originals.list().unwrap(), &ScopeSelection::All),
            &BackupSources {
                libraries: &registry,
                groups: &originals,
            },
            at,
            &mut |_| {},
        )
        .unwrap();
    let catalog = kinshoko_core::tag_catalog::TagCatalog::open(&dir.path().join("catalog"))
        .unwrap()
        .inspect()
        .unwrap();
    let batch = BackupSource::Folder(target)
        .restore(RestoreRequest::new(
            &saved.snapshot_id,
            &dir.path().join("restored"),
            &groups,
            at,
            &catalog,
        ))
        .unwrap();
    assert_eq!(batch.groups.len(), 1);
    std::fs::remove_dir_all(&backup).unwrap();

    let state_dir = state.device_dir().to_path_buf();
    let app = mock_builder()
        .manage(state)
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();
    // 登记表写不进去：报告里列出没登记的，待办留着。
    let blocker = state_dir.join("device.json.tmp");
    std::fs::create_dir_all(&blocker).unwrap();
    let (_, failed) = crate::backup::register_pending(app.handle(), &groups).unwrap();
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0].restore_id, batch.id);
    assert_eq!(failed[0].libraries[0].id, batch.libraries[0].library.id);
    assert_eq!(
        failed[0].libraries[0].reason.kind,
        ErrorKind::RestoreRegistrationPending
    );
    let pending = pending_restores(&groups).unwrap();
    assert_eq!(pending.len(), 1);
    let into = dir.path().join("restored");
    let blocked = crate::backup::check_pending_copy(&pending, &saved.snapshot_id, &into, None);
    assert_eq!(
        blocked.unwrap_err().kind(),
        &ErrorKind::RestoreRegistrationPending
    );
    crate::backup::check_pending_copy(&pending, "other", &into, None).unwrap();
    let expected = std::slice::from_ref(&failed[0].libraries[0].id);
    assert!(pending[0].matches_retry(&failed[0].restore_id, expected));

    // 模拟重启：只剩设备目录和恢复日志，不再有原备份或内存里的名单。
    drop(app);
    let app = mock_builder()
        .manage(LibraryState::new(state_dir, SafeMode::from(true)))
        .manage(AppNotices::<MockRuntime>::new(vec![]))
        .build(mock_context(noop_assets()))
        .unwrap();

    std::fs::remove_dir(&blocker).unwrap();
    let damaged = dir
        .path()
        .join("groups/restore-transactions/truncated.json");
    std::fs::write(&damaged, "{").unwrap();
    let (_, failed) = crate::backup::register_pending(app.handle(), &groups).unwrap();
    assert!(failed.is_empty());
    let (again, _) = crate::backup::register_pending(app.handle(), &groups).unwrap();
    assert!(again.is_empty());
    assert_eq!(std::fs::read_dir(into).unwrap().count(), 1);
    let restored_groups = groups.list().unwrap();
    assert_eq!(restored_groups.len(), 1);
    assert_eq!(restored_groups[0].id, batch.groups[0].id);
    let registered = registered(app.handle()).unwrap();
    assert_eq!(registered.len(), 1);
    assert_eq!(registered[0].id, batch.libraries[0].library.id);
    assert_eq!(std::fs::read_to_string(damaged).unwrap(), "{");
    assert!(pending_restores(&groups).unwrap().is_empty());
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

#[test]
fn prepared_image_actions_recheck_generation_rating_and_registration() {
    use kinshoko_core::library::ContentRating;
    for change in ["generation", "rating", "unregister"] {
        let f = command_fixture(true, &[10]);
        let writer = f.writer();
        f.app.state::<LibraryState>().configure_library(&writer);
        let app = f.handle();
        let id = f.library_id.clone();
        let other = f._dir.path().join("B");
        let (prepared, receipt) = std::sync::mpsc::channel();
        let result = run(commit_image(
            f.handle(),
            f.library_id.clone(),
            f.image_id.clone(),
            move |library, image| {
                let path = library.reveal_original(image)?;
                let session = workspace_session(&app);
                match change {
                    "generation" => session
                        .visibility()
                        .try_commit_safe_mode(|_| {}, |_| Ok::<_, ()>(()))
                        .unwrap(),
                    "rating" => {
                        writer.set_safe_mode(false);
                        writer
                            .edit(
                                &[image.to_owned()],
                                &[ImageEdit::SetRating {
                                    rating: ContentRating::Explicit,
                                }],
                            )
                            .unwrap();
                    }
                    _ => {
                        session
                            .with_libraries(|device| device.create(&other, "B"))
                            .unwrap();
                        assert!(with_references(&app, |refs| refs.image(&id, image)).is_ok());
                        session
                            .with_libraries(|device| device.unregister(&id))
                            .unwrap();
                        assert!(with_references(&app, |refs| refs.image(&id, image)).is_err());
                    }
                }
                prepared.send(()).unwrap();
                Ok(path)
            },
            |_, path| Ok(path),
        ));
        receipt.try_recv().unwrap();
        let expected = if change == "generation" {
            ErrorKind::LensChanged
        } else {
            ErrorKind::UnknownImage
        };
        assert_eq!(result.unwrap_err().kind(), &expected, "{change}");
    }
}

#[test]
fn switching_writers_keeps_copy_and_crop_bound_to_the_registered_source() {
    use kinshoko_core::desktop::{Placement, Region, SavedPin};
    let f = command_fixture(false, &[10]);
    let app = f.handle();
    let id = f.library_id.clone();
    let other = f._dir.path().join("B");
    let crop = Region {
        x: 1,
        y: 0,
        width: 2,
        height: 3,
    };
    let pin = run(commit_image(
        f.handle(),
        f.library_id.clone(),
        f.image_id.clone(),
        move |library, image| {
            let pixels = library.clipboard_pixels(image)?;
            let source = with_references(&app, |refs| refs.image(&id, image)).unwrap();
            let pin = SavedPin::reference("pin", &id, &source, Some(crop), Placement::default())?;
            workspace_session(&app)
                .with_libraries(|device| device.create(&other, "B"))
                .unwrap();
            Ok((pixels, pin))
        },
        |_, (pixels, pin)| {
            assert_eq!(pixels.get_pixel(0, 0)[0], 10);
            Ok(pin)
        },
    ))
    .unwrap();
    assert_eq!(pin.crop, Some(crop));
    assert!(
        matches!(pin.content, kinshoko_core::desktop::PinContent::Reference { library_id, image_id, .. } if library_id == f.library_id && image_id == f.image_id)
    );
}

#[test]
fn share_publish_never_replaces_a_concurrent_destination() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("new");
    for nonempty in [false, true] {
        let result = share_package::stage_import(
            &root,
            "new",
            &std::sync::atomic::AtomicBool::new(false),
            |_| {
                std::fs::create_dir(&root).unwrap();
                if nonempty {
                    std::fs::write(root.join("other"), b"keep").unwrap();
                }
                Ok(())
            },
        );
        assert!(result.is_err());
        assert_eq!(dir.path().read_dir().unwrap().count(), 1);
        if nonempty {
            assert_eq!(std::fs::read(root.join("other")).unwrap(), b"keep");
        } else {
            std::fs::remove_dir(&root).unwrap();
        }
    }
}

#[test]
fn share_cancel_before_publication_leaves_nothing_to_register() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("new");
    let cancel = AtomicBool::new(false);
    let result = share_package::stage_import(&root, "new", &cancel, |library| {
        let source = tempfile::tempdir().unwrap();
        import_image(library, source.path(), 23);
        cancel.store(true, Ordering::Relaxed);
        Ok(())
    });
    assert!(result.is_err());
    assert_eq!(dir.path().read_dir().unwrap().count(), 0);
}

#[test]
fn share_progress_bounds_events_without_throttling_cancel() {
    use kinshoko_core::library::ShareProgress;
    use std::sync::atomic::{AtomicBool, Ordering};
    let cancel = AtomicBool::new(false);
    let mut events = Vec::new();
    {
        let mut report = share_package::coalesce(&cancel, |p| events.push(p));
        let mut p = ShareProgress {
            total_bytes: 10000,
            total_files: 10000,
            done_bytes: 0,
            done_files: 0,
        };
        for i in 0..=10000 {
            p.done_bytes = i;
            p.done_files = i;
            report(p).unwrap();
            report(p).unwrap();
        }
        cancel.store(true, Ordering::Relaxed);
        assert!(matches!(
            report(p),
            Err(kinshoko_core::package::PackageError::Cancelled)
        ));
    }
    assert_eq!(events.len(), 101);
    assert_eq!(events.last().unwrap().done_bytes, 10000);
}

#[test]
fn share_cleanup_refuses_foreign_files_in_the_private_stage() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("new");
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let mut other = PathBuf::new();
    let result = share_package::stage_import(&root, "new", &cancel, |library| {
        other = library.info().root.join("other");
        std::fs::write(&other, b"keep").unwrap();
        Err(CommandError::system("stop"))
    });
    assert!(result.is_err());
    assert!(!root.exists());
    assert_eq!(std::fs::read(other).unwrap(), b"keep");
}

/// 撤回已写入的原图会留下一把空锁，它不该让整个暂存库留在导入位置旁边。
#[test]
fn share_cleanup_removes_the_lock_left_by_withdrawn_originals() {
    let dir = tempfile::tempdir().unwrap();
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let result = share_package::stage_import(&dir.path().join("new"), "new", &cancel, |library| {
        std::fs::write(library.info().root.join(".originals.lock"), []).unwrap();
        Err(CommandError::system("stop"))
    });
    assert!(result.is_err());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
}

fn write_pending(
    device: &Path,
    locations: &[kinshoko_core::RestoredLocation],
) -> kinshoko_core::backup::PendingRestore {
    let ledger = device.join("reference-groups/restore-transactions");
    std::fs::create_dir_all(&ledger).unwrap();
    let id = "a".repeat(32);
    let parent = locations[0].root.parent().unwrap();
    let entries: Vec<_> = locations
        .iter()
        .map(|l| json!({"id": l.id, "old_id": "source", "root": l.root}))
        .collect();
    std::fs::write(
        ledger.join(format!("{id}.json")),
        json!({
            "version": 2, "id": id, "backupId": "backup",
            "stage": parent.join(format!(".kinshoko-restore-{id}.incomplete")),
            "libraries": entries,
            "groups": []
        })
        .to_string(),
    )
    .unwrap();
    kinshoko_core::backup::PendingRestore {
        id,
        libraries: locations.to_vec(),
    }
}

#[test]
fn unregister_cancels_even_a_restored_library_already_inspected_for_registration() {
    use kinshoko_core::backup::pending_restores;
    use std::fs;
    use tauri::async_runtime::block_on;

    let (dir, state) = state();
    let device = state.device_dir().to_path_buf();
    let groups = ReferenceGroups::open(&device.join("reference-groups")).unwrap();
    let restored = Library::create(&dir.path().join("copy"), "copy").unwrap();
    let info = restored.info().clone();
    drop(restored);
    let batch = write_pending(
        &device,
        &[kinshoko_core::RestoredLocation {
            id: info.id.clone(),
            root: info.root.clone(),
        }],
    );
    let path = device
        .join("reference-groups/restore-transactions")
        .join(format!("{}.json", batch.id));
    let build = |state| {
        mock_builder()
            .manage(state)
            .manage(AppNotices::<MockRuntime>::new(vec![]))
            .build(mock_context(noop_assets()))
            .unwrap()
    };
    let app = build(state);
    let handle = app.handle();
    let mut stale = pending_restores(&groups).unwrap().remove(0);
    let (inspected, failures) = DeviceLibraries::inspect_restored(&[], &stale.libraries);
    assert!(failures.is_empty());

    // 网络盘核对已经完成，提交前画师自行登记。日志拒写时先保留登记，允许重试。
    let manual_register = |app: &AppHandle<MockRuntime>| {
        workspace_session(app)
            .with_libraries(|libraries| libraries.register(&info.root))
            .unwrap();
    };
    manual_register(handle);
    let blocker = path.with_extension("json.tmp");
    fs::create_dir(&blocker).unwrap();
    crate::backup::register_pending(handle, &groups).unwrap();
    assert!(block_on(unregister_library(handle.clone(), info.id.clone())).is_err());
    assert_eq!(registered(handle).unwrap()[0].id, info.id);
    assert_eq!(pending_restores(&groups).unwrap(), [stale.clone()]);
    fs::remove_dir(blocker).unwrap();
    block_on(unregister_library(handle.clone(), info.id.clone())).unwrap();
    assert!(pending_restores(&groups).unwrap().is_empty());
    assert!(
        commit_restored(handle, &groups, &mut stale, inspected)
            .unwrap()
            .is_none()
    );
    assert!(registered(handle).unwrap().is_empty());
    drop(app);

    let restarted = build(LibraryState::new(device, SafeMode::from(true)));
    let handle = restarted.handle();
    crate::backup::register_pending(handle, &groups).unwrap();
    assert!(registered(handle).unwrap().is_empty());
    manual_register(handle);
    assert_eq!(registered(handle).unwrap()[0].id, info.id);
}
