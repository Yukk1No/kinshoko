use super::*;
use crate::approx::{ApproxRelation, PersonalApprox};
use crate::library::SmartFolderScope;
use crate::library::{
    ContentRating, ImageEdit, ImportSource, SafeModeScope, SmartFolderEdit, TagEdit, TagNamespace,
    TagRef,
};
use crate::search::ConditionInput;
use crate::tag_catalog::{CatalogApproxEdit, CatalogCorrection, CatalogGroupEdit};

fn input(terms: Vec<TermInput>) -> SearchInput {
    SearchInput {
        conditions: terms
            .into_iter()
            .map(|term| ConditionInput {
                any: vec![term],
                negate: false,
            })
            .collect(),
        exact: false,
    }
}

fn query(scope: WorkspaceScope) -> WorkspaceQuery {
    WorkspaceQuery {
        scope,
        conditions: ConditionTree::default(),
        limit: 20,
        cursor: None,
        known_placeholders: vec![],
        stack_sets: false,
        ..Default::default()
    }
}

fn import(library: &Library, shade: u8) -> String {
    let file = library.info().root.join(format!("tile-{shade}.png"));
    image::RgbaImage::from_pixel(2, 2, image::Rgba([shade, 0, 0, 255]))
        .save(&file)
        .unwrap();
    library
        .import(ImportSource { paths: vec![file] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned()
}

fn smart_query(library: &Library, id: &str) -> WorkspaceQuery {
    query(WorkspaceScope::SmartFolder {
        library_id: library.info().id,
        id: id.into(),
    })
}

fn tag(library: &Library, id: &str, name: &str) {
    library
        .edit_tags(
            &[id.into()],
            &[TagEdit::Add {
                tag: TagRef::Named {
                    namespace: TagNamespace::General,
                    name: name.into(),
                    lang: "en".into(),
                },
            }],
        )
        .unwrap();
}

#[test]
fn nested_scope_intersects_the_wall_and_counts_live_visible_images() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let peer = device.create(&dir.path().join("peer"), "Peer").unwrap();
    let visible = import(&a, 1);
    let sealed = import(&a, 2);
    let trash = import(&a, 3);
    let other = import(&a, 4);
    let peer_copy = import(&peer, 2);
    peer.set_safe_mode(false);
    peer.edit(
        std::slice::from_ref(&peer_copy),
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    a.edit(std::slice::from_ref(&trash), &[ImageEdit::Delete])
        .unwrap();
    let folder = a.create_folder("Parent", None).unwrap();
    let inside = a.create_folder("Inside", Some(&folder)).unwrap();
    a.edit(
        &[visible.clone(), sealed.clone(), other.clone()],
        &[ImageEdit::AddToFolder {
            folder_id: inside.clone(),
        }],
    )
    .unwrap();
    a.edit(
        std::slice::from_ref(&trash),
        &[
            ImageEdit::Restore,
            ImageEdit::AddToFolder { folder_id: inside },
            ImageEdit::Delete,
        ],
    )
    .unwrap();
    for image in [&visible, &sealed, &trash] {
        tag(&a, image, "fixture-sky");
    }
    tag(&a, &visible, "fixture-pick");
    {
        let conn = rusqlite::Connection::open(a.info().root.join(crate::library::DB_FILE)).unwrap();
        for (image, path) in [(&visible, "work#p0"), (&sealed, "work#p1")] {
            conn.execute(
                "INSERT INTO image_source(image_id,source,location,recorded_at) VALUES (?1,'pixiv:123',?2,0)",
                rusqlite::params![image, path],
            ).unwrap();
        }
    }

    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&a).unwrap();
    let find_tag = |name| {
        inspection
            .mappings
            .iter()
            .find(|mapping| mapping.legacy.names.iter().any(|n| n.name == name))
            .unwrap()
            .catalog_id
            .clone()
    };
    let sky = TermInput::Tag {
        id: find_tag("fixture-sky"),
        dismissed: vec![],
    };
    let pick = TermInput::Tag {
        id: find_tag("fixture-pick"),
        dismissed: vec![],
    };
    let descendants = TermInput::Folder { id: folder };
    let parent = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "Sky".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(vec![sky.clone()]),
            },
            inspection.clone(),
        )
        .unwrap();
    let child = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "Inside".into(),
                parent: Some(parent.clone()),
                containing_folder_id: None,
                scope: SmartFolderScope::SmartFolder { id: parent.clone() },
                query: input(vec![descendants.clone()]),
            },
            inspection.clone(),
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut smart = smart_query(&a, &child);
    let mut ordinary = query(WorkspaceScope::Library {
        library_id: a.info().id,
        scope: BrowseScope::All,
    });
    let builtin = BuiltinApproxTable::default();
    let raw = || {
        rusqlite::Connection::open(a.info().root.join(crate::library::DB_FILE))
            .unwrap()
            .query_row(
                "SELECT query FROM smart_folder WHERE id=?1",
                [&child],
                |r| r.get::<_, String>(0),
            )
            .unwrap()
    };
    let original = raw();
    for (safe, expected) in [(true, 1), (false, 2), (true, 1)] {
        ordinary.conditions = workspace
            .resolve(
                &device,
                &mut catalog,
                &input(vec![sky.clone(), descendants.clone()]),
                "en",
                safe,
                &builtin,
            )
            .unwrap();
        let saved = workspace
            .browse(&device, &mut catalog, &smart, safe)
            .unwrap();
        let found = workspace
            .browse(&device, &mut catalog, &ordinary, safe)
            .unwrap();
        let ids = |page: WorkspacePage| {
            page.cards
                .into_iter()
                .map(|card| card.image_id)
                .collect::<Vec<_>>()
        };
        crate::library::COUNT_INTERSECTIONS.set(0);
        let counts = workspace
            .smart_folder_counts(&device, &mut catalog, &a.info().id, safe)
            .unwrap();
        // Each node is applied once, even though the child also uses the parent.
        assert_eq!(crate::library::COUNT_INTERSECTIONS.get(), 2);
        assert_eq!(
            counts.iter().find(|count| count.id == child).unwrap().count,
            expected
        );
        assert_eq!(saved.total, expected);
        assert_eq!(ids(saved), ids(found));
    }
    assert_eq!(original, raw());
    smart.stack_sets = true;
    let stacked = workspace
        .browse(&device, &mut catalog, &smart, false)
        .unwrap();
    assert_eq!(stacked.total, 1);
    assert_eq!(stacked.images, Some(2));
    smart.stack_sets = false;
    peer.edit(
        &[peer_copy],
        &[ImageEdit::SetRating {
            rating: ContentRating::Questionable,
        }],
    )
    .unwrap();
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &smart, true)
            .unwrap()
            .total,
        1
    );
    device.set_safe_mode_scope(SafeModeScope::Explicit).unwrap();
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &smart, true)
            .unwrap()
            .total,
        2
    );
    let counts = workspace
        .smart_folder_counts(&device, &mut catalog, &a.info().id, true)
        .unwrap();
    assert_eq!(
        counts.iter().find(|count| count.id == child).unwrap().count,
        2
    );
    smart.conditions = workspace
        .resolve(
            &device,
            &mut catalog,
            &input(vec![pick]),
            "en",
            false,
            &builtin,
        )
        .unwrap();
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &smart, false)
            .unwrap()
            .cards[0]
            .image_id,
        visible
    );
    a.edit_smart_folder(
        &parent,
        edit_token(&a, &parent),
        SmartFolderEdit {
            name: "Sky".into(),
            parent: None,
            containing_folder_id: None,
            scope: SmartFolderScope::Library,
            query: SearchInput::default(),
        },
        inspection,
    )
    .unwrap();
    let updated = workspace
        .smart_folder_counts(&device, &mut catalog, &a.info().id, false)
        .unwrap();
    assert_eq!(
        updated
            .iter()
            .find(|count| count.id == child)
            .unwrap()
            .count,
        3
    );
}

#[test]
fn group_and_personal_approximation_edits_refresh_saved_conditions() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let coat_image = import(&library, 1);
    tag(&library, &coat_image, "fixture-coat");
    tag(&library, &import(&library, 2), "fixture-cloak");
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&library).unwrap();
    let find_tag = |name| {
        inspection
            .mappings
            .iter()
            .find(|m| m.legacy.names.iter().any(|n| n.name == name))
            .unwrap()
            .catalog_id
            .clone()
    };
    let coat = find_tag("fixture-coat");
    let cloak = find_tag("fixture-cloak");
    let coat_local = inspection
        .mappings
        .iter()
        .find(|mapping| mapping.catalog_id == coat)
        .unwrap()
        .local_tag_id
        .clone();
    let group = catalog.create_group("Fixture", None).unwrap();
    let grouped = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Group".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(vec![TermInput::Group { id: group.clone() }]),
            },
            inspection.clone(),
        )
        .unwrap();
    let approx = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Tag".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(vec![TermInput::Tag {
                    id: coat.clone(),
                    dismissed: vec![],
                }]),
            },
            inspection,
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let assert_members =
        |workspace: &mut Workspace, catalog: &mut TagCatalog, expected: [u32; 2]| {
            let counts = workspace
                .smart_folder_counts(&device, catalog, &library.info().id, true)
                .unwrap();
            for (id, count) in [&grouped, &approx].into_iter().zip(expected) {
                assert_eq!(
                    counts.iter().find(|entry| &entry.id == id).unwrap().count,
                    count
                );
                assert_eq!(
                    workspace
                        .browse(&device, catalog, &smart_query(&library, id), true)
                        .unwrap()
                        .total,
                    count
                );
            }
        };
    assert_members(&mut workspace, &mut catalog, [0, 1]);
    workspace
        .edit_group(
            &device,
            &mut catalog,
            &CatalogGroupEdit::AddMembers {
                group_id: group.clone(),
                tag_ids: vec![cloak.clone()],
            },
            true,
        )
        .unwrap();
    workspace
        .edit_approx(
            &device,
            &mut catalog,
            &CatalogApproxEdit::Set {
                rules: vec![PersonalApprox {
                    a: coat,
                    b: cloak,
                    relation: ApproxRelation::Similar,
                }],
            },
            true,
        )
        .unwrap();
    assert_members(&mut workspace, &mut catalog, [1, 2]);
    workspace
        .edit_group(
            &device,
            &mut catalog,
            &CatalogGroupEdit::Delete { group_id: group },
            true,
        )
        .unwrap();
    assert_members(&mut workspace, &mut catalog, [0, 2]);
    // The app catalog can be corrected before its portable definitions are published.
    catalog
        .correct(&library, &coat_local, CatalogCorrection::Separate)
        .unwrap();
    assert_members(&mut workspace, &mut catalog, [0, 1]);
    let page = workspace
        .browse(&device, &mut catalog, &smart_query(&library, &approx), true)
        .unwrap();
    assert_eq!(page.cards[0].image_id, coat_image);
}

#[test]
fn relative_date_rolls_over_on_the_next_browse_and_count() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    let before = import(&library, 1);
    let also_before = import(&library, 2);
    let after = import(&library, 3);
    let sql =
        rusqlite::Connection::open(library.info().root.join(crate::library::DB_FILE)).unwrap();
    for (id, time) in [
        (&before, "2026-03-08T04:59:59Z"),
        (&also_before, "2026-03-08T05:00:00Z"),
        (&after, "2026-03-09T04:00:00Z"),
    ] {
        let time = time.parse::<jiff::Timestamp>().unwrap().as_millisecond();
        sql.execute(
            "UPDATE image SET collected_at = ?1 WHERE id = ?2",
            rusqlite::params![time, id],
        )
        .unwrap();
    }
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&library).unwrap();
    let id = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Today".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(vec![TermInput::Collected {
                    after: None,
                    before: None,
                    within_days: Some(1),
                }]),
            },
            inspection,
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    workspace.smart_folders.now = || {
        "2026-03-08T23:59:59-04:00[America/New_York]"
            .parse()
            .unwrap()
    };
    let mut query = smart_query(&library, &id);
    query.limit = 1;
    let page = workspace
        .browse(&device, &mut catalog, &query, true)
        .unwrap();
    assert_eq!(page.total, 2);
    assert_eq!(
        workspace
            .smart_folder_counts(&device, &mut catalog, &library.info().id, true)
            .unwrap()[0]
            .count,
        2
    );
    let mut pending = workspace
        .prepare_counts(&device, &mut catalog, &library.info().id, true)
        .unwrap();
    let values = pending.compute(|_, _, _| unreachable!()).unwrap();
    workspace.smart_folders.now = || {
        "2026-03-09T00:00:00-04:00[America/New_York]"
            .parse()
            .unwrap()
    };
    assert!(matches!(
        pending.finish(&mut workspace, &device, &mut catalog, values),
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    let mut continuation = query.clone();
    continuation.cursor = Some(page.next_cursor.unwrap());
    assert!(matches!(
        workspace.browse(&device, &mut catalog, &continuation, true),
        Err(CatalogError::Library(Error::CursorExpired))
    ));
    let page = workspace
        .browse(&device, &mut catalog, &query, true)
        .unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.cards[0].image_id, after);
    assert_eq!(
        workspace
            .smart_folder_counts(&device, &mut catalog, &library.info().id, true)
            .unwrap()[0]
            .count,
        1
    );
}

#[test]
fn explicit_scope_survives_moves() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let inside = import(&a, 1);
    let outside = import(&a, 2);
    let folder = a.create_folder("Parent", None).unwrap();
    let sub = a.create_folder("Sub", Some(&folder)).unwrap();
    a.edit(
        std::slice::from_ref(&inside),
        &[ImageEdit::AddToFolder { folder_id: sub }],
    )
    .unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&a).unwrap();
    let parent = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "All".into(),
                parent: None,
                containing_folder_id: Some(folder.clone()),
                scope: SmartFolderScope::Folder { id: folder.clone() },
                query: SearchInput::default(),
            },
            inspection.clone(),
        )
        .unwrap();
    let child = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "Child".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::SmartFolder { id: parent.clone() },
                query: SearchInput::default(),
            },
            inspection,
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let empty = a.create_folder("Empty", None).unwrap();
    let mut check = |expected: Vec<&str>| {
        let page = workspace
            .browse(&device, &mut catalog, &smart_query(&a, &child), false)
            .unwrap();
        let mut ids: Vec<_> = page.cards.iter().map(|c| c.image_id.as_str()).collect();
        ids.sort_unstable();
        let mut expected = expected;
        expected.sort_unstable();
        assert_eq!(ids, expected);
        if ids.len() > 1 {
            let mut q = smart_query(&a, &child);
            q.limit = 1;
            let first = workspace.browse(&device, &mut catalog, &q, false).unwrap();
            q.cursor = Some(first.next_cursor.unwrap());
            let second = workspace.browse(&device, &mut catalog, &q, false).unwrap();
            assert_eq!(first.cards[0].image_id, page.cards[0].image_id);
            assert_eq!(second.cards[0].image_id, page.cards[1].image_id);
        }
        let selected = workspace
            .select_all(&device, &mut catalog, &smart_query(&a, &child), false)
            .unwrap();
        assert_eq!(
            selected.iter().map(|c| &c.image_id).collect::<Vec<_>>(),
            page.cards.iter().map(|c| &c.image_id).collect::<Vec<_>>()
        );
        let counts = workspace
            .smart_folder_counts(&device, &mut catalog, &a.info().id, false)
            .unwrap();
        assert_eq!(
            counts.iter().find(|c| c.id == child).unwrap().count as usize,
            expected.len()
        );
    };
    for location in [Some(folder.as_str()), Some(empty.as_str()), None] {
        let token = a
            .move_smart_folder(&parent, None, location, 0, edit_token(&a, &parent))
            .unwrap();
        assert_eq!(token, edit_token(&a, &parent));
        check(vec![&inside]);
    }
    let old = edit_token(&a, &child);
    let receipt = a.delete_folder(&folder).unwrap();
    check(vec![]);
    assert!(matches!(
        a.set_smart_folder_scope(&child, old, SmartFolderScope::Library),
        Err(crate::library::Error::SmartFolderChanged)
    ));
    a.restore_folder(receipt).unwrap();
    check(vec![&inside]);
    let receipt = a.delete_smart_folder(&parent).unwrap();
    check(vec![]);
    a.restore_smart_folder(receipt).unwrap();
    check(vec![&inside]);
    a.edit(
        std::slice::from_ref(&outside),
        &[ImageEdit::AddToFolder {
            folder_id: empty.clone(),
        }],
    )
    .unwrap();
    check(vec![&inside]);
    let token = a
        .set_smart_folder_scope(
            &parent,
            edit_token(&a, &parent),
            SmartFolderScope::Folder { id: empty.clone() },
        )
        .unwrap();
    check(vec![&outside]);
    a.set_smart_folder_scope(&parent, token, SmartFolderScope::Library)
        .unwrap();
    for location in [Some(folder.as_str()), Some(empty.as_str()), None] {
        a.move_smart_folder(&parent, None, location, 0, edit_token(&a, &parent))
            .unwrap();
        check(vec![&inside, &outside]);
    }
}

#[test]
fn placement_is_not_a_query_or_a_scope_write() {
    let query = include_str!("../smart_folders.rs");
    for field in [".parent_id", ".folder_id"] {
        assert!(!query.contains(field));
    }
    let source = include_str!("../../library/smart_folders.rs");
    let relocate = source
        .split_once("fn relocate(")
        .unwrap()
        .1
        .split_once("fn require_location")
        .unwrap()
        .0;
    let update = relocate
        .split_once("UPDATE smart_folder SET")
        .unwrap()
        .1
        .split_once("WHERE")
        .unwrap()
        .0;
    assert!(!update.contains("scope_") && !update.contains("query"));
    let columns = source
        .split_once("INSERT INTO smart_folder(")
        .unwrap()
        .1
        .split_once(')')
        .unwrap()
        .0;
    assert!(columns.contains("scope_folder_id") && columns.contains("scope_smart_id"));
}

/// What the dialog's "later" line promises (Q113): nobody files the image by hand.
#[test]
fn images_join_and_leave_as_tags_and_folders_change() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let folder = a.create_folder("People", None).unwrap();
    let file_away = |id: &str| {
        a.edit(
            &[id.to_owned()],
            &[ImageEdit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
    };
    let first = import(&a, 1);
    let plain = import(&a, 2);
    file_away(&first);
    file_away(&plain);
    tag(&a, &first, "fixture-red");
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&a).unwrap();
    let red = inspection
        .mappings
        .iter()
        .find(|m| m.legacy.names.iter().any(|n| n.name == "fixture-red"))
        .unwrap()
        .catalog_id
        .clone();
    let smart = a
        .create_smart_folder(
            SmartFolderEdit {
                name: "Red".into(),
                parent: None,
                containing_folder_id: Some(folder.clone()),
                scope: SmartFolderScope::Folder { id: folder.clone() },
                query: input(vec![TermInput::Tag {
                    id: red,
                    dismissed: vec![],
                }]),
            },
            inspection,
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut holds = |expected: &[&String]| {
        let page = workspace
            .browse(&device, &mut catalog, &smart_query(&a, &smart), false)
            .unwrap();
        let shown: BTreeSet<_> = page.cards.iter().map(|c| c.image_id.clone()).collect();
        assert_eq!(shown, expected.iter().map(|id| (*id).clone()).collect());
        let counts = workspace
            .smart_folder_counts(&device, &mut catalog, &a.info().id, false)
            .unwrap();
        assert_eq!(counts[0].count as usize, expected.len());
    };
    holds(&[&first]);
    tag(&a, &plain, "fixture-red");
    holds(&[&first, &plain]);
    // Tagged outside the folder it searches: it joins once it is in there.
    let later = import(&a, 3);
    tag(&a, &later, "fixture-red");
    holds(&[&first, &plain]);
    file_away(&later);
    holds(&[&first, &plain, &later]);
    a.edit(&[first], &[ImageEdit::Delete]).unwrap();
    holds(&[&plain, &later]);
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
fn reopened_reader_does_not_reuse_counts_for_same_revision() {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("lib"), "A").unwrap();
    import(&library, 1);
    let empty = library.create_folder("Empty", None).unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let id = library
        .create_smart_folder(
            SmartFolderEdit {
                name: "All".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: SearchInput::default(),
            },
            catalog.synchronize(&library).unwrap(),
        )
        .unwrap();
    let mut workspace = Workspace::open(dir.path()).unwrap();
    let mut count = |workspace: &mut Workspace| {
        workspace
            .smart_folder_counts(&device, &mut catalog, &library.info().id, false)
            .unwrap()[0]
            .count
    };
    assert_eq!(count(&mut workspace), 1);
    workspace.release_readers();
    library
        .set_smart_folder_scope(
            &id,
            edit_token(&library, &id),
            SmartFolderScope::Folder { id: empty },
        )
        .unwrap();
    assert_eq!(count(&mut workspace), 0);
}

thread_local! {
    static BEFORE_MATCH: std::cell::RefCell<Option<Box<dyn FnOnce()>>> = const { std::cell::RefCell::new(None) };
}

pub(super) fn before_match() {
    if let Some(action) = BEFORE_MATCH.take() {
        action();
    }
}

fn count_fixture() -> (
    tempfile::TempDir,
    Arc<WorkspaceSession>,
    Arc<Library>,
    String,
) {
    use crate::library::{SafeMode, TagTranslations};
    use crate::search::CatalogSearch;
    use crate::session::Hold;
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let search = CatalogSearch::new(
        app.clone(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    let session = Arc::new(WorkspaceSession::new(app, SafeMode::from(false), search));
    let library = session
        .with_libraries(|d| d.create(&dir.path().join("lib"), "A"))
        .unwrap();
    session.configure_library(&library);
    let image = import(&library, 1);
    let inspection = session
        .with_lens(false, Hold::Read, |_, _, c| c.synchronize(&library))
        .unwrap();
    library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Recent".into(),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query: input(vec![TermInput::Collected {
                    after: Some(0),
                    before: None,
                    within_days: None,
                }]),
            },
            inspection,
        )
        .unwrap();
    (dir, session, library, image)
}

#[test]
fn slow_counts_do_not_block_the_first_page() {
    use std::sync::mpsc;
    use std::time::Duration;

    let (_dir, session, library, image) = count_fixture();
    let session = &session;
    let library_id = library.info().id;
    let wall = query(WorkspaceScope::Library {
        library_id: library_id.clone(),
        scope: BrowseScope::All,
    });
    std::thread::scope(|scope| {
        let (started, ready) = mpsc::channel();
        let (resume, wait) = mpsc::channel();
        let (send, page) = mpsc::channel();
        let counts = scope.spawn(move || {
            BEFORE_MATCH.replace(Some(Box::new(move || {
                started.send(()).unwrap();
                wait.recv_timeout(Duration::from_secs(15)).unwrap();
            })));
            session.smart_folder_counts(&library_id, false)
        });
        ready.recv_timeout(Duration::from_secs(10)).unwrap();
        scope.spawn(move || {
            let _ = send.send(session.browse(false, &wall, |_, _| {}));
        });
        let result = page.recv_timeout(Duration::from_secs(3));
        resume.send(()).unwrap();
        assert_eq!(
            result.expect("first page waited for counts").unwrap().cards[0].image_id,
            image
        );
        assert_eq!(counts.join().unwrap().unwrap()[0].count, 1);
    });
}

#[test]
fn counts_reject_a_revoked_lens_even_if_the_switch_is_unchanged() {
    let (_dir, session, library, _) = count_fixture();
    let other = session.clone();
    BEFORE_MATCH.replace(Some(Box::new(move || other.visibility().revoke())));
    assert!(matches!(
        session.smart_folder_counts(&library.info().id, false),
        Err(WorkspaceLensError::LensStale(_))
    ));
}

#[test]
fn counts_reject_a_replaced_reader_and_retry_on_the_new_one() {
    let (_dir, session, library, _) = count_fixture();
    let other = session.clone();
    BEFORE_MATCH.replace(Some(Box::new(move || other.release_readers())));
    let count = || session.smart_folder_counts(&library.info().id, false);
    assert!(matches!(count(), Err(WorkspaceLensError::CursorExpired)));
    assert_eq!(count().unwrap()[0].count, 1);
}

#[test]
fn hundred_smart_folders_share_catalog_and_tag_reads() {
    use crate::library::{MATCH_TRANSACTIONS, TAG_READS};
    use crate::workspace::vocabulary::LOCAL_BUILDS;
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let lib = device.create(&dir.path().join("a"), "A").unwrap();
    lib.set_safe_mode(false);
    let images = [import(&lib, 1), import(&lib, 2), import(&lib, 3)];
    for i in 0..20 {
        tag(&lib, &images[i % 3], &format!("pair-{i}"));
    }
    lib.edit(
        &images[..1],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let inspection = catalog.synchronize(&lib).unwrap();
    let term = |i: usize| TermInput::Tag {
        id: inspection
            .mappings
            .iter()
            .find(|m| m.legacy.names.iter().any(|n| n.name == format!("pair-{i}")))
            .unwrap()
            .catalog_id
            .clone(),
        dismissed: vec![],
    };
    for i in 0..100 {
        let mut query = input(vec![term(i / 10), term(10 + i % 10)]);
        query.exact = true;
        lib.create_smart_folder(
            SmartFolderEdit {
                name: format!("Pair {i}"),
                parent: None,
                containing_folder_id: None,
                scope: SmartFolderScope::Library,
                query,
            },
            inspection.clone(),
        )
        .unwrap();
    }
    let mut w = Workspace::open(dir.path()).unwrap();
    LOCAL_BUILDS.set(0);
    for safe in [false, true, false] {
        TAG_READS.set(0);
        MATCH_TRANSACTIONS.set(0);
        let counts = w
            .smart_folder_counts(&device, &mut catalog, &lib.info().id, safe)
            .unwrap();
        assert_eq!(counts.len(), 100);
        assert_eq!(LOCAL_BUILDS.get(), 1);
        assert_eq!(MATCH_TRANSACTIONS.get(), 1);
        if safe {
            assert!(TAG_READS.get() <= 20);
        } else {
            assert_eq!(TAG_READS.get(), 20);
        }
        for value in counts {
            let page = w
                .browse(&device, &mut catalog, &smart_query(&lib, &value.id), safe)
                .unwrap();
            assert_eq!(value.count, page.total);
        }
    }
    assert_eq!(LOCAL_BUILDS.get(), 1);
}

#[test]
fn counts_reject_scope_change_during_matching() {
    let (_dir, session, library, _) = count_fixture();
    let empty = library.create_folder("Empty", None).unwrap();
    let id = library.smart_folders().unwrap()[0].id.clone();
    let writer = library.clone();
    BEFORE_MATCH.replace(Some(Box::new(move || {
        writer
            .set_smart_folder_scope(
                &id,
                edit_token(&writer, &id),
                SmartFolderScope::Folder { id: empty },
            )
            .unwrap();
    })));
    let count = || session.smart_folder_counts(&library.info().id, false);
    assert!(matches!(count(), Err(WorkspaceLensError::CursorExpired)));
    assert_eq!(count().unwrap()[0].count, 0);
}

#[test]
fn counts_reject_safe_mode_round_trip_during_matching() {
    let (_dir, session, library, _) = count_fixture();
    let other = session.clone();
    BEFORE_MATCH.replace(Some(Box::new(move || {
        let permit = other.visibility();
        permit.replace_safe_mode(true.into());
        permit.replace_safe_mode(false.into());
    })));
    assert!(matches!(
        session.smart_folder_counts(&library.info().id, false),
        Err(WorkspaceLensError::LensStale(_))
    ));
}

#[test]
fn counts_reject_approximation_change_during_matching() {
    let (_dir, session, library, _) = count_fixture();
    let other = session.clone();
    BEFORE_MATCH.replace(Some(Box::new(move || {
        other
            .with_workspace_resources(|workspace, _, _| {
                workspace.use_smart_folder_approx(BuiltinApproxTable::default());
                Ok(())
            })
            .unwrap();
    })));
    let count = || session.smart_folder_counts(&library.info().id, false);
    assert!(matches!(count(), Err(WorkspaceLensError::CursorExpired)));
    assert_eq!(count().unwrap()[0].count, 1);
}
