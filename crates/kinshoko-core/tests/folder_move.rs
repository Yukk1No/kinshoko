//! 移到文件夹：离开正看着的那一支，返回的记录能原样放回。

use kinshoko_core::library::{Error, ImageEdit, Library};

use super::organize::library_with;

fn put(library: &Library, id: &str, folder: &str) {
    let edit = ImageEdit::AddToFolder {
        folder_id: folder.to_owned(),
    };
    library.edit(&[id.to_owned()], &[edit]).unwrap();
}

/// 这张图直接所在的文件夹名，按名称排序。
fn folders(library: &Library, id: &str) -> Vec<String> {
    let detail = library.image(id).unwrap();
    detail.folders.into_iter().map(|f| f.name).collect()
}

/// 从“人物”移到“场景”：直接在“人物”和在它子文件夹里的都离开，这一支之外的归属不动。
#[test]
fn moving_leaves_the_viewed_branch_and_keeps_other_folders() {
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with(dir.path(), 3);
    let people = library.create_folder("people", None).unwrap();
    let hands = library.create_folder("hands", Some(&people)).unwrap();
    let scene = library.create_folder("scene", None).unwrap();
    let keep = library.create_folder("keep", None).unwrap();
    put(&library, &ids[0], &people);
    put(&library, &ids[0], &hands);
    put(&library, &ids[0], &keep);
    put(&library, &ids[1], &hands);
    put(&library, &ids[1], &scene);
    put(&library, &ids[2], &scene);

    let moves = library.move_to_folder(&ids, &scene, Some(&people)).unwrap();

    assert_eq!(folders(&library, &ids[0]), ["keep", "scene"]);
    assert_eq!(folders(&library, &ids[1]), ["scene"]);
    assert_eq!(folders(&library, &ids[2]), ["scene"]);
    let touched: Vec<_> = moves.iter().map(|m| m.image_id.clone()).collect();
    assert_eq!(touched, ids[..2]);

    library.undo_folder_move(&moves).unwrap();
    assert_eq!(folders(&library, &ids[0]), ["hands", "keep", "people"]);
    assert_eq!(folders(&library, &ids[1]), ["hands", "scene"]);
    assert_eq!(folders(&library, &ids[2]), ["scene"]);
}

/// 撤销前文件夹被删了：目标不在了照样放回；原来的不在了整批不做。
#[test]
fn undoing_a_move_needs_only_the_original_folders() {
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with(dir.path(), 1);
    let people = library.create_folder("people", None).unwrap();
    let scene = library.create_folder("scene", None).unwrap();
    let keep = library.create_folder("keep", None).unwrap();
    put(&library, &ids[0], &people);

    let moves = library.move_to_folder(&ids, &scene, Some(&people)).unwrap();
    library.delete_folder(&scene).unwrap();
    library.undo_folder_move(&moves).unwrap();
    assert_eq!(folders(&library, &ids[0]), ["people"]);

    let moves = library.move_to_folder(&ids, &keep, Some(&people)).unwrap();
    library.delete_folder(&people).unwrap();
    let undone = library.undo_folder_move(&moves);
    assert!(matches!(undone, Err(Error::UnknownFolder)));
    assert_eq!(folders(&library, &ids[0]), ["keep"]);
}

/// 移到正看着的文件夹自己或它的子文件夹：只留在选中的那一个里。
#[test]
fn moving_inside_the_viewed_branch_keeps_only_the_target() {
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with(dir.path(), 1);
    let people = library.create_folder("people", None).unwrap();
    let hands = library.create_folder("hands", Some(&people)).unwrap();
    put(&library, &ids[0], &people);

    library.move_to_folder(&ids, &hands, Some(&people)).unwrap();
    assert_eq!(folders(&library, &ids[0]), ["hands"]);
    library
        .move_to_folder(&ids, &people, Some(&people))
        .unwrap();
    assert_eq!(folders(&library, &ids[0]), ["people"]);
    let again = library
        .move_to_folder(&ids, &people, Some(&people))
        .unwrap();
    assert_eq!(again, []);
}

/// 没有正看着的文件夹时是“加入”，原来的归属都留着；目标不在了整批不做。
#[test]
fn without_a_viewed_folder_membership_is_only_added() {
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with(dir.path(), 1);
    let people = library.create_folder("people", None).unwrap();
    let scene = library.create_folder("scene", None).unwrap();
    put(&library, &ids[0], &people);

    library.move_to_folder(&ids, &scene, None).unwrap();
    assert_eq!(folders(&library, &ids[0]), ["people", "scene"]);
    let gone = library.move_to_folder(&ids, "gone", Some(&people));
    assert!(matches!(gone, Err(Error::UnknownFolder)));
    assert_eq!(folders(&library, &ids[0]), ["people", "scene"]);
}

/// 名单打开后有图进了回收站：不能先删原归属，再因目标拒收回收站里的图而漏放。
#[test]
fn a_trashed_image_aborts_the_whole_move() {
    let dir = tempfile::tempdir().unwrap();
    let (library, ids) = library_with(dir.path(), 2);
    let original = library.create_folder("original", None).unwrap();
    let target = library.create_folder("target", None).unwrap();
    for id in &ids {
        put(&library, id, &original);
    }
    library.edit_batch(&ids[1..], &[ImageEdit::Delete]).unwrap();
    let result = library.move_to_folder(&ids, &target, Some(&original));
    library
        .edit_batch(&ids[1..], &[ImageEdit::Restore])
        .unwrap();
    for id in &ids {
        assert_eq!(folders(&library, id), ["original"]);
    }
    assert!(matches!(result, Err(Error::UnknownImage)));
}
