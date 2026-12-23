//! 并发：同一请求两次点、两个请求抢同一张图、扫描与预留之间或决定之后有人用上了这张图、
//! 移动途中的读取（读屏障）、取不到资料库。

use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use super::cross::{assert_moved, collected_in_two_groups};
use super::support::*;
use kinshoko_core::capture_move::{CaptureMoveError, MoveOutcome};
use kinshoko_core::library::{BrowseQuery, ImageEdit, ImportSource};

#[test]
fn the_same_request_clicked_twice_at_once_moves_once() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 50);
    let to = w.dest(&w.b, None);
    let (first, second) = std::thread::scope(|s| {
        let a = s.spawn(|| w.run(&placement, &to, "twice").unwrap());
        let b = s.spawn(|| w.run(&placement, &to, "twice").unwrap());
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!(moved_reference(&first), moved_reference(&second));
    assert_moved(&w, &capture, &members, &old, None);
}

#[test]
fn two_requests_for_the_same_placement_move_it_once() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 51);
    let to = w.dest(&w.b, None);
    let results = std::thread::scope(|s| {
        let a = s.spawn(|| w.run(&placement, &to, "one"));
        let b = s.spawn(|| w.run(&placement, &to, "two"));
        [a.join().unwrap(), b.join().unwrap()]
    });
    let moved = results
        .iter()
        .filter(|r| matches!(r, Ok(MoveOutcome::Moved { .. })))
        .count();
    let refused = results.iter().filter(|r| is_conflict(r)).count();
    assert_eq!((moved, refused), (1, 1), "{results:?}");
    assert_moved(&w, &capture, &members, &old, None);
}

#[test]
fn a_reference_added_between_the_scan_and_the_reservation_is_caught() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 52);
    // 第二次核对引用（预留之后）之前，画师把这张参考图钉进了别的参考组。
    let reference = old.clone();
    w.host.before("desk", 2, move |host| {
        pin_into_new_group(host, "别处", &reference)
    });
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "late-ref"
    )));
    assert!(
        w.images(&w.a)
            .iter()
            .any(|(id, _, t)| *id == old.image_id && !t)
    );
    assert!(w.images(&w.b).is_empty(), "B 零写入");
    assert!(!w.staging_left(&w.b));
    assert!(w.journals().is_empty());
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&old));
    }
    assert_eq!(w.collected_of(&capture), std::slice::from_ref(&old));
    // 预留已撤回：A 那张图又能编辑了。
    w.edit(
        &w.a,
        &old.image_id,
        kinshoko_core::library::ImageEdit::SetNote { text: "x".into() },
    );
}

#[test]
fn a_reference_added_after_the_decision_keeps_as_image_in_place() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 53);
    // 已决定、B 已发布、参考组已改：回收 A 之前的最后一次核对时，别处用上了 A 那张。
    let reference = old.clone();
    w.host.before("desk", 4, move |host| {
        pin_into_new_group(host, "别处", &reference)
    });
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "kept").unwrap());
    // 这次收藏的都改到了 B；A 那张留着给新的引用，不再算这次收藏的。
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&new));
    }
    assert_eq!(w.collected_of(&capture), std::slice::from_ref(&new));
    assert!(
        w.images(&w.a)
            .iter()
            .any(|(id, _, t)| *id == old.image_id && !t)
    );
    assert_eq!(w.originals(&w.a).len(), 1);
    assert!(w.lib(&w.a).collect_placement(&placement).unwrap().is_none());
    assert_eq!(w.images(&w.b).len(), 1);
    assert!(w.journals().is_empty());
    assert_eq!(w.prepared_rows(&w.a) + w.prepared_rows(&w.b), 0);
}

fn count(library: &kinshoko_core::Library) -> u32 {
    library
        .browse(&BrowseQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 1,
            thumbnail_px: 256,
            sort: None,
        })
        .unwrap()
        .total
}

/// 读取线程：A 还有没有那张、A 与 B 各几张。
type Reader = JoinHandle<(bool, u32, u32)>;

#[test]
fn a_read_during_the_publication_waits_and_sees_the_after_state() {
    let w = World::new();
    let (_, _, placement, old) = collected_in_two_groups(&w, 54);
    let reader: Arc<Mutex<Option<Reader>>> = Arc::default();
    let slot = reader.clone();
    let image = old.image_id.clone();
    // 截图历史替换这次的关联之前：B 已发布、参考组已改，A 那张还在。此刻别的线程来读两个库。
    w.host.before("history", 3, move |host| {
        let a = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "A")
            .unwrap()
            .clone();
        let b = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "B")
            .unwrap()
            .clone();
        *slot.lock().unwrap() = Some(std::thread::spawn(move || {
            (a.image(&image).is_ok(), count(&a), count(&b))
        }));
    });
    w.run(&placement, &w.dest(&w.b, None), "barrier").unwrap();
    let (a_still_has_it, in_a, in_b) = reader.lock().unwrap().take().unwrap().join().unwrap();
    assert!(!a_still_has_it, "读到的是做完以后的 A");
    assert_eq!((in_a, in_b), (0, 1), "不会同时看到 A 与 B 各有一张");
}

#[test]
fn an_unregistered_library_moves_nothing() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 55);
    w.host.offline.lock().unwrap().insert(w.b.clone());
    let result = w.run(&placement, &w.dest(&w.b, None), "gone");
    assert!(
        matches!(result, Err(CaptureMoveError::Unavailable(_))),
        "{result:?}"
    );
    w.host.offline.lock().unwrap().clear();
    assert!(w.images(&w.b).is_empty());
    assert!(w.journals().is_empty());
    for member in &members {
        assert_eq!(w.source_of(member), library_member(&old));
    }
    // 凭据还在：库回来以后照样能换。
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "back").unwrap());
    assert_eq!(w.collected_of(&capture), [new]);
}

#[test]
fn a_reused_image_in_b_cannot_be_deleted_while_the_move_holds_it() {
    let w = World::new();
    let (capture, _, placement, _) = collected_in_two_groups(&w, 56);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    w.lib(&w.b)
        .import(ImportSource { paths: vec![file] })
        .wait();
    let existing = w.images(&w.b)[0].0.clone();
    let deleted: Arc<Mutex<Option<bool>>> = Arc::default();
    let (slot, id) = (deleted.clone(), existing.clone());
    // 两库都已预留：B 那张要被这次复用，此刻别处想把它移进回收站。
    w.host.before("desk", 2, move |host| {
        let b = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "B")
            .unwrap()
            .clone();
        *slot.lock().unwrap() = Some(b.edit(&[id], &[ImageEdit::Delete]).is_ok());
    });
    let new = moved_reference(
        &w.run(&placement, &w.dest(&w.b, None), "reuse-held")
            .unwrap(),
    );
    assert_eq!(*deleted.lock().unwrap(), Some(false), "预留中的 B 图不能删");
    assert_eq!(new.image_id, existing);
    assert!(w.images(&w.b).iter().all(|(_, _, trashed)| !trashed));
}

#[test]
fn a_reference_added_between_the_last_check_and_the_release_is_refused() {
    let w = World::new();
    let (_, _, placement, old) = collected_in_two_groups(&w, 57);
    let added: Arc<Mutex<Option<Result<(), kinshoko_core::error_projection::ErrorKind>>>> =
        Arc::default();
    let (slot, reference) = (added.clone(), old.clone());
    // 最后一次核对引用已过、A 还没回收：这时别处想把 A 那张加进参考组。
    w.host.before("history", 4, move |host| {
        let mut pins = [reference_pin("late", &reference)];
        let mut history = host.history.lock().unwrap();
        let saved = save_group_with_history(&host.groups, &mut history, "迟到", &mut pins);
        *slot.lock().unwrap() = Some(
            saved
                .map(drop)
                .map_err(kinshoko_core::error_projection::ErrorKind::from),
        );
    });
    w.run(&placement, &w.dest(&w.b, None), "late-add").unwrap();
    assert_eq!(
        *added.lock().unwrap(),
        Some(Err(
            kinshoko_core::error_projection::ErrorKind::CaptureMoveConflict
        )),
        "移走途中不能再引用 A 那张：按移动冲突拒绝"
    );
    assert!(w.images(&w.a).iter().all(|(id, ..)| *id != old.image_id));
    for summary in w.host.groups.list().unwrap() {
        let group = w.host.groups.get(&summary.id).unwrap();
        assert!(
            group
                .members
                .iter()
                .all(|m| m.source != library_member(&old)),
            "没有指着已回收图的成员"
        );
    }
}

#[test]
fn bs_destination_folder_cannot_be_deleted_while_the_move_is_prepared() {
    let w = World::new();
    let (_, _, placement, _) = collected_in_two_groups(&w, 58);
    let parent = w.folder(&w.b, "人体");
    let poses = w.lib(&w.b).create_folder("姿势", Some(&parent)).unwrap();
    let deleted: Arc<Mutex<Vec<bool>>> = Arc::default();
    let (slot, folders) = (deleted.clone(), [poses.clone(), parent.clone()]);
    // 两库都已预留：此刻别处删 B 的目标文件夹，或它的上级。
    w.host.before("desk", 2, move |host| {
        let b = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "B")
            .unwrap()
            .clone();
        for folder in &folders {
            slot.lock().unwrap().push(b.delete_folder(folder).is_ok());
        }
    });
    let new = moved_reference(
        &w.run(&placement, &w.dest(&w.b, Some(&poses)), "folder-held")
            .unwrap(),
    );
    assert_eq!(
        *deleted.lock().unwrap(),
        [false, false],
        "目标文件夹与上级都删不掉"
    );
    assert_eq!(w.folders_of(&w.b, &new.image_id), [poses]);
}

#[test]
fn bs_published_image_stays_locked_until_the_whole_move_finishes() {
    let w = World::new();
    let (_, _, placement, _) = collected_in_two_groups(&w, 59);
    let deleted: Arc<Mutex<Option<bool>>> = Arc::default();
    let slot = deleted.clone();
    // B 已发布、参考组已改，截图历史还没换、A 还没回收：此刻别处想删 B 那张。
    w.host.before("history", 3, move |host| {
        let b = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "B")
            .unwrap()
            .clone();
        let db =
            rusqlite::Connection::open(host.roots[&b.info().id].join("library.sqlite")).unwrap();
        let id: String = db
            .query_row("SELECT id FROM image", [], |r| r.get(0))
            .unwrap();
        *slot.lock().unwrap() = Some(b.edit(&[id], &[ImageEdit::Delete]).is_ok());
    });
    let new = moved_reference(
        &w.run(&placement, &w.dest(&w.b, None), "published-held")
            .unwrap(),
    );
    assert_eq!(
        *deleted.lock().unwrap(),
        Some(false),
        "做完之前 B 那张删不掉"
    );
    assert_eq!(
        w.images(&w.b),
        [(new.image_id.clone(), w.images(&w.b)[0].1.clone(), false)]
    );
    // 做完以后放开。
    w.edit(
        &w.b,
        &new.image_id,
        ImageEdit::SetNote {
            text: "能改".into(),
        },
    );
}

/// 打标线程看到的：结果收下了没有、此刻待打标的图。
type TaggingSeen = (bool, Vec<String>);

#[test]
fn a_rating_arriving_while_the_source_is_reserved_waits_for_the_move() {
    use kinshoko_core::library::{
        ContentRating, FactSource, RatingFact, SourceTag, TagNamespace, TagRef, TaggingResult,
    };
    let w = World::new();
    let (_, _, placement, old) = collected_in_two_groups(&w, 60);
    let model = FactSource::model("test-model");
    let outcome: Arc<Mutex<Option<TaggingSeen>>> = Arc::default();
    let (slot, image, source) = (outcome.clone(), old.image_id.clone(), model.clone());
    // 两库都已预留：后台打标这时才交回 A 那张的结果（explicit）。
    w.host.before("desk", 2, move |host| {
        let a = host
            .libraries
            .lock()
            .unwrap()
            .values()
            .find(|l| l.info().name == "A")
            .unwrap()
            .clone();
        let result = TaggingResult {
            tags: vec![SourceTag {
                tag: TagRef::External {
                    namespace: TagNamespace::General,
                    name: "blue_eyes".into(),
                },
                score: Some(0.9),
            }],
            rating: Some(RatingFact {
                rating: ContentRating::Explicit,
                score: Some(0.9),
            }),
        };
        let committed = a.commit_tagging_result(&source, &image, &result).is_ok();
        *slot.lock().unwrap() = Some((committed, a.images_to_tag(&source, 10).unwrap()));
    });
    let new = moved_reference(&w.run(&placement, &w.dest(&w.b, None), "tagging").unwrap());
    let (committed, pending) = outcome.lock().unwrap().take().unwrap();
    assert!(!committed, "预留中的图不收打标结果");
    assert!(!pending.contains(&old.image_id), "预留中的图不排进打标");
    // B 那张没有打标记录：由 B 重新打标，不会被当成已打完。
    assert!(
        w.lib(&w.b)
            .images_to_tag(&model, 10)
            .unwrap()
            .contains(&new.image_id)
    );
}

#[test]
fn undoing_a_folder_deletion_cannot_put_bs_reserved_image_back() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 63);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    let b = w.lib(&w.b);
    b.import(kinshoko_core::library::ImportSource { paths: vec![file] })
        .wait();
    let existing = w.images(&w.b)[0].0.clone();
    let mine = w.folder(&w.b, "画师自己的");
    w.edit(
        &w.b,
        &existing,
        ImageEdit::AddToFolder {
            folder_id: mine.clone(),
        },
    );
    // 文件夹删掉后那张图不在任何文件夹里：移到未归类时复用它。
    let deleted = b.delete_folder(&mine).unwrap();
    let restored: Arc<Mutex<Option<bool>>> = Arc::default();
    let slot = restored.clone();
    // 两库都已预留：此刻撤销删除文件夹。
    w.host.before("desk", 2, move |_| {
        *slot.lock().unwrap() = Some(b.restore_folder(deleted).is_ok());
    });
    w.run(&placement, &w.dest(&w.b, None), "restore-folder")
        .unwrap();
    assert_eq!(*restored.lock().unwrap(), Some(false), "撤销被拒");
    let new = assert_moved(&w, &capture, &members, &old, None);
    assert_eq!(new.image_id, existing);
    assert!(
        w.folders_of(&w.b, &existing).is_empty(),
        "回执说的未归类与库里一致"
    );
}

#[test]
fn a_subscription_relocation_leaves_bs_reserved_image_alone() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 64);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    let b = w.lib(&w.b);
    b.import(ImportSource { paths: vec![file] }).wait();
    let existing = w.images(&w.b)[0].0.clone();
    let trashed: Arc<Mutex<Option<bool>>> = Arc::default();
    let (slot, id) = (trashed.clone(), existing.clone());
    // 两库都已预留：此刻订阅搬家想把 B 里那张“没动过”的图回收掉。
    w.host.before("desk", 2, move |_| {
        let done = b
            .trash_moved_if_untouched(&id, &[kinshoko_core::library::FactSource::file()])
            .unwrap();
        *slot.lock().unwrap() = Some(done);
    });
    w.run(&placement, &w.dest(&w.b, None), "relocate").unwrap();
    assert_eq!(*trashed.lock().unwrap(), Some(false), "锁着的图当作动过");
    let new = assert_moved(&w, &capture, &members, &old, None);
    assert_eq!(new.image_id, existing);
}

#[test]
fn undoing_a_subscription_relocation_keeps_bs_reserved_image_whole() {
    let w = World::new();
    let (capture, _, placement, old) = collected_in_two_groups(&w, 65);
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    let b = w.lib(&w.b);
    b.import(ImportSource { paths: vec![file] }).wait();
    let existing = w.images(&w.b)[0].0.clone();
    let undone: Arc<Mutex<Option<bool>>> = Arc::default();
    let (slot, id, reference) = (undone.clone(), existing.clone(), old.clone());
    // 两库都已预留：此刻撤销一次订阅搬家，要去掉 B 里那张图的来源并回收它；
    // 画师又把参考图钉进了别的参考组，这次换位置随后撤回。
    w.host.before("desk", 2, move |host| {
        let layers = [kinshoko_core::library::FactSource::file()];
        let result = b.undo_receive_moved(&id, &layers, true, false);
        *slot.lock().unwrap() = Some(matches!(
            result,
            Err(kinshoko_core::library::Error::CaptureMoveConflict)
        ));
        pin_into_new_group(host, "别处", &reference)
    });
    assert!(is_conflict(&w.run(
        &placement,
        &w.dest(&w.b, None),
        "undo-held"
    )));
    assert_eq!(*undone.lock().unwrap(), Some(true), "锁着的图不撤");
    let layers: i64 = w
        .db(&w.b)
        .query_row(
            "SELECT COUNT(*) FROM image_source WHERE image_id = ?1",
            [&existing],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(layers, 1, "B 那张图的来源原样留着");
}
