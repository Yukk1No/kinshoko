use super::*;
use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::library::ContentRating;
use kinshoko_core::search::{ConditionInput, SearchInput, TermInput};

#[test]
fn a_folder_term_matches_only_its_owning_provider_and_keeps_safe_mode() {
    let dir = tempfile::tempdir().unwrap();
    let app = dir.path().join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let a = device.create(&dir.path().join("a"), "A").unwrap();
    let b = device.create(&dir.path().join("b"), "B").unwrap();
    let folder = a.create_folder("Paintings", None).unwrap();
    let child = a.create_folder("Sketches", Some(&folder)).unwrap();
    let matching = import(&a, dir.path(), 10);
    let sealed = import(&a, dir.path(), 20);
    let other = import(&b, dir.path(), 10);
    a.edit(
        &[matching.clone(), sealed.clone()],
        &[ImageEdit::AddToFolder { folder_id: child }],
    )
    .unwrap();
    a.edit(
        &[sealed],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let input = SearchInput {
        conditions: vec![ConditionInput {
            any: vec![TermInput::Folder { id: folder }],
            negate: false,
        }],
        exact: true,
    };
    let conditions = workspace
        .resolve(
            &device,
            &mut catalog,
            &input,
            "en",
            true,
            &BuiltinApproxTable::default(),
        )
        .unwrap();
    let all = WorkspaceQuery {
        scope: WorkspaceScope::All,
        conditions,
        ..query(&a, BrowseScope::All)
    };
    let safe = workspace.browse(&device, &mut catalog, &all, true).unwrap();
    assert_eq!(safe.total, 1);
    assert_eq!(safe.cards[0].image_id, matching);
    assert!(
        safe.cards[0]
            .sources
            .iter()
            .any(|s| s.image_id == other && !s.matches)
    );
    assert_eq!(
        workspace
            .browse(&device, &mut catalog, &all, false)
            .unwrap()
            .total,
        2
    );
}
