//! 详情面板选中几张时的汇总，以及没有选中时的常用标签。
use image::{Rgba, RgbaImage};
use kinshoko_core::library::{
    ContentRating, Error, ImageEdit, ImportSource, SafeMode, TagEdit, TagNamespace, TagRef,
};
use kinshoko_core::safe_mode::SafeModeState;
use kinshoko_core::tag_catalog::{CatalogCorrection, CatalogError, TagCatalog};
use kinshoko_core::workspace::{SelectionOverview, Workspace};
use kinshoko_core::{DeviceLibraries, Library};

struct Fixture {
    _dir: tempfile::TempDir,
    device: DeviceLibraries,
    catalog: TagCatalog,
    workspace: Workspace,
    library: std::sync::Arc<Library>,
    ids: Vec<String>,
}

fn tag(name: &str) -> TagEdit {
    TagEdit::Add {
        tag: TagRef::Named {
            namespace: TagNamespace::General,
            name: name.into(),
            lang: "en".into(),
        },
    }
}

impl Fixture {
    fn new(images: u8) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let mut device = DeviceLibraries::open(&app).unwrap();
        let library = device.create(&dir.path().join("a"), "A").unwrap();
        let ids = (0..images)
            .map(|seed| {
                let path = dir.path().join(format!("{seed}.png"));
                RgbaImage::from_pixel(4, 4, Rgba([seed, 34, 56, 255]))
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
            })
            .collect();
        Self {
            catalog: TagCatalog::open(&app).unwrap(),
            workspace: Workspace::open(&app).unwrap(),
            device,
            library,
            ids,
            _dir: dir,
        }
    }

    fn overview(&mut self, ids: &[String], on: bool) -> Result<SelectionOverview, CatalogError> {
        self.library.set_safe_mode(on);
        let id = self.library.info().id.clone();
        self.workspace.selection_overview(
            &self.device,
            &mut self.catalog,
            &SafeModeState::new(SafeMode::new(on, Default::default())),
            &id,
            ids,
            "en",
        )
    }
}

fn names(found: &SelectionOverview) -> Vec<(&str, u32)> {
    found
        .tags
        .iter()
        .map(|t| (t.tag.name.as_str(), t.count))
        .collect()
}

#[test]
fn tags_folders_and_ratings_are_counted_over_the_chosen_images_only() {
    let mut f = Fixture::new(4);
    let [a, b, c, other] = f.ids.clone().try_into().unwrap();
    let folder = f.library.create_folder("faces", None).unwrap();
    f.library
        .edit_tags(&[a.clone(), b.clone(), c.clone()], &[tag("cat")])
        .unwrap();
    f.library
        .edit_tags(&[a.clone(), b.clone(), other.clone()], &[tag("book")])
        .unwrap();
    f.library.edit_tags(&[other], &[tag("elsewhere")]).unwrap();
    f.library
        .edit(
            &[a.clone(), c.clone()],
            &[
                ImageEdit::AddToFolder {
                    folder_id: folder.clone(),
                },
                ImageEdit::SetRating {
                    rating: ContentRating::General,
                },
            ],
        )
        .unwrap();

    // 同一张给两次只算一次。
    let found = f.overview(&[a.clone(), b, c, a], false).unwrap();
    assert_eq!(names(&found), [("cat", 3), ("book", 2)]);
    assert_eq!(found.folders.len(), 1);
    assert_eq!(
        (found.folders[0].folder_id.as_str(), found.folders[0].count),
        (folder.as_str(), 2)
    );
    assert_eq!(
        found
            .ratings
            .iter()
            .map(|r| (r.rating, r.count))
            .collect::<Vec<_>>(),
        [(Some(ContentRating::General), 2), (None, 1)]
    );
}

#[test]
fn a_tally_tag_can_be_added_to_every_chosen_image() {
    let mut f = Fixture::new(2);
    let ids = f.ids.clone();
    f.library.edit_tags(&ids[..1], &[tag("cat")]).unwrap();
    let id = f.overview(&ids, false).unwrap().tags[0].tag.id.clone();
    f.library
        .edit_tags(
            &ids,
            &[TagEdit::Add {
                tag: TagRef::Id { id },
            }],
        )
        .unwrap();
    assert_eq!(names(&f.overview(&ids, false).unwrap()), [("cat", 2)]);
}

/// 两张图各带一个本库标签，两个标签是同一个统一标签：张数合起来算，也交出两个本库 id。
#[test]
fn a_tally_names_every_local_tag_it_counts() {
    let mut f = Fixture::new(2);
    let ids = f.ids.clone();
    f.library.edit_tags(&ids[..1], &[tag("cat")]).unwrap();
    f.library.edit_tags(&ids[1..], &[tag("kitty")]).unwrap();
    let before = f.overview(&ids, false).unwrap();
    let mut locals = before
        .tags
        .iter()
        .flat_map(|t| t.local_ids.clone())
        .collect::<Vec<_>>();
    locals.sort();
    assert_eq!(locals.len(), 2);
    let inspection = f.catalog.synchronize(&f.library).unwrap();
    let catalog_id = |local: &str| {
        let found = inspection.mappings.iter().find(|m| m.local_tag_id == local);
        found.unwrap().catalog_id.clone()
    };
    let target = catalog_id(&locals[0]);
    f.catalog
        .correct(
            &f.library,
            &locals[1],
            CatalogCorrection::Use { catalog_id: target },
        )
        .unwrap();

    let found = f.overview(&ids, false).unwrap();
    assert_eq!(found.tags.len(), 1);
    assert_eq!(
        (found.tags[0].count, &found.tags[0].local_ids),
        (2, &locals)
    );
    let rejects = locals
        .iter()
        .map(|id| TagEdit::Reject {
            tag: TagRef::Id { id: id.clone() },
        })
        .collect::<Vec<_>>();
    f.library.edit_tags(&ids, &rejects).unwrap();
    assert!(f.overview(&ids, false).unwrap().tags.is_empty());
}

#[test]
fn a_sealed_image_refuses_the_whole_overview() {
    let mut f = Fixture::new(2);
    let ids = f.ids.clone();
    f.library
        .edit(
            &ids[..1],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    assert!(f.overview(&ids, false).is_ok());
    assert!(matches!(
        f.overview(&ids, true),
        Err(CatalogError::Library(Error::UnknownImage))
    ));
}

/// 本库里没有分级，别的资料库里的同一文件是成人级：同样整个不给。
#[test]
fn a_copy_sealed_in_another_library_refuses_the_whole_overview() {
    let mut f = Fixture::new(2);
    let ids = f.ids.clone();
    assert!(f.overview(&ids, true).is_ok());
    let other = f.device.create(&f._dir.path().join("b"), "B").unwrap();
    let copy = other
        .import(ImportSource {
            paths: vec![f._dir.path().join("0.png")],
        })
        .wait()
        .items[0]
        .outcome
        .image_id()
        .unwrap()
        .to_owned();
    other
        .edit(
            &[copy],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    assert!(f.overview(&ids, false).is_ok());
    assert!(matches!(
        f.overview(&ids, true),
        Err(CatalogError::Library(Error::UnknownImage))
    ));
}

#[test]
fn top_tags_rank_visible_general_tags() {
    let mut f = Fixture::new(3);
    let ids = f.ids.clone();
    f.library.edit_tags(&ids, &[tag("cat")]).unwrap();
    f.library.edit_tags(&ids[..2], &[tag("book")]).unwrap();
    f.library.edit_tags(&ids[..1], &[tag("sealed")]).unwrap();
    f.library
        .edit(
            &ids[..1],
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let mut top = |limit, safe| {
        f.workspace
            .top_tags(&f.device, &mut f.catalog, "en", limit, safe)
            .unwrap()
            .into_iter()
            .map(|t| (t.tag.name, t.count))
            .collect::<Vec<_>>()
    };
    let named = |list: &[(&str, u32)]| {
        list.iter()
            .map(|(n, c)| ((*n).to_owned(), *c))
            .collect::<Vec<_>>()
    };
    assert_eq!(top(2, false), named(&[("cat", 3), ("book", 2)]));
    assert_eq!(top(9, true), named(&[("cat", 2), ("book", 1)]));
}
