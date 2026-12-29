use super::*;
use crate::approx::{ApproxRelation, PersonalApprox};
use crate::library::SmartFolderEdit;
use crate::library::SmartFolderScope;
use crate::library::{
    ContentRating, ImageEdit, ImportSource, Library, TagEdit, TagNamespace, TagRef,
};
use crate::tag_catalog::{CatalogApproxEdit, CatalogCorrection};

fn import(library: &Library, shade: u8, tags: &[&str]) -> String {
    let file = library.info().root.join(format!("tile-{shade}.png"));
    image::RgbaImage::from_pixel(2, 2, image::Rgba([shade, 0, 0, 255]))
        .save(&file)
        .unwrap();
    let id = library
        .import(ImportSource { paths: vec![file] })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    let edits: Vec<_> = tags
        .iter()
        .map(|name| TagEdit::Add {
            tag: TagRef::Named {
                namespace: TagNamespace::General,
                name: (*name).into(),
                lang: "en".into(),
            },
        })
        .collect();
    library
        .edit_tags(std::slice::from_ref(&id), &edits)
        .unwrap();
    id
}

struct Fixture {
    _dir: tempfile::TempDir,
    device: DeviceLibraries,
    catalog: TagCatalog,
    workspace: Workspace,
    library: std::sync::Arc<Library>,
    folder: String,
    ids: BTreeMap<String, String>,
}

/// The folder holds red×3 (one of them in a subfolder, also side), side×1, a sealed red and a
/// red in the trash; one more red and an untagged image lie outside it.
fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let mut device = DeviceLibraries::open(dir.path()).unwrap();
    let library = device.create(&dir.path().join("a"), "A").unwrap();
    library.set_safe_mode(false);
    let folder = library.create_folder("People", None).unwrap();
    let sub = library.create_folder("Hair", Some(&folder)).unwrap();
    let put = |id: &str, folder: &str| {
        library
            .edit(
                &[id.to_owned()],
                &[ImageEdit::AddToFolder {
                    folder_id: folder.to_owned(),
                }],
            )
            .unwrap();
    };
    put(&import(&library, 1, &["fixture-red"]), &folder);
    put(&import(&library, 2, &["fixture-red", "fixture-side"]), &sub);
    put(&import(&library, 3, &["fixture-side"]), &folder);
    let sealed = import(&library, 4, &["fixture-red", "fixture-sealed-only"]);
    put(&sealed, &folder);
    library
        .edit(
            &[sealed],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let trashed = import(&library, 5, &["fixture-red"]);
    put(&trashed, &folder);
    library.edit(&[trashed], &[ImageEdit::Delete]).unwrap();
    import(&library, 6, &["fixture-red", "fixture-outside"]);
    put(&import(&library, 8, &["fixture-red"]), &folder);
    import(&library, 7, &[]);
    let mut catalog = TagCatalog::open(dir.path()).unwrap();
    let ids = catalog
        .synchronize(&library)
        .unwrap()
        .mappings
        .iter()
        .flat_map(|m| {
            m.legacy
                .names
                .iter()
                .map(|n| (n.name.clone(), m.catalog_id.clone()))
        })
        .collect();
    let workspace = Workspace::open(dir.path()).unwrap();
    Fixture {
        _dir: dir,
        device,
        catalog,
        workspace,
        library,
        folder,
        ids,
    }
}

impl Fixture {
    fn in_library(&self, scope: BrowseScope) -> WorkspaceScope {
        WorkspaceScope::Library {
            library_id: self.library.info().id,
            scope,
        }
    }

    fn common(&mut self, scope: &WorkspaceScope, limit: usize, safe: bool) -> Vec<CommonTag> {
        self.offered(scope, limit, false, safe)
    }

    fn offered(
        &mut self,
        scope: &WorkspaceScope,
        limit: usize,
        exact: bool,
        safe: bool,
    ) -> Vec<CommonTag> {
        self.workspace
            .common_tags(
                &self.device,
                &mut self.catalog,
                scope,
                "en",
                limit,
                exact,
                safe,
                &BuiltinApproxTable::default(),
            )
            .unwrap()
    }

    /// What the dialog previews once this tag is the only condition.
    fn preview(
        &mut self,
        scope: &WorkspaceScope,
        tag: &str,
        exact: bool,
        safe: bool,
    ) -> WorkspacePage {
        let input = SearchInput {
            conditions: vec![ConditionInput {
                any: vec![TermInput::Tag {
                    id: tag.into(),
                    dismissed: vec![],
                }],
                negate: false,
            }],
            exact,
        };
        let conditions = self
            .workspace
            .resolve(
                &self.device,
                &mut self.catalog,
                &input,
                "en",
                safe,
                &BuiltinApproxTable::default(),
            )
            .unwrap();
        self.workspace
            .browse(
                &self.device,
                &mut self.catalog,
                &WorkspaceQuery {
                    scope: scope.clone(),
                    conditions,
                    cursor: None,
                    limit: PICTURES,
                    known_placeholders: vec![],
                    stack_sets: false,
                    ..Default::default()
                },
                safe,
            )
            .unwrap()
    }

    fn named(&mut self, scope: &WorkspaceScope, safe: bool) -> Vec<(String, u32)> {
        self.common(scope, 6, safe)
            .into_iter()
            .map(|c| (c.tag.name, c.count))
            .collect()
    }
}

fn names(found: &[(&str, u32)]) -> Vec<(String, u32)> {
    found.iter().map(|&(n, c)| (n.to_owned(), c)).collect()
}

#[test]
fn each_place_offers_its_own_tags_and_their_real_results() {
    let mut f = fixture();
    let folder = f.in_library(BrowseScope::FolderTree {
        id: f.folder.clone(),
    });
    let inspection = f.catalog.inspect().unwrap();
    let smart = f
        .library
        .create_smart_folder(
            SmartFolderEdit {
                name: "Side".into(),
                parent: None,
                containing_folder_id: Some(f.folder.clone()),
                scope: SmartFolderScope::Folder {
                    id: f.folder.clone(),
                },
                query: SearchInput {
                    conditions: vec![ConditionInput {
                        any: vec![TermInput::Tag {
                            id: f.ids["fixture-side"].clone(),
                            dismissed: vec![],
                        }],
                        negate: false,
                    }],
                    exact: false,
                },
            },
            inspection,
        )
        .unwrap();
    let smart = WorkspaceScope::SmartFolder {
        library_id: f.library.info().id,
        id: smart,
    };
    let whole = f.in_library(BrowseScope::All);

    // Subfolders count; the trash and images outside do not, nor does what safe mode hides.
    assert_eq!(
        f.named(&folder, true),
        names(&[("fixture-red", 3), ("fixture-side", 2)])
    );
    assert_eq!(
        f.named(&folder, false),
        names(&[
            ("fixture-red", 4),
            ("fixture-side", 2),
            ("fixture-sealed-only", 1)
        ])
    );
    // Every image of the parent already has its condition: that tag comes last.
    assert_eq!(
        f.named(&smart, true),
        names(&[("fixture-red", 1), ("fixture-side", 2)])
    );
    assert_eq!(
        f.named(&whole, true),
        names(&[
            ("fixture-red", 4),
            ("fixture-side", 2),
            ("fixture-outside", 1)
        ])
    );
    assert_eq!(f.common(&whole, 2, true).len(), 2);

    for scope in [&folder, &smart, &whole] {
        for safe in [true, false] {
            for offered in f.common(scope, 6, safe) {
                let page = f.preview(scope, &offered.tag.id, false, safe);
                assert_eq!(offered.count, page.total);
                let ids = |cards: &[WorkspaceCard]| {
                    cards.iter().map(|c| c.id.clone()).collect::<Vec<_>>()
                };
                assert_eq!(ids(&offered.cards), ids(&page.cards));
            }
        }
    }
}

#[test]
fn similar_tags_share_one_suggestion_that_counts_both() {
    let mut f = fixture();
    let (red, outside) = (
        f.ids["fixture-red"].clone(),
        f.ids["fixture-outside"].clone(),
    );
    f.workspace
        .edit_approx(
            &f.device,
            &mut f.catalog,
            &CatalogApproxEdit::Set {
                rules: vec![PersonalApprox {
                    a: f.ids["fixture-side"].clone(),
                    b: red.clone(),
                    relation: ApproxRelation::Similar,
                }],
            },
            true,
        )
        .unwrap();
    let whole = f.in_library(BrowseScope::All);
    let found = f.common(&whole, 6, true);
    // red and side find the same five images; only the more frequent one is offered.
    assert_eq!(
        found
            .iter()
            .map(|c| (c.tag.id.clone(), c.count))
            .collect::<Vec<_>>(),
        [(red.clone(), 5), (outside.clone(), 1)]
    );

    // An exact search takes each tag alone, and so does what is offered for it.
    let side = f.ids["fixture-side"].clone();
    let found = f.offered(&whole, 6, true, true);
    assert_eq!(
        found
            .iter()
            .map(|c| (c.tag.id.clone(), c.count))
            .collect::<Vec<_>>(),
        [(red, 4), (side, 2), (outside, 1)]
    );
    for offered in found {
        let page = f.preview(&whole, &offered.tag.id, true, true);
        assert_eq!(offered.count, page.total);
    }
}

/// Two local tags of one shared tag on the same images are one tag on those images, not twice
/// as many: half of a place must not pass for "nearly all of it" and drop behind rarer tags.
#[test]
fn merged_tags_count_each_image_once() {
    let mut f = fixture();
    let place = f.library.create_folder("Merged", None).unwrap();
    for shade in 20..30 {
        let tags: &[&str] = match shade {
            20..25 => &["fixture-hue", "fixture-colour"],
            25 => &["fixture-rare"],
            _ => &[],
        };
        let id = import(&f.library, shade, tags);
        f.library
            .edit(
                &[id],
                &[ImageEdit::AddToFolder {
                    folder_id: place.clone(),
                }],
            )
            .unwrap();
    }
    let synced = f.catalog.synchronize(&f.library).unwrap();
    let mapping = |name: &str| {
        synced
            .mappings
            .iter()
            .find(|m| m.legacy.names.iter().any(|n| n.name == name))
            .unwrap()
    };
    let shared = mapping("fixture-hue").catalog_id.clone();
    f.catalog
        .correct(
            &f.library,
            &mapping("fixture-colour").local_tag_id,
            CatalogCorrection::Use {
                catalog_id: shared.clone(),
            },
        )
        .unwrap();
    let place = f.in_library(BrowseScope::FolderTree { id: place });
    let found = f.common(&place, 6, true);
    assert_eq!(
        found.iter().map(|c| c.count).collect::<Vec<_>>(),
        [5, 1],
        "the merged tag comes first with its five images"
    );
    assert_eq!(found[0].tag.id, shared);
    let whole = f.in_library(BrowseScope::All);
    let snapshot = f.workspace.snapshot(&f.device, &mut f.catalog).unwrap();
    let id = f.library.info().id;
    assert_eq!(
        library_shared_counts(&snapshot, &id, true)[shared.as_str()],
        5
    );
    assert!(
        f.common(&whole, 6, true)
            .iter()
            .any(|c| c.tag.id == shared && c.count == 5)
    );
}

#[test]
fn a_place_without_tagged_images_and_a_scope_without_a_library_offer_nothing() {
    let mut f = fixture();
    let empty = f.library.create_folder("Empty", None).unwrap();
    let empty = f.in_library(BrowseScope::FolderTree { id: empty });
    assert!(f.common(&empty, 6, true).is_empty());
    assert!(f.common(&WorkspaceScope::All, 6, true).is_empty());
}

#[test]
fn reading_suggestions_leaves_the_walls_results_cached() {
    let mut f = fixture();
    // More suggestions than the browse cache keeps results.
    import(&f.library, 9, &["fixture-a", "fixture-b", "fixture-c"]);
    f.catalog.synchronize(&f.library).unwrap();
    let whole = f.in_library(BrowseScope::All);
    let query = WorkspaceQuery {
        scope: whole.clone(),
        conditions: ConditionTree::default(),
        cursor: None,
        limit: 2,
        known_placeholders: vec![],
        stack_sets: false,
        ..Default::default()
    };
    let first = f
        .workspace
        .browse(&f.device, &mut f.catalog, &query, true)
        .unwrap();
    assert_eq!(f.common(&whole, 6, true).len(), 6);
    let builds = f.workspace.browse_builds();
    let mut rest = query;
    rest.cursor = first.next_cursor;
    f.workspace
        .browse(&f.device, &mut f.catalog, &rest, true)
        .unwrap();
    assert_eq!(f.workspace.browse_builds(), builds);
}
