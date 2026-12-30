//! 整理与永久删除失败时送到界面的错误代码、运行日志的原文与写入通知（#869）。
//! 仅在需要核对参考组时装配桌面状态；命令只向活动资料库 A 取可写句柄。

use serde_json::{Value, json};

use super::super::tests::{CommandFixture, command_fixture, rejected, run, unknown_library};
use super::*;

/// 第一张在回收站里，第二张没有。
fn fixture() -> CommandFixture {
    let fixture = command_fixture(true, &[10, 200]);
    fixture
        .writer()
        .edit(&fixture.ids[..1], &[ImageEdit::Delete])
        .unwrap();
    fixture
}

fn target(fixture: &CommandFixture, library_id: &str) -> LibraryTarget {
    LibraryTarget {
        library_id: library_id.into(),
        image_id: fixture.ids[0].clone(),
    }
}

fn not_ready() -> (Value, String) {
    (
        json!({ "code": "referenceGroupsNotReady" }),
        groups_not_ready().to_string(),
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
/// 都不发通知。参考组就绪后重试，只有确认删除才发写入通知。
#[test]
fn deletion_waits_for_reference_groups() {
    let fixture = fixture();
    let library_id = || fixture.library_id.clone();
    let trashed = || vec![fixture.ids[0].clone()];
    let preview = || {
        run(preview_permanent_delete(
            fixture.handle(),
            library_id(),
            trashed(),
        ))
    };
    let error = preview().unwrap_err();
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

    attach_group_using_trashed_image(&fixture);
    let preview = preview().unwrap();
    assert_eq!(preview.image_ids, trashed());
    assert_eq!(preview.groups[0].image_ids, trashed());
    let batch = run(preview_permanent_delete_batch(
        fixture.handle(),
        vec![target(&fixture, &fixture.library_id)],
    ))
    .unwrap();
    assert_eq!(batch[0].preview.as_ref(), Some(&preview));
    assert_eq!(fixture.writes(), 0);
    run(permanent_delete(
        fixture.handle(),
        library_id(),
        preview.image_ids,
        preview.token,
    ))
    .unwrap();
    assert_eq!(fixture.writes(), 1);
    assert!(matches!(
        fixture.writer().image(&fixture.ids[0]),
        Err(kinshoko_core::library::Error::UnknownImage)
    ));
}

fn attach_group_using_trashed_image(fixture: &CommandFixture) {
    use kinshoko_core::desktop::{CaptureHistory, SavedPin};
    use kinshoko_core::library::ReferenceImage;
    use kinshoko_core::reference_groups::Desk;

    let dir = fixture._dir.path();
    let a = &fixture.library_id;
    let groups = ReferenceGroups::open(&dir.join("groups")).unwrap();
    let mut history = CaptureHistory::open(&dir.join("captures")).unwrap();
    let mut desk = Desk::open(dir, groups.clone(), &mut history).unwrap();
    let image = ReferenceImage {
        id: fixture.ids[0].clone(),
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
        groups,
        dir.join("captures"),
    ));
}

#[test]
fn empty_trash_preview_only_names_currently_visible_images_and_groups() {
    let fixture = fixture();
    attach_group_using_trashed_image(&fixture);
    let dir = fixture._dir.path();
    let state = fixture.app.state::<LibraryState>();
    let a = &fixture.library_id;
    let hidden = &fixture.ids[0];
    let visible = &fixture.ids[1];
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
    let imported = other
        .import(ImportSource {
            paths: vec![dir.join("200.png")],
        })
        .wait();
    let visible_copy = imported.items[0].outcome.image_id().unwrap().to_owned();
    other
        .edit(std::slice::from_ref(&visible_copy), &[ImageEdit::Delete])
        .unwrap();
    // Keep the mock shell on A; this fixture does not install background tagging.
    state
        .session
        .with_libraries(|device| device.switch(a))
        .unwrap();
    let after = preview();
    assert_eq!(after.image_ids, std::slice::from_ref(visible));
    assert!(after.groups.is_empty());
    let writes = fixture.writes();
    let expected = run(preview_permanent_delete(
        fixture.handle(),
        a.clone(),
        vec![visible.clone()],
    ))
    .unwrap();
    assert_eq!(after, expected);
    assert_eq!(fixture.writes(), writes);
    let batch = run(preview_empty_trash_batch(
        fixture.handle(),
        vec![a.clone(), other.info().id, "missing".into()],
    ))
    .unwrap();
    assert_eq!(batch.len(), 2);
    let preview_for = |id: &str| {
        batch
            .iter()
            .find(|item| item.library_id == id)
            .unwrap()
            .preview
            .as_ref()
            .unwrap()
    };
    assert_eq!(preview_for(a), &after);
    assert_eq!(preview_for(&other.info().id).image_ids, [visible_copy]);
    let subset = run(preview_empty_trash_batch(fixture.handle(), vec![a.clone()])).unwrap();
    assert_eq!(subset.len(), 1);
    assert_eq!(subset[0].library_id, *a);
    assert_eq!(fixture.writes(), writes);
}

/// 跨资料库：每个资料库各报各的原因，整条命令照常返回；全部失败时不发通知。
#[test]
fn batches_list_each_library_and_announce_nothing_when_all_fail() {
    let fixture = fixture();
    let a = fixture.library_id.as_str();
    let targets = vec![target(&fixture, a), target(&fixture, "missing")];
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
