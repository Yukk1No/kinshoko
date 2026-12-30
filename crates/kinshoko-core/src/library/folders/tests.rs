use std::sync::Mutex;
use std::sync::mpsc;
use std::time::Duration;

use super::super::{ImportOptions, ImportSource, Library, SaveDestination};
use super::{Error, tree};

type Hook = Box<dyn FnOnce() + Send>;
/// 删除某个文件夹、核对完“是否正在接收导入”之后要做的事（按文件夹 id，测试并行时互不影响）。
static AFTER_CHECK: Mutex<Vec<(String, Hook)>> = Mutex::new(Vec::new());

pub(super) fn after_receiving_check(folder: &str) {
    let hook = {
        let mut hooks = AFTER_CHECK.lock().unwrap_or_else(|e| e.into_inner());
        hooks
            .iter()
            .position(|(id, _)| id == folder)
            .map(|at| hooks.swap_remove(at).1)
    };
    if let Some(hook) = hook {
        hook();
    }
}

fn generated_tree_db(n: usize) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE folder (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            parent_id TEXT REFERENCES folder(id),
            ord INTEGER NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE image (id TEXT PRIMARY KEY, deleted_at INTEGER);
        CREATE TABLE folder_member (folder_id TEXT NOT NULL, image_id TEXT NOT NULL);",
    )
    .unwrap();
    let tx = conn.unchecked_transaction().unwrap();
    for i in 0..n {
        let id = format!("f{i:08}");
        let parent = (i > 0).then(|| format!("f{:08}", (i - 1) / 8));
        tx.execute(
            "INSERT INTO folder (id, name, parent_id, ord, created_at) VALUES (?1, ?2, ?3, 0, 0)",
            rusqlite::params![id, format!("folder {i:08}"), parent],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    conn
}

fn legacy_build(
    parent: Option<&str>,
    rows: &[(String, String, Option<String>)],
    counts: &std::collections::HashMap<String, u32>,
) -> Vec<super::FolderNode> {
    rows.iter()
        .filter(|(_, _, p)| p.as_deref() == parent)
        .map(|(id, name, _)| super::FolderNode {
            id: id.clone(),
            name: name.clone(),
            count: counts.get(id).copied().unwrap_or(0),
            children: legacy_build(Some(id), rows, counts),
        })
        .collect()
}

#[test]
fn folder_structure_needs_no_image_or_membership_tables() {
    let conn = generated_tree_db(12);
    let expected = tree(&conn, "1").unwrap();
    conn.execute_batch("DROP TABLE folder_member; DROP TABLE image")
        .unwrap();
    assert_eq!(super::structure(&conn).unwrap(), expected);
}

#[test]
fn bucketed_tree_matches_the_previous_complete_tree() {
    for n in [100_usize, 1_000, 10_000] {
        let conn = generated_tree_db(n);
        let rows: Vec<(String, String, Option<String>)> = conn
            .prepare("SELECT id, name, parent_id FROM folder ORDER BY ord, created_at, id")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let expected = legacy_build(None, &rows, &std::collections::HashMap::new());
        assert_eq!(tree(&conn, "1 = 1").unwrap(), expected, "{n} nodes");
    }
}

/// 删除核对完、还没提交时开始一次导入到这个文件夹：两者不能都成功。导入要么先登记（删除被拒），
/// 要么等删除提交后再核对保存位置（导入不开始），不会出现删除成功、导入的每一项都落不进去。
#[test]
fn an_import_started_while_its_folder_is_being_deleted_does_not_start() {
    let dir = tempfile::tempdir().unwrap();
    let library = std::sync::Arc::new(Library::create(&dir.path().join("lib"), "库").unwrap());
    let folder = library.create_folder("手部", None).unwrap();
    let destination = SaveDestination {
        library_id: library.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let (started_tx, started) = mpsc::channel();
    let (import_tx, import) = mpsc::channel();
    {
        let (library, destination) = (library.clone(), destination.clone());
        AFTER_CHECK.lock().unwrap().push((
            folder.clone(),
            Box::new(move || {
                std::thread::spawn(move || {
                    let task = library.import_to(
                        ImportSource {
                            paths: vec!["不存在.png".into()],
                        },
                        ImportOptions::default(),
                        &destination,
                    );
                    let _ = started_tx.send(());
                    let _ = import_tx.send(task.map(|task| task.wait()));
                });
                // 导入能在删除提交前开始就让它开始；被挡住时等一会儿再提交。
                let _ = started.recv_timeout(Duration::from_millis(500));
            }),
        ));
    }
    let deleted = library.delete_folder(&folder);
    let imported = import.recv().unwrap();
    match (&deleted, &imported) {
        (Ok(_), Err(Error::UnknownFolder)) | (Err(Error::FolderReceivingImport), Ok(_)) => {}
        other => panic!("删除与导入交错：{other:?}"),
    }
}

#[test]
fn folders_deep_move_rejects_cycle_and_restores_parent_first() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "test").unwrap();
    let root = lib.create_folder("root", None).unwrap();
    let mut leaf = root.clone();
    for _ in 0..128 {
        leaf = lib.create_folder("child", Some(&leaf)).unwrap();
    }
    assert!(matches!(
        lib.move_folder(&root, Some(&leaf), 0),
        Err(Error::FolderCycle)
    ));
    let deleted = lib.delete_folder(&root).unwrap();
    assert_eq!(deleted.folders.len(), 129);
    lib.restore_folder(deleted).unwrap();
    lib.move_folder(&leaf, None, 0).unwrap();
    assert_eq!(lib.sidebar().unwrap().folders[0].id, leaf);
}

#[test]
fn sidebar_counts_each_image_once_for_totals_with_many_folders() {
    use rusqlite::functions::FunctionFlags;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let conn = generated_tree_db(10_000);
    conn.execute_batch(
        "INSERT INTO image VALUES ('live',NULL),('hidden',NULL),('trash',1);
         INSERT INTO folder_member SELECT folder, image.id FROM
            (SELECT id AS folder FROM folder WHERE parent_id IS NOT NULL) JOIN image;",
    )
    .unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let seen = calls.clone();
    conn.create_scalar_function("visible", 1, FunctionFlags::default(), move |ctx| {
        seen.fetch_add(1, Ordering::Relaxed);
        Ok(ctx.get::<String>(0)? != "hidden")
    })
    .unwrap();
    let sidebar = super::super::sidebar::project(&conn, "visible(image.id)").unwrap();
    assert_eq!((sidebar.all, sidebar.trash), (1, 1));
    assert_eq!(sidebar.folders[0].count, 0);
    let mut pending = vec![&sidebar.folders[0]];
    let mut total = 0;
    while let Some(node) = pending.pop() {
        total += node.count;
        pending.extend(&node.children);
    }
    assert_eq!(total, 9_999);
    assert!(calls.load(Ordering::Relaxed) <= 3 + 3 * 9_999);
}

#[test]
fn placement_batch_survives_folder_undo_in_recorded_order() {
    use super::super::CollectPlacement;

    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "test").unwrap();
    let folder = lib.create_folder("batch", None).unwrap();
    let destination = SaveDestination {
        library_id: lib.info().id.clone(),
        folder_id: Some(folder.clone()),
    };
    let paths: Vec<_> = (0..12)
        .map(|i| {
            let path = dir.path().join(format!("{i}.png"));
            image::RgbImage::from_pixel(4, 4, image::Rgb([i, 0, 0]))
                .save(&path)
                .unwrap();
            path
        })
        .collect();
    let placement = CollectPlacement::new(
        "batch",
        paths
            .iter()
            .enumerate()
            .map(|(i, p)| (p.as_path(), i.to_string())),
    );
    lib.import_placed(ImportSource { paths }, &destination, placement)
        .unwrap()
        .wait();
    let records = lib.collect_placements("batch").unwrap();
    assert_eq!(records.len(), 12);
    assert!(
        records
            .iter()
            .all(|r| r.folder_id.as_ref() == Some(&folder))
    );
    let deleted = lib.delete_folder(&folder).unwrap();
    assert_eq!(deleted.members.len(), 12);
    lib.restore_folder(deleted.clone()).unwrap();
    assert_eq!(lib.sidebar().unwrap().folders[0].count, 12);
    assert_eq!(lib.delete_folder(&folder).unwrap(), deleted);
    assert_eq!(lib.collect_placements("batch").unwrap(), records);
}

#[test]
fn folder_undo_rejects_a_cycle_without_inserting_the_root() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "test").unwrap();
    let root = lib.create_folder("root", None).unwrap();
    let child = lib.create_folder("child", Some(&root)).unwrap();
    let leaf = lib.create_folder("leaf", Some(&child)).unwrap();
    let deleted = lib.delete_folder(&root).unwrap();
    let mut invalid = deleted.clone();
    invalid.folders[1].parent_id = Some(leaf);
    assert!(matches!(
        lib.restore_folder(invalid),
        Err(Error::FolderCycle)
    ));
    lib.restore_folder(deleted).unwrap();
}

#[test]
fn corrupt_cycle_cannot_be_deleted_or_repeat_subtree_matches() {
    let conn = generated_tree_db(3);
    conn.execute_batch(
        "UPDATE folder SET parent_id='f00000001' WHERE id='f00000000';
         INSERT INTO folder_member VALUES ('f00000002','leaf');",
    )
    .unwrap();
    let root = "f00000000";
    assert!(matches!(
        super::subtree(&conn, root),
        Err(Error::FolderCycle)
    ));
    let members = super::super::filter::folder_tree_members("?1");
    let image: String = conn.query_row(&members, [root], |row| row.get(0)).unwrap();
    assert_eq!(image, "leaf");
}

// Moving folders out during Eagle sync can leave gaps in sibling ordinals.
#[test]
fn sparse_sibling_order_survives_append_and_undo() {
    let dir = tempfile::tempdir().unwrap();
    let lib = Library::create(&dir.path().join("lib"), "test").unwrap();
    let root = lib.create_folder("root", None).unwrap();
    let parent = lib.create_folder("parent", Some(&root)).unwrap();
    let child = |name| lib.create_folder(name, Some(&parent)).unwrap();
    let first = child("first");
    let middle = child("middle");
    let last = child("last");
    let db = rusqlite::Connection::open(lib.info().root.join("library.sqlite")).unwrap();
    db.execute("UPDATE folder SET ord=ord*4 WHERE parent_id=?1", [&parent])
        .unwrap();
    let order = || {
        super::structure(&db).unwrap()[0].children[0]
            .children
            .iter()
            .map(|node| node.id.clone())
            .collect::<Vec<_>>()
    };
    let appended = child("appended");
    let expected = [first, middle.clone(), last, appended];
    assert_eq!(order(), expected);
    lib.restore_folder(lib.delete_folder(&middle).unwrap())
        .unwrap();
    assert_eq!(order(), expected);
}
