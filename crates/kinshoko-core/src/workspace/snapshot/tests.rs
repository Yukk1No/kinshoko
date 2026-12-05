use super::*;
use crate::library::{ContentRating, ImageEdit, ImportSource};
use image::{Rgba, RgbaImage};

fn ordinary() -> WorkspaceQuery {
    WorkspaceQuery {
        scope: Default::default(),
        conditions: Default::default(),
        limit: 10,
        cursor: None,
        known_placeholders: vec![],
        stack_sets: false,
    }
}

fn import_tile(dir: &std::path::Path, library: &crate::Library) -> String {
    let path = dir.join("tile.png");
    RgbaImage::from_pixel(2, 2, Rgba([10, 20, 30, 255]))
        .save(&path)
        .unwrap();
    library
        .import(ImportSource { paths: vec![path] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

#[test]
fn a_rejected_snapshot_preserves_the_newer_committed_inventory() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let image = import_tile(dir.path(), &library);
    let mut older = Workspace::open(&app).unwrap();
    let mut newer = Workspace::open(&app).unwrap();
    let mut first_catalog = TagCatalog::open(&app).unwrap();
    let mut second_catalog = TagCatalog::open(&app).unwrap();
    let stale = older.build_snapshot(&device, &mut first_catalog, || {
        library.set_safe_mode(false);
        library
            .edit(
                std::slice::from_ref(&image),
                &[ImageEdit::SetRating {
                    rating: ContentRating::Explicit,
                }],
            )
            .unwrap();
        newer.status(&device, &mut second_catalog, true).unwrap();
    });
    assert!(matches!(
        stale,
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    let (saved, _) = wall_index::offline(&older.conn, &library.info().id).unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].effective_rating(), Some(ContentRating::Explicit));
}

#[test]
fn registration_is_rechecked_when_a_staged_inventory_acquires_the_workspace_writer() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut first = DeviceLibraries::open(&app).unwrap();
    let l = first.create(&dir.path().join("l"), "L").unwrap();
    import_tile(dir.path(), &l);
    let mut second = DeviceLibraries::open(&app).unwrap();
    let mut older = Workspace::open(&app).unwrap();
    let mut newer = Workspace::open(&app).unwrap();
    let mut first_catalog = TagCatalog::open(&app).unwrap();
    let mut second_catalog = TagCatalog::open(&app).unwrap();
    let result = older.build_snapshot(&first, &mut first_catalog, || {
        let x = second.create(&dir.path().join("x"), "X").unwrap();
        import_tile(dir.path(), &x);
        newer.status(&second, &mut second_catalog, true).unwrap();
    });
    let committed: i64 = older
        .conn
        .query_row(
            "SELECT COUNT(*) FROM provider_facts JOIN wall_inventory_proof USING(library_id)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(committed, 2);
    assert!(matches!(
        result,
        Err(CatalogError::Library(Error::CursorExpired))
    ));
}

#[test]
fn an_empty_filter_on_a_restored_wall_leaves_the_source_map_unbuilt() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    let image = import_tile(dir.path(), &library);
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let mut q = ordinary();
    Workspace::open(dir.path())
        .unwrap()
        .browse(&device, &mut catalog, &q, true)
        .unwrap();
    let mut reopened = Workspace::open(dir.path()).unwrap();
    let first = reopened.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(first.cards[0].image_id, image);
    assert_eq!(reopened.browse_builds(), 0);
    assert!(reopened.cache.as_ref().unwrap().by_sha256.get().is_none());
    q.conditions.conditions.push(Condition {
        negate: false,
        any: vec![Term::Text {
            text: "no-matching-label".into(),
            tags: vec![],
            similar: vec![],
            ratings: vec![],
        }],
    });
    let result = reopened.browse(&device, &mut catalog, &q, true).unwrap();
    assert_eq!(result.total, 0);
    assert!(reopened.cache.as_ref().unwrap().by_sha256.get().is_none());
}
