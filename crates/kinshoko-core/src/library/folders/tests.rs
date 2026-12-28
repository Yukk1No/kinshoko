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
