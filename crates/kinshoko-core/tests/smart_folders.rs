use kinshoko_core::library::SmartFolderScope;
#[path = "support/backup_content.rs"]
mod backup_content;

use kinshoko_core::Library;
use kinshoko_core::library::{
    Error, RestoreProvenance, SmartFolder, SmartFolderEdit, SmartFolderReferenceKind,
};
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

/// What the edit dialog sends when the artist changes nothing.
fn unchanged(folder: &SmartFolder) -> SmartFolderEdit {
    SmartFolderEdit {
        name: folder.name.clone(),
        parent: folder.parent_id.clone(),
        containing_folder_id: folder.folder_id.clone(),
        scope: folder.scope.clone(),
        query: folder.query.clone(),
    }
}

#[test]
fn one_edit_saves_name_location_and_conditions_or_none_of_them() {
    let temp = tempfile::tempdir().unwrap();
    let library = Library::create(&temp.path().join("library"), "Library").unwrap();
    let catalog = TagCatalog::open(&temp.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let folder = library.create_folder("People", None).unwrap();
    let create = |name: &str, parent: Option<&str>| {
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent: parent.map(str::to_owned),
                    containing_folder_id: None,
                    scope: SmartFolderScope::Library,
                    query: SearchInput::default(),
                },
                catalog.clone(),
            )
            .unwrap()
    };
    let first = create("First", None);
    let second = create("Second", None);
    let child = create("Child", Some(&first));
    let names = || {
        library
            .smart_folders()
            .unwrap()
            .into_iter()
            .map(|f| (f.name, f.parent_id, f.folder_id, f.ord))
            .collect::<Vec<_>>()
    };

    let before = names();
    let query = input(vec![TermInput::Text {
        text: "red".into(),
        dismissed: vec![],
    }]);
    // Under its own child: the new name and conditions must not be saved either.
    let failed = library.edit_smart_folder(
        &first,
        edit_token(&library, &first),
        SmartFolderEdit {
            name: "Renamed".into(),
            parent: Some(child.clone()),
            containing_folder_id: None,
            scope: SmartFolderScope::Library,
            query: query.clone(),
        },
        catalog.clone(),
    );
    assert!(matches!(failed, Err(Error::SmartFolderCycle)));
    assert_eq!(names(), before);
    assert_eq!(
        library.smart_folders().unwrap()[0].query,
        SearchInput::default()
    );

    // The same place keeps the order; another place puts it last there.
    let folders = library.smart_folders().unwrap();
    let saved = folders.iter().find(|f| f.id == first).unwrap();
    library
        .edit_smart_folder(
            &first,
            edit_token(&library, &first),
            unchanged(saved),
            catalog.clone(),
        )
        .unwrap();
    assert_eq!(names(), before);
    library
        .edit_smart_folder(
            &first,
            edit_token(&library, &first),
            SmartFolderEdit {
                name: "Red".into(),
                parent: None,
                containing_folder_id: Some(folder.clone()),
                scope: SmartFolderScope::Library,
                query: query.clone(),
            },
            catalog,
        )
        .unwrap();
    let folders = library.smart_folders().unwrap();
    let edited = folders.iter().find(|f| f.id == first).unwrap();
    assert_eq!(edited.name, "Red");
    assert_eq!(edited.folder_id.as_deref(), Some(folder.as_str()));
    assert_eq!(edited.query, query);
    assert_eq!(folders.iter().find(|f| f.id == second).unwrap().ord, 0);
    assert_eq!(
        folders.iter().find(|f| f.id == child).unwrap().parent_id,
        Some(first)
    );
}

#[test]
fn nesting_order_and_undo_are_atomic() {
    let temp = tempfile::tempdir().unwrap();
    let library = Library::create(&temp.path().join("library"), "Library").unwrap();
    let catalog = TagCatalog::open(&temp.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let create = |name: &str, parent: Option<&str>| {
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent: parent.map(str::to_owned),
                    containing_folder_id: None,
                    scope: SmartFolderScope::Library,
                    query: SearchInput::default(),
                },
                catalog.clone(),
            )
            .unwrap()
    };
    let a = create("A", None);
    let b = create("B", None);
    let child = create("Child", Some(&a));
    let leaf = create("Leaf", Some(&child));
    assert!(matches!(
        library.move_smart_folder(&a, Some(&leaf), None, 0, edit_token(&library, &a)),
        Err(Error::SmartFolderCycle)
    ));
    assert!(matches!(
        library.move_smart_folder(&a, Some(&a), None, 0, edit_token(&library, &a)),
        Err(Error::SmartFolderCycle)
    ));
    library
        .move_smart_folder(&b, None, None, 0, edit_token(&library, &b))
        .unwrap();
    library
        .move_smart_folder(&child, Some(&b), None, 0, edit_token(&library, &child))
        .unwrap();
    let new_input = input(vec![TermInput::SourceLink {
        text: "example.org".into(),
    }]);
    library
        .edit_smart_folder(
            &child,
            edit_token(&library, &child),
            SmartFolderEdit {
                name: " Renamed ".into(),
                parent: Some(b.clone()),
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: new_input.clone(),
            },
            catalog,
        )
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
        library.create_smart_folder(
            SmartFolderEdit {
                name: "Invalid".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: invalid
            },
            catalog.inspect().unwrap()
        ),
        Err(Error::UnknownFolder)
    ));
    assert!(library.smart_folders().unwrap().is_empty());
    assert!(library.tag_definition_dependencies().unwrap().is_empty());

    let search = input(vec![tag, TermInput::Folder { id: folder.clone() }]);
    let id = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Saved".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: search.clone(),
            },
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
        .edit_smart_folder(
            &id,
            edit_token(&library, &id),
            unchanged(&saved),
            catalog.inspect().unwrap(),
        )
        .unwrap();
    assert_eq!(raw_query(&library, &id), before);
}

#[test]
fn backup_restore_keeps_smart_folder_rows_and_query_bytes_after_tag_merge() {
    let temp = tempfile::tempdir().unwrap();
    let (library, catalog, shared_id, folder) = from_other_library(temp.path());
    let conditions = input(vec![
        TermInput::Tag {
            id: shared_id,
            dismissed: vec![],
        },
        TermInput::Folder { id: folder.clone() },
    ]);
    let parent = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Parent".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: conditions.clone(),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let child = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Child".into(),
                parent: Some(parent.clone()),
                containing_folder_id: None,
                scope: SmartFolderScope::SmartFolder { id: parent.clone() },
                query: SearchInput::default(),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let inactive = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Deleted".into(),
                parent: Some(parent.clone()),
                containing_folder_id: None,
                scope: SmartFolderScope::SmartFolder { id: parent.clone() },
                query: conditions.clone(),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let deleted = library.delete_smart_folder(&inactive).unwrap();
    let root = library.info().root.clone();
    let expected = raw_query(&library, &parent);
    drop(library);

    let unmapped = r#" {"version":1,"conditions":[{"any":[{"kind":"tag","id":"missing"}]}]} "#;
    // Simulate a beta that merged the tag but left its old ID in both rows.
    // The ordinary folder deliberately has the same ID as the missing tag.
    for version in [30, 31] {
        let db = Connection::open(root.join("library.sqlite")).unwrap();
        db.execute(
            "UPDATE smart_folder SET query=?1 WHERE id=?2",
            [unmapped, &child],
        )
        .unwrap();
        db.execute(
            "INSERT OR REPLACE INTO tag_merge(from_tag,to_tag)
             SELECT ?1,local_tag_id FROM tag_definition_dependency",
            [&folder],
        )
        .unwrap();
        db.execute(
            "UPDATE smart_folder SET query=json_set(query,'$.conditions[0].any[0].id',?1)
             WHERE id IN (?2,?3)",
            [&folder, &parent, &inactive],
        )
        .unwrap();
        db.pragma_update(None, "user_version", version).unwrap();
        drop(db);
        let upgraded = Library::open(&root).unwrap();
        assert_eq!(raw_query(&upgraded, &parent), expected);
        assert_eq!(raw_query(&upgraded, &inactive), expected);
        assert_eq!(raw_query(&upgraded, &child), unmapped);
        assert_eq!(upgraded.smart_folders().unwrap()[0].query, conditions);
    }
    let library = Library::open(&root).unwrap();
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
    let saved = library.smart_folders().unwrap();
    assert_same_rows(&saved, &copy.smart_folders().unwrap());
    assert_ne!(edit_token(&copy, &parent), edit_token(&library, &parent));
    for id in [parent, child, inactive] {
        assert_eq!(raw_query(&copy, &id), raw_query(&library, &id));
    }
    library.restore_smart_folder(deleted).unwrap();
    let rows = library.smart_folders().unwrap();
    let restored = rows.iter().find(|row| row.name == "Deleted").unwrap();
    assert_eq!(restored.query, conditions);
    assert!(restored.invalid_references.is_empty());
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
    let create = |name: &str, parent: Option<&str>, folder: Option<&str>| {
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent: parent.map(str::to_owned),
                    containing_folder_id: folder.map(str::to_owned),
                    scope: SmartFolderScope::Library,
                    query: SearchInput::default(),
                },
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
            .move_smart_folder(
                &other,
                Some(&smart),
                Some(&sub),
                0,
                edit_token(&library, &other)
            )
            .is_err()
    );
    assert!(
        library
            .move_smart_folder(
                &other,
                None,
                Some("unknown"),
                0,
                edit_token(&library, &other)
            )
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
    assert_same_rows(&before, &library.smart_folders().unwrap());
    let old = before.iter().find(|f| f.id == smart).unwrap();
    assert_ne!(old.edit_token, edit_token(&library, &smart));
    library.restore_smart_folder(prior).unwrap();
}

fn edit_token(lib: &Library, id: &str) -> String {
    lib.smart_folders()
        .unwrap()
        .into_iter()
        .find(|f| f.id == id)
        .unwrap()
        .edit_token
}

#[test]
fn simultaneous_scope_changes_cannot_form_a_cycle() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "Lib").unwrap();
    let catalog = TagCatalog::open(&dir.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let create = |name: &str| {
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent: None,
                    containing_folder_id: None,
                    scope: SmartFolderScope::Library,
                    query: SearchInput::default(),
                },
                catalog.clone(),
            )
            .unwrap()
    };
    let a = create("A");
    let b = create("B");
    let barrier = std::sync::Barrier::new(2);
    let change = |id: &str, target: &str| {
        let token = edit_token(&library, id);
        barrier.wait();
        library.set_smart_folder_scope(
            id,
            token,
            SmartFolderScope::SmartFolder { id: target.into() },
        )
    };
    let (x, y) = std::thread::scope(|s| {
        let x = s.spawn(|| change(&a, &b));
        let y = change(&b, &a);
        (x.join().unwrap(), y)
    });
    assert!(matches!(
        (x, y),
        (Ok(_), Err(Error::SmartFolderScopeCycle)) | (Err(Error::SmartFolderScopeCycle), Ok(_))
    ));
    // Even an externally corrupted cycle is local to its dependents.
    let independent = create("Independent");
    Connection::open(library.info().root.join("library.sqlite")).unwrap().execute(
        "UPDATE smart_folder SET scope_smart_id=CASE id WHEN ?1 THEN ?2 ELSE ?1 END WHERE id IN (?1,?2)",[&a,&b]).unwrap();
    for row in library.smart_folders().unwrap() {
        assert_eq!(
            row.scope_base == kinshoko_core::library::SmartFolderBase::Unavailable,
            row.id != independent
        );
    }
}

fn assert_same_rows(original: &[SmartFolder], restored: &[SmartFolder]) {
    assert_eq!(original.len(), restored.len());
    for (before, after) in original.iter().zip(restored) {
        let mut expected = before.clone();
        expected.edit_token.clone_from(&after.edit_token);
        assert_eq!(&expected, after);
    }
}

#[test]
fn placement_and_scope_writes_preserve_raw_query_and_reject_old_tokens() {
    let dir = tempfile::tempdir().unwrap();
    let library = Library::create(&dir.path().join("lib"), "Lib").unwrap();
    let catalog = TagCatalog::open(&dir.path().join("app"))
        .unwrap()
        .inspect()
        .unwrap();
    let folder = library.create_folder("F", None).unwrap();
    let id = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "A".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: SearchInput::default(),
            },
            catalog.clone(),
        )
        .unwrap();
    let bytes = format!(" {} ", raw_query(&library, &id));
    Connection::open(library.info().root.join("library.sqlite"))
        .unwrap()
        .execute("UPDATE smart_folder SET query=?1", [&bytes])
        .unwrap();
    let saved = library.smart_folders().unwrap().remove(0);
    let mut edit = unchanged(&saved);
    edit.containing_folder_id = Some(folder.clone());
    library
        .edit_smart_folder(&id, saved.edit_token.clone(), edit.clone(), catalog.clone())
        .unwrap();
    assert!(matches!(
        library.edit_smart_folder(&id, saved.edit_token, edit, catalog),
        Err(Error::SmartFolderChanged)
    ));
    let token = library
        .move_smart_folder(&id, None, None, 0, edit_token(&library, &id))
        .unwrap();
    let next = library
        .set_smart_folder_scope(&id, token.clone(), SmartFolderScope::Folder { id: folder })
        .unwrap();
    assert!(matches!(
        library.set_smart_folder_scope(&id, token, SmartFolderScope::Library),
        Err(Error::SmartFolderChanged)
    ));
    library
        .set_smart_folder_scope(&id, next, SmartFolderScope::Library)
        .unwrap();
    assert_eq!(raw_query(&library, &id), bytes);
}

#[test]
fn list_resolves_repeated_references_in_one_tag_query() {
    let dir = tempfile::tempdir().unwrap();
    let (library, catalog, shared, folder) = from_other_library(dir.path());
    let mut terms = vec![
        TermInput::Tag {
            id: shared.clone(),
            dismissed: vec![shared],
        };
        5
    ];
    terms.push(TermInput::Folder { id: folder });
    library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Template".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(terms),
            },
            catalog.inspect().unwrap(),
        )
        .unwrap();
    let db = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    // SQLite evaluates the uncorrelated scalar subquery once per statement.
    // Each lookup therefore returns its own marker, even for the same tag.
    db.execute_batch(
        "WITH RECURSIVE copies(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM copies WHERE n<199)
         INSERT INTO smart_folder(id,name,ord,query,created_at)
         SELECT 'copy-'||n,name,n,query,created_at FROM smart_folder CROSS JOIN copies;
         INSERT INTO tag(id,namespace,created_at) SELECT id,'general',0 FROM smart_folder;
         UPDATE smart_folder SET query=json_set(query,'$.conditions[0].any[0].id',id);
         ALTER TABLE tag_definition_dependency RENAME TO bindings;
         CREATE VIEW tag_definition_dependency AS
         SELECT id AS local_tag_id,(SELECT hex(randomblob(16))) AS catalog_id FROM tag;",
    )
    .unwrap();
    let rows = library.smart_folders().unwrap();
    assert_eq!(rows.len(), 200);
    let mut statements = std::collections::HashSet::new();
    for row in &rows {
        assert!(row.invalid_references.is_empty());
        let terms = &row.query.conditions[0].any;
        for term in &terms[..5] {
            let TermInput::Tag { id, dismissed } = term else {
                panic!()
            };
            statements.insert(id);
            statements.insert(&dismissed[0]);
        }
    }
    assert_eq!(statements.len(), 1);
    db.execute_batch(
        "UPDATE smart_folder SET query=json_set(query,
        '$.conditions[0].any[2].dismissed[0]','lost',
        '$.conditions[0].any[5].id','lost')",
    )
    .unwrap();
    for row in library.smart_folders().unwrap() {
        let missing = row.invalid_references;
        assert_eq!(missing.len(), 2);
        assert_eq!(
            (missing[0].term, missing[0].kind),
            (2, SmartFolderReferenceKind::DismissedTag)
        );
        assert_eq!(
            (missing[1].term, missing[1].kind),
            (5, SmartFolderReferenceKind::Folder)
        );
        assert!(missing.iter().all(|r| r.condition == 0 && r.id == "lost"));
    }
}

#[test]
fn browse_reads_only_the_scope_chain_and_fails_closed_on_nested_cycles() {
    use kinshoko_core::DeviceLibraries;
    use kinshoko_core::library::ImportSource;
    use kinshoko_core::workspace::{Workspace, WorkspaceQuery, WorkspaceScope};

    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let library = device
        .create(&dir.path().join("library"), "Library")
        .unwrap();
    let image = dir.path().join("one.png");
    image::RgbaImage::new(2, 2).save(&image).unwrap();
    library.import(ImportSource { paths: vec![image] }).wait();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let inspection = catalog.inspect().unwrap();
    let create = |name: &str, parent: Option<String>, scope| {
        library
            .create_smart_folder(
                SmartFolderEdit {
                    name: name.into(),
                    parent,
                    containing_folder_id: None,
                    scope,
                    query: SearchInput::default(),
                },
                inspection.clone(),
            )
            .unwrap()
    };
    let scope = |id: &str| SmartFolderScope::SmartFolder { id: id.into() };
    let placement = create("Placement", None, SmartFolderScope::Library);
    let base = create("Base", None, SmartFolderScope::Library);
    let middle = create("Middle", Some(placement.clone()), scope(&base));
    let leaf = create("Leaf", None, scope(&middle));
    let db = Connection::open(library.info().root.join("library.sqlite")).unwrap();
    db.execute(
        "UPDATE smart_folder SET query=json_set(query,'$.version',99) WHERE id=?1",
        [&placement],
    )
    .unwrap();
    assert!(matches!(
        library.smart_folders(),
        Err(Error::SmartFolderQueryVersion(99))
    ));
    let mut workspace = Workspace::open(&app).unwrap();
    let mut browse = |id: &str| {
        workspace.browse(
            &device,
            &mut catalog,
            &WorkspaceQuery {
                scope: WorkspaceScope::SmartFolder {
                    library_id: library.info().id,
                    id: id.into(),
                },
                conditions: Default::default(),
                cursor: None,
                limit: 10,
                known_placeholders: vec![],
                stack_sets: false,
                ..Default::default()
            },
            false,
        )
    };
    assert_eq!(browse(&leaf).unwrap().total, 1);
    assert!(browse(&placement).is_err());
    db.execute(
        "UPDATE smart_folder SET scope_smart_id=?1 WHERE id=?2",
        [&middle, &base],
    )
    .unwrap();
    assert_eq!(browse(&leaf).unwrap().total, 0);
    db.execute(
        "UPDATE smart_folder SET scope_smart_id=NULL WHERE id=?1",
        [&base],
    )
    .unwrap();
    let receipt = library.delete_smart_folder(&placement).unwrap();
    assert!(browse(&middle).is_err());
    assert_eq!(browse(&leaf).unwrap().total, 0);
    library.restore_smart_folder(receipt).unwrap();
    assert_eq!(browse(&leaf).unwrap().total, 1);
    db.execute(
        "UPDATE smart_folder SET parent_id=?1 WHERE id=?2",
        [&middle, &placement],
    )
    .unwrap();
    assert!(browse(&middle).is_err());
    assert_eq!(browse(&leaf).unwrap().total, 0);
}
