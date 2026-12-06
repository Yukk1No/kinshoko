use super::savepoint;

#[test]
fn cached_savepoints_isolate_each_item_again_and_again() {
    let mut conn = rusqlite::Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE item (n INTEGER)").unwrap();
    let tx = conn.transaction().unwrap();
    for n in 0..4 {
        savepoint(&tx, "SAVEPOINT import_item").unwrap();
        tx.execute("INSERT INTO item (n) VALUES (?1)", [n]).unwrap();
        // 单数的那条写失败：只撤回它自己。
        if n % 2 == 1 {
            savepoint(&tx, "ROLLBACK TO import_item").unwrap();
        }
        savepoint(&tx, "RELEASE import_item").unwrap();
    }
    tx.commit().unwrap();
    let kept: Vec<i64> = conn
        .prepare("SELECT n FROM item ORDER BY n")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(kept, [0, 2]);
}
