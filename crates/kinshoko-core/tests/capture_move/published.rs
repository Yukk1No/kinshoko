//! B 已发布、整笔移动还没做完（参考组、截图历史、回收 A 还在后面）：B 收下的那张仍由这次移动锁着。

use std::sync::{Arc, Mutex};

use kinshoko_core::library::{ImportOptions, ImportSource, SaveDestination};

use super::cross::{assert_moved, collected_in_two_groups};
use super::support::*;

#[test]
fn a_published_target_still_refuses_the_same_content_into_another_folder() {
    let w = World::new();
    let (capture, members, placement, old) = collected_in_two_groups(&w, 61);
    let mine = w.folder(&w.b, "画师自己的");
    let file = w.host.history.lock().unwrap().file(&capture).unwrap();
    let (b, into) = (
        w.lib(&w.b),
        SaveDestination {
            library_id: w.b.clone(),
            folder_id: Some(mine),
        },
    );
    // B 已发布、参考组已改，截图历史还没换：此刻有人把同一内容导进 B 的另一个文件夹。
    w.host.before("history", 3, move |_| {
        b.import_to(
            ImportSource { paths: vec![file] },
            ImportOptions::default(),
            &into,
        )
        .unwrap()
        .wait();
    });
    w.run(&placement, &w.dest(&w.b, None), "same-content")
        .unwrap();
    let new = assert_moved(&w, &capture, &members, &old, None);
    assert!(
        w.folders_of(&w.b, &new.image_id).is_empty(),
        "回执说的未归类与库里一致"
    );
}

#[test]
fn a_published_targets_folder_cannot_be_deleted_until_the_move_finishes() {
    let w = World::new();
    let (_, _, placement, _) = collected_in_two_groups(&w, 62);
    let parent = w.folder(&w.b, "人体");
    let poses = w.lib(&w.b).create_folder("姿势", Some(&parent)).unwrap();
    let deleted: Arc<Mutex<Vec<bool>>> = Arc::default();
    let (slot, b, folders) = (deleted.clone(), w.lib(&w.b), [poses.clone(), parent]);
    w.host.before("history", 3, move |_| {
        for folder in &folders {
            slot.lock().unwrap().push(b.delete_folder(folder).is_ok());
        }
    });
    let new = moved_reference(
        &w.run(&placement, &w.dest(&w.b, Some(&poses)), "folder-published")
            .unwrap(),
    );
    assert_eq!(*deleted.lock().unwrap(), [false, false]);
    assert_eq!(w.folders_of(&w.b, &new.image_id), [poses]);
}
