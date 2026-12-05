use super::*;
use kinshoko_core::search::{Condition, ConditionTree, Term};

#[test]
fn refining_a_miss_sees_notes_added_on_another_connection() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Library")
        .unwrap();
    let image_id = files(dir.path(), &[&library], 11).remove(0);
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut search = |text: &str| {
        let mut q = query();
        q.conditions = ConditionTree {
            conditions: vec![Condition {
                negate: false,
                any: vec![Term::Text {
                    text: text.into(),
                    tags: vec![],
                    similar: vec![],
                    ratings: vec![],
                }],
            }],
        };
        workspace
            .browse(&device, &mut catalog, &q, false)
            .unwrap()
            .cards
    };
    assert!(search("no-match").is_empty());
    let writer = rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
    writer
        .execute(
            "UPDATE image SET note_manual='ＮＯ-MATCH-refined' WHERE id=?1",
            [&image_id],
        )
        .unwrap();
    assert_eq!(search("no-match-refined")[0].image_id, image_id);
}
