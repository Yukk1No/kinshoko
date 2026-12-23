//! 移到文件夹：离开正看着的那一支，返回的记录能原样放回。

use kinshoko_core::library::{Error, FolderMove, ImageEdit, Library};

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
    let mut both = vec![people.clone(), hands.clone()];
    both.sort();
    assert_eq!(
        moves,
        [
            FolderMove {
                image_id: ids[0].clone(),
                added: true,
                left: both,
            },
            FolderMove {
                image_id: ids[1].clone(),
                added: false,
                left: vec![hands.clone()],
            },
        ]
    );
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
