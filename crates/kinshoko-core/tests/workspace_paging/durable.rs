use super::*;

#[test]
fn a_reopened_wall_reuses_the_global_order_and_rechecks_every_source() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let shared = files(dir.path(), &[&a, &b], 10);
    files(dir.path(), &[&a], 20);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let q = WorkspaceQuery {
        stack_sets: true,
        limit: 15,
        ..query()
    };
    let browse = |catalog: &mut TagCatalog| {
        let mut workspace = Workspace::open(&app).unwrap();
        let page = workspace.browse(&device, catalog, &q, true).unwrap();
        (page.cards, workspace.browse_builds())
    };
    let (cards, builds) = browse(&mut catalog);
    assert_eq!(cards.len(), 2);
    assert_eq!(builds, 1);
    assert_eq!(browse(&mut catalog), (cards, 0));
    // Two restored copies can have identical numeric revisions and different ratings.
    let mut db = rusqlite::Connection::open(b.info().root.join("library.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    let revision: i64 = tx
        .query_row("SELECT value FROM list_revision", [], |r| r.get(0))
        .unwrap();
    tx.execute(
        "UPDATE image SET rating_manual='explicit' WHERE id=?1",
        [&shared[1]],
    )
    .unwrap();
    tx.execute("UPDATE list_revision SET value=?1", [revision])
        .unwrap();
    tx.commit().unwrap();
    let (visible, builds) = browse(&mut catalog);
    assert_eq!(builds, 1);
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0].sources.len(), 1);
    // Damaged derived data must never expose the shared identity or change source order.
    rusqlite::Connection::open(app.join("workspace.sqlite"))
        .unwrap()
        .execute("UPDATE wall_index SET payload=x'5B5D'", [])
        .unwrap();
    assert_eq!(browse(&mut catalog), (visible, 1));
}
