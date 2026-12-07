//! 换位置预留着的图，Eagle 重导不刷新它（#149）：刷新会改它的文件夹，回执说的位置就不对了。

use kinshoko_core::Library;
use kinshoko_core::library::{ImportOutcome, ImportSource};
use serde_json::json;

use crate::eagle_fixture as eagle;

#[test]
fn a_reimport_leaves_an_eagle_image_alone_while_a_move_holds_it() {
    let dir = tempfile::tempdir().unwrap();
    let mut fixture = eagle::build(&dir.path().join("主库.library"), "4.0.0", 3);
    let root = dir.path().join("kinshoko");
    let library = Library::create(&root, "B").unwrap();
    let import = |library: &Library| {
        library
            .import(ImportSource {
                paths: vec![fixture.root.clone()],
            })
            .wait()
    };
    import(&library);
    // 第三个条目不在任何文件夹里：换位置要把它当作“未归类”里的同内容复用。
    let external = fixture.items[2]["id"].as_str().unwrap().to_owned();
    let image = library.eagle_sources().unwrap()[0]
        .bindings
        .iter()
        .find(|b| b.external_id == external)
        .unwrap()
        .image_id
        .clone();
    assert!(library.image(&image).unwrap().folders.is_empty());

    // 目标库已收下、还锁着这张（整笔移动还没做完）。
    let db = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
    db.execute(
        "INSERT INTO capture_move (operation_id, role, phase, placement_id, image_id, sha256,
                                   detail, recorded_at)
         SELECT 'held', 'target', 'published', 'p', id, sha256, '{}', 0 FROM image WHERE id = ?1",
        [&image],
    )
    .unwrap();

    // 此刻 Eagle 里把它放进了文件夹，又重导一次。
    let mut item = fixture.items[2].clone();
    item["folders"] = json!(["GIRL"]);
    fixture.items[2] = item;
    fixture.save_item(2);
    let report = import(&library);
    assert!(
        !report.items.iter().any(
            |i| matches!(&i.outcome, ImportOutcome::Refreshed { image_id } if *image_id == image)
        ),
        "{report:?}"
    );
    assert!(
        library.image(&image).unwrap().folders.is_empty(),
        "锁着的那张不多出文件夹"
    );
}
