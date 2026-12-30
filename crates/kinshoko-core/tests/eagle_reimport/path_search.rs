use super::*;
use kinshoko_core::DeviceLibraries;
use kinshoko_core::search::{Condition, ConditionTree, Term};
use kinshoko_core::tag_catalog::{CatalogError, TagCatalog};
use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};

fn query(text: &str) -> WorkspaceQuery {
    WorkspaceQuery {
        scope: WorkspaceScope::All,
        conditions: ConditionTree {
            conditions: vec![Condition {
                negate: false,
                any: vec![Term::Text {
                    text: text.into(),
                    tags: vec![],
                    similar: vec![],
                    ratings: vec![],
                }],
            }],
        },
        cursor: None,
        limit: 1,
        known_placeholders: vec![],
        stack_sets: false,
        ..Default::default()
    }
}

#[test]
fn confirming_an_eagle_move_refreshes_cached_path_searches_without_reimport() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("library"), "A").unwrap();
    let fixture = eagle::build(&dir.path().join("previousplace.library"), "4.0.0", 2);
    let mut expected = first_import(&library, &fixture);
    expected.sort();
    let moved = dir.path().join("currentplace.library");
    std::fs::rename(&fixture.root, &moved).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = |q: &WorkspaceQuery| workspace.browse(&device, &mut catalog, q, false);
    let old = query("previousplace");
    let new = query("currentplace");
    let first = browse(&old).unwrap();
    assert_eq!(first.total, 2);
    let cursor = first.next_cursor.unwrap();
    assert_eq!(browse(&new).unwrap().total, 0);

    let confirm = || {
        let source_id = library.eagle_sources().unwrap()[0].id.clone();
        library
            .confirm_eagle_location(&moved, EagleLocationChoice::Moved { source_id })
            .unwrap();
    };
    confirm();
    assert_eq!(browse(&old).unwrap().total, 0);
    assert!(matches!(
        browse(&WorkspaceQuery {
            cursor: Some(cursor),
            ..old
        }),
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    let first = browse(&new).unwrap();
    assert_eq!(first.total, 2);
    confirm();
    let second = browse(&WorkspaceQuery {
        cursor: Some(first.next_cursor.unwrap()),
        ..new
    })
    .unwrap();
    let mut actual = [
        first.cards[0].image_id.clone(),
        second.cards[0].image_id.clone(),
    ];
    actual.sort();
    assert_eq!(actual.as_slice(), expected);
}

fn read_a_legacy_move(merge: bool, previous_schema: bool) {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("library"), "A").unwrap();
    let fixture = eagle::build(&dir.path().join("previousplace.library"), "4.0.0", 2);
    first_import(&library, &fixture);
    let writer = rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
    writer
        .execute_batch(
            "DROP TRIGGER IF EXISTS list_revision_eagle_location_update;
             DROP TRIGGER IF EXISTS list_revision_eagle_location_delete;",
        )
        .unwrap();
    let version = || -> i64 {
        writer
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap()
    };
    let format = version();
    if !previous_schema {
        drop(Library::open(&library.info().root).unwrap());
    }
    assert_eq!(version(), format);
    writer
        .execute(
            "UPDATE image_source SET note=NULL, url=NULL WHERE source='eagle'",
            [],
        )
        .unwrap();
    if merge {
        assert_eq!(
            writer
                .execute(
                    "INSERT INTO image_source(image_id,source,location,recorded_at)
                     SELECT image_id,source,replace(location,'previousplace','currentplace'),recorded_at
                     FROM image_source WHERE source='eagle'",
                    [],
                )
                .unwrap(),
            2
        );
    }
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = |q: &WorkspaceQuery| workspace.browse(&device, &mut catalog, q, false);
    let old = query("previousplace");
    let new = query("currentplace");
    let first = browse(&old).unwrap();
    assert_eq!(first.total, 2);
    let cursor = first.next_cursor.unwrap();
    assert_eq!(browse(&new).unwrap().total, if merge { 2 } else { 0 });
    let revision = || -> i64 {
        writer
            .query_row("SELECT value FROM list_revision", [], |row| row.get(0))
            .unwrap()
    };
    let before = revision();

    // The earlier writer committed the root and source rows without editing list_revision.
    writer
        .execute_batch(
            "BEGIN IMMEDIATE;
             UPDATE import_source SET relocated_from=location,
                 location=replace(location,'previousplace','currentplace');
             UPDATE OR IGNORE image_source SET location=replace(location,'previousplace','currentplace')
                 WHERE source='eagle' AND instr(location,'previousplace')>0;
             DELETE FROM image_source WHERE source='eagle' AND instr(location,'previousplace')>0;
             COMMIT;",
        )
        .unwrap();
    assert_eq!(revision() > before, !previous_schema);
    assert_eq!(browse(&old).unwrap().total, 0);
    assert_eq!(browse(&new).unwrap().total, 2);
    assert!(matches!(
        browse(&WorkspaceQuery {
            cursor: Some(cursor),
            ..old
        }),
        Err(CatalogError::Library(Error::CursorExpired))
    ));
}

#[test]
fn old_writer_relocating_paths_expires_the_new_readers_search() {
    read_a_legacy_move(false, false);
}

#[test]
fn old_writer_merging_into_existing_paths_expires_the_new_readers_search() {
    read_a_legacy_move(true, false);
}

#[test]
fn a_detached_older_library_can_be_searched_through_a_legacy_relocation() {
    read_a_legacy_move(false, true);
}

#[cfg(windows)]
#[test]
fn correcting_only_the_registered_case_keeps_a_live_search_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device.create(&dir.path().join("library"), "A").unwrap();
    let fixture = eagle::build(&dir.path().join("CurrentPlace.library"), "4.0.0", 2);
    let ids = first_import(&library, &fixture);
    let source = &library.eagle_sources().unwrap()[0];
    let writer = rusqlite::Connection::open(library.info().root.join("library.sqlite")).unwrap();
    assert_eq!(
        writer
            .execute(
                "UPDATE import_source SET location=replace(location,'CurrentPlace','CURRENTPLACE')
                 WHERE instr(location,'CurrentPlace')>0",
                [],
            )
            .unwrap(),
        1
    );
    let locations = || {
        ids.iter()
            .map(|id| library.image_sources(id).unwrap())
            .collect::<Vec<_>>()
    };
    let before = locations();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let q = query("currentplace");
    let first = workspace.browse(&device, &mut catalog, &q, false).unwrap();
    assert_eq!(first.total, 2);
    library
        .confirm_eagle_location(
            &fixture.root,
            EagleLocationChoice::Moved {
                source_id: source.id.clone(),
            },
        )
        .unwrap();
    assert_eq!(locations(), before);
    let second = workspace
        .browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                cursor: Some(first.next_cursor.unwrap()),
                ..q
            },
            false,
        )
        .unwrap();
    assert_ne!(first.cards[0].id, second.cards[0].id);
}
