//! 工作区目录投影：所有登记根与单个资料库侧栏都按同一份安全快照计数。
use super::*;

impl Workspace {
    /// Every registered root and its complete directory tree share one safety/revision snapshot.
    pub fn directories(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        safe: bool,
    ) -> Result<WorkspaceDirectories, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let mut providers = Vec::with_capacity(snapshot.providers.len());
        for provider in &snapshot.providers {
            let (sidebar, unassigned, descendants) = if provider.registration.unavailable.is_none()
            {
                let library = self.provider(device, &provider.registration.library)?;
                let (sidebar, unassigned, descendants) =
                    directory_sidebar(&snapshot, provider, &library, safe)?;
                provider.confirm_reader(&library)?;
                (Some(sidebar), unassigned, descendants)
            } else {
                (None, 0, BTreeMap::new())
            };
            providers.push(WorkspaceDirectory {
                registration: provider.registration.clone(),
                sidebar,
                unassigned,
                descendants,
            });
        }
        snapshot.confirm_revision(self.snapshot(device, catalog)?.as_ref())?;
        Ok(WorkspaceDirectories {
            status: snapshot.status(safe),
            providers,
            registration_order: device.libraries().iter().map(|r| r.id.clone()).collect(),
        })
    }
    /// Compatibility projection of one provider; forest reads use `directories`.
    pub fn sidebar(
        &mut self,
        device: &DeviceLibraries,
        catalog: &mut TagCatalog,
        library_id: &str,
        safe: bool,
    ) -> Result<crate::library::Sidebar, CatalogError> {
        let snapshot = self.snapshot(device, catalog)?;
        let provider = snapshot
            .provider(library_id)
            .ok_or(CatalogError::UnknownMapping)?;
        // 与 `directories` 一样经长期打开的只读句柄读（#337）：不再每次重新打开资料库。
        let library = self.provider(device, &provider.registration.library)?;
        Ok(directory_sidebar(&snapshot, provider, &library, safe)?.0)
    }
}
fn directory_sidebar(
    snapshot: &Snapshot,
    provider: &Provider,
    library: &crate::Library,
    safe: bool,
) -> Result<(crate::library::Sidebar, u32, BTreeMap<String, u32>), CatalogError> {
    let mut sidebar = crate::library::Sidebar {
        all: 0,
        trash: 0,
        folders: library.folder_structure()?,
    };
    let mut unassigned = 0;
    let mut direct: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for image in provider.images.iter() {
        if !snapshot.visible_hash(&image.sha256, safe) {
            continue;
        }
        if image.deleted {
            sidebar.trash += 1;
            continue;
        }
        sidebar.all += 1;
        unassigned += u32::from(image.folders.is_empty());
        for folder in &image.folders {
            direct.entry(folder).or_default().insert(&image.id);
        }
    }
    fn count<'a>(
        node: &mut crate::library::FolderNode,
        direct: &mut BTreeMap<&str, BTreeSet<&'a str>>,
        counts: &mut BTreeMap<String, u32>,
    ) -> BTreeSet<&'a str> {
        let mut images = direct.remove(node.id.as_str()).unwrap_or_default();
        node.count = images.len() as u32;
        for child in &mut node.children {
            let mut subtree = count(child, direct, counts);
            if subtree.len() > images.len() {
                std::mem::swap(&mut images, &mut subtree);
            }
            images.extend(subtree);
        }
        counts.insert(node.id.clone(), images.len() as u32);
        images
    }
    let mut descendants = BTreeMap::new();
    for root in &mut sidebar.folders {
        count(root, &mut direct, &mut descendants);
    }
    Ok((sidebar, unassigned, descendants))
}

#[test]
fn shared_bytes_are_counted_once_per_subtree_and_sealed_across_libraries() {
    use crate::library::{ContentRating, ImageEdit, ImportSource};

    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let app = root.join("app");
    let mut device = DeviceLibraries::open(&app).unwrap();
    let mut catalog = TagCatalog::open(&app).unwrap();
    let mut workspace = Workspace::open(&app).unwrap();
    let png = root.join("shared.png");
    image::RgbImage::new(4, 8).save(&png).unwrap();
    let mut roots = std::collections::HashMap::new();
    for name in ["a", "b"] {
        let library = device.create(&root.join(name), name).unwrap();
        let parent = library.create_folder("root", None).unwrap();
        let mut edits = Vec::new();
        for child in ["left", "right"] {
            edits.push(ImageEdit::AddToFolder {
                folder_id: library.create_folder(child, Some(&parent)).unwrap(),
            });
        }
        roots.insert(library.info().id.clone(), parent);
        let report = library
            .import(ImportSource {
                paths: vec![png.clone()],
            })
            .wait();
        let id = report.items[0].outcome.image_id().unwrap().to_owned();
        if name == "b" {
            edits.push(ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            });
        }
        library.edit(&[id], &edits).unwrap();
    }
    for (safe, expected) in [(false, 1), (true, 0)] {
        let forest = workspace.directories(&device, &mut catalog, safe).unwrap();
        assert_eq!(forest.providers.len(), 2);
        for tree in forest.providers {
            let parent = &roots[&tree.registration.library.id];
            assert_eq!(tree.descendants[parent], expected);
            let sidebar = tree.sidebar.unwrap();
            assert_eq!(sidebar.all, expected);
            assert_eq!(sidebar.folders[0].count, 0);
            assert!(
                sidebar.folders[0]
                    .children
                    .iter()
                    .all(|c| c.count == expected)
            );
        }
    }
}
