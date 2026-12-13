#[path = "support/backup_content.rs"]
mod backup_content;

use kinshoko_core::Library;
use kinshoko_core::library::{Error, RestoreProvenance, SmartFolderReferenceKind};
use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};
use kinshoko_core::tag_catalog::TagCatalog;
use rusqlite::Connection;

fn input(terms: Vec<TermInput>) -> SearchInput {
    SearchInput {
        conditions: vec![ConditionInput {
            any: terms,
            negate: true,
        }],
        exact: true,
    }
}

#[test]
fn nesting_order_and_undo_are_atomic() {
    let temp = tempfile::tempdir().unwrap();
    let library = Library::create(&temp.path().join("library"), "Library").unwrap();
    let catalog = TagCatalog::open(&temp.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let create = |name, parent| {
        library
            .create_smart_folder(name, parent, None, SearchInput::default(), catalog.clone())
            .unwrap()
    };
    let a = create("A", None);
    let b = create("B", None);
    let child = create("Child", Some(&a));
    let leaf = create("Leaf", Some(&child));
    assert!(matches!(
        library.move_smart_folder(&a, Some(&leaf), None, 0),
        Err(Error::SmartFolderCycle)
    ));
    assert!(matches!(
        library.move_smart_folder(&a, Some(&a), None, 0),
        Err(Error::SmartFolderCycle)
    ));
    library.move_smart_folder(&b, None, None, 0).unwrap();
    library
        .move_smart_folder(&child, Some(&b), None, 0)
        .unwrap();
    library.rename_smart_folder(&child, " Renamed ").unwrap();
    let new_input = input(vec![TermInput::SourceLink {
        text: "example.org".into(),
    }]);
    library
        .update_smart_folder_query(&child, new_input.clone(), catalog)
        .unwrap();
    let visible = library.smart_folders().unwrap();
    assert_eq!(
        visible
            .iter()
            .filter(|f| f.parent_id.is_none())
            .map(|f| (f.name.as_str(), f.ord))
            .collect::<Vec<_>>(),
        [("B", 0), ("A", 1)]
    );
    let edited = visible.iter().find(|f| f.id == child).unwrap();
    assert_eq!(edited.name, "Renamed");
    assert_eq!(edited.parent_id.as_deref(), Some(b.as_str()));
    assert_eq!(edited.query, new_input);

    let leaf_receipt = library.delete_smart_folder(&leaf).unwrap();
    let first_receipt = library.delete_smart_folder(&b).unwrap();
    assert!(matches!(
        library.rename_smart_folder(&child, "Hidden"),
        Err(Error::UnknownSmartFolder)
    ));
    assert!(matches!(
        library.restore_smart_folder(leaf_receipt.clone()),
        Err(Error::UnknownSmartFolder)
    ));
    let visible = library.smart_folders().unwrap();
    assert_eq!(visible.len(), 1);
    assert_eq!((&visible[0].id, visible[0].ord), (&a, 0));
    library.restore_smart_folder(first_receipt.clone()).unwrap();
    assert!(
        library
            .smart_folders()
            .unwrap()
            .iter()
            .all(|f| f.id != leaf)
    );
    let second_receipt = library.delete_smart_folder(&b).unwrap();
    assert!(matches!(
        library.restore_smart_folder(first_receipt),
        Err(Error::SmartFolderUndoStale)
    ));
    library.restore_smart_folder(second_receipt).unwrap();
    library.restore_smart_folder(leaf_receipt).unwrap();
    let final_state = library.smart_folders().unwrap();
    assert_eq!(final_state.len(), 4);
    assert_eq!(
        final_state
            .iter()
            .find(|f| f.id == leaf)
            .unwrap()
            .parent_id
            .as_deref(),
        Some(child.as_str())
    );
}

fn raw_query(library: &Library, id: &str) -> String {
    Connection::open(library.info().root.join("library.sqlite"))
        .unwrap()
        .query_row("SELECT query FROM smart_folder WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .unwrap()
}

fn from_other_library(temp: &std::path::Path) -> (Library, TagCatalog, String, String) {
    let (source, _, source_tag) = backup_content::tagged(temp, "Source", 71);
    let mut catalog = TagCatalog::open(&temp.join("app")).unwrap();
    let shared_id = catalog
        .synchronize(&source)
        .unwrap()
        .mappings
        .into_iter()
        .find(|mapping| mapping.local_tag_id == source_tag)
        .unwrap()
        .catalog_id;
    let destination = Library::create(&temp.join("destination"), "Destination").unwrap();
    let folder = destination.create_folder("Ordinary folder", None).unwrap();
    (destination, catalog, shared_id, folder)
}

#[test]
fn tag_registration_and_invalid_references_preserve_the_saved_input() {
    let temp = tempfile::tempdir().unwrap();
    let (library, mut catalog, shared, folder) = from_other_library(temp.path());
    let tag = TermInput::Tag {
        id: shared.clone(),
        dismissed: vec![shared.clone()],
    };
    let invalid = input(vec![
        tag.clone(),
        TermInput::Folder {
            id: "elsewhere".into(),
        },
    ]);
    assert!(matches!(
        library.create_smart_folder("Invalid", None, None, invalid, catalog.inspect().unwrap()),
        Err(Error::UnknownFolder)
    ));
    assert!(library.smart_folders().unwrap().is_empty());
    assert!(library.tag_definition_dependencies().unwrap().is_empty());

    let search = input(vec![tag, TermInput::Folder { id: folder.clone() }]);
    let id = library
        .create_smart_folder(
            "Saved",
            None,
            None,
            search.clone(),
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let before = raw_query(&library, &id);
    let value: serde_json::Value = serde_json::from_str(&before).unwrap();
    let binding = library
        .tag_definition_dependencies()
        .unwrap()
        .pop()
        .unwrap();
    assert_eq!(binding.definition.id, shared);
    assert_ne!(binding.local_tag_id, shared);
    assert_eq!(value["version"], 1);
    assert_eq!(value["exact"], true);
    assert_eq!(value["conditions"][0]["any"][0]["id"], binding.local_tag_id);
    assert_eq!(
        value["conditions"][0]["any"][0]["dismissed"][0],
        binding.local_tag_id
    );
    assert_eq!(value["conditions"][0]["any"][1]["id"], folder);
    assert!(
        library
            .vocabulary()
            .unwrap()
            .tags
            .iter()
            .all(|t| t.count == 0)
    );
    assert!(
        catalog
            .synchronize(&library)
            .unwrap()
            .mappings
            .iter()
            .any(|m| m.local_tag_id == binding.local_tag_id && m.catalog_id == shared)
    );
    assert_eq!(library.smart_folders().unwrap()[0].query, search);

    library.delete_folder(&folder).unwrap();
    // Simulate removal of a bound definition by the library's tag cleanup.
    let mut db = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    db.pragma_update(None, "foreign_keys", true).unwrap();
    let tx = db.transaction().unwrap();
    for sql in [
        "DELETE FROM tag_name WHERE tag_id=?1",
        "DELETE FROM tag_alias WHERE tag_id=?1",
        "DELETE FROM tag_external WHERE tag_id=?1",
        "DELETE FROM tag_definition_dirty WHERE local_tag_id=?1",
        "DELETE FROM tag WHERE id=?1",
    ] {
        tx.execute(sql, [&binding.local_tag_id]).unwrap();
    }
    tx.commit().unwrap();
    let saved = library.smart_folders().unwrap().pop().unwrap();
    assert_eq!(
        saved
            .invalid_references
            .iter()
            .map(|r| (r.condition, r.term, r.kind))
            .collect::<Vec<_>>(),
        [
            (0, 0, SmartFolderReferenceKind::Tag),
            (0, 0, SmartFolderReferenceKind::DismissedTag),
            (0, 1, SmartFolderReferenceKind::Folder),
        ]
    );
    assert_eq!(raw_query(&library, &id), before);
    library
        .update_smart_folder_query(&id, saved.query, catalog.inspect().unwrap())
        .unwrap();
    assert_eq!(raw_query(&library, &id), before);
}

#[test]
fn backup_restore_keeps_smart_folder_rows_and_query_bytes() {
    let temp = tempfile::tempdir().unwrap();
    let (library, catalog, shared_id, folder) = from_other_library(temp.path());
    let conditions = input(vec![
        TermInput::Tag {
            id: shared_id,
            dismissed: vec![],
        },
        TermInput::Folder { id: folder },
    ]);
    let parent = library
        .create_smart_folder("Parent", None, None, conditions, catalog.inspect().unwrap())
        .unwrap();
    let child = library
        .create_smart_folder(
            "Child",
            Some(&parent),
            None,
            SearchInput::default(),
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let inactive = library
        .create_smart_folder(
            "Deleted",
            Some(&parent),
            None,
            SearchInput::default(),
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let _deleted = library.delete_smart_folder(&inactive).unwrap();
    let snapshot = Library::snapshot_at(
        &library.info().root,
        &library.info().id,
        &temp.path().join("snapshot"),
    )
    .unwrap();
    assert!(
        snapshot
            .curation
            .iter()
            .any(|table| table.table == "smart_folder" && table.rows == 3)
    );
    let provenance = RestoreProvenance {
        old_library_id: library.info().id.clone(),
        backup_id: "test".into(),
        restored_at: 1,
    };
    let restored = Library::restore_at(
        &snapshot.database,
        &temp.path().join("restored"),
        "Restored",
        &provenance,
        &mut |_, _| panic!("the destination has no originals"),
    )
    .unwrap();
    let check =
        Library::check_restored(&restored.root, &restored.id, &[], &snapshot.curation).unwrap();
    assert!(check.curation_problems.is_empty(), "{check:?}");
    let copy = Library::open(&restored.root).unwrap();
    assert_eq!(
        copy.smart_folders().unwrap(),
        library.smart_folders().unwrap()
    );
    for id in [parent, child, inactive] {
        assert_eq!(raw_query(&copy, &id), raw_query(&library, &id));
    }
}

#[test]
fn deleting_a_folder_hides_its_smart_subtrees_until_undo() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "Lib").unwrap();
    let catalog = TagCatalog::open(&dir.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let root = library.create_folder("Root", None).unwrap();
    let sub = library.create_folder("Sub", Some(&root)).unwrap();
    let create = |name, parent, folder| {
        library
            .create_smart_folder(
                name,
                parent,
                folder,
                SearchInput::default(),
                catalog.clone(),
            )
            .unwrap()
    };
    let smart = create("Smart", None, Some(&sub));
    let child = create("Child", Some(&smart), None);
    let other = create("Other", None, None);
    assert!(matches!(
        library.move_folder(&sub, Some(&smart), 0),
        Err(Error::UnknownFolder)
    ));
    assert!(library.create_folder("Invalid", Some(&smart)).is_err());
    assert!(
        library
            .move_smart_folder(&other, Some(&smart), Some(&sub), 0)
            .is_err()
    );
    assert!(
        library
            .move_smart_folder(&other, None, Some("unknown"), 0)
            .is_err()
    );
    let gone = create("Gone", None, Some(&sub));
    let prior = library.delete_smart_folder(&gone).unwrap();
    let before = library.smart_folders().unwrap();
    assert!(before.iter().all(|f| f.ord == 0));
    let receipt = library.delete_folder(&root).unwrap();
    let visible = library.smart_folders().unwrap();
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0].id, other);
    assert!(library.delete_smart_folder(&child).is_err());
    assert!(library.restore_smart_folder(prior.clone()).is_err());
    let db = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    assert!(
        db.query_row(
            "SELECT deleted_at IS NOT NULL FROM smart_folder WHERE id=?1",
            [&smart],
            |row| row.get::<_, bool>(0)
        )
        .unwrap()
    );
    library.restore_folder(receipt).unwrap();
    assert_eq!(before, library.smart_folders().unwrap());
    library.restore_smart_folder(prior).unwrap();
}
