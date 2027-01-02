//! 导入文件夹时保留里面的子文件夹：每张图落到保存位置下面同名的子文件夹里。
//!
//! 只选了一个文件夹时，它里面的内容直接放进保存位置；同时选了几项时，每个文件夹连同自己的名字保留，
//! 否则几个文件夹的图会混在一起。文件夹在第一张图提交的那个事务里才建，没有图进来的子文件夹不建；
//! 保存位置下已有同名的就放进去，所以重新导入同一个文件夹不会多出一份。Eagle 条目带着自己的文件夹，
//! 不走这里。
use super::*;
use crate::library::{folders, types::ImportFolder};
use std::collections::HashMap;
use std::path::Component;

#[derive(Default)]
pub(super) struct Subfolders {
    roots: Vec<ImportFolder>,
    /// 这次任务已经用到的子文件夹：从保存位置往下的名字 → 文件夹 id。导入期间画师给它改名或移动，
    /// 后面的图仍跟着它走。
    used: Mutex<HashMap<Vec<String>, String>>,
    /// 正在接收导入的文件夹登记表（见 [`ReceivingFolder`]）：用到的子文件夹在任务结束前不能删除。
    receiving: Arc<Mutex<Vec<String>>>,
}

impl ImportFolder {
    /// 所选路径里要保留结构的文件夹；Eagle 库和条目除外。
    fn selected(paths: &[PathBuf]) -> Vec<Self> {
        let named = paths.len() > 1;
        paths
            .iter()
            .filter(|path| path.is_dir() && !eagle::is_library(path) && !eagle::is_item(path))
            .map(|path| Self {
                path: path.clone(),
                named,
            })
            .collect()
    }
}

impl Subfolders {
    /// `given` 是重试时沿用的原来那次所选的文件夹；为空时按这次选的路径算。
    pub(super) fn new(inner: &Inner, given: Vec<ImportFolder>, paths: &[PathBuf]) -> Self {
        Self {
            roots: if given.is_empty() {
                ImportFolder::selected(paths)
            } else {
                given
            },
            used: Mutex::default(),
            receiving: inner.import_folders.clone(),
        }
    }

    pub(super) fn roots(&self) -> &[ImportFolder] {
        &self.roots
    }

    /// 这次有图放进了子文件夹。
    pub(super) fn any_used(&self) -> bool {
        !self
            .used
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty()
    }

    /// 这个文件在保存位置下面该进哪一层；直接放在保存位置时为空。
    pub(super) fn of(&self, file: &Path) -> Vec<String> {
        let Some((root, inside)) = self
            .roots
            .iter()
            .find_map(|root| Some((root, file.strip_prefix(&root.path).ok()?)))
        else {
            return Vec::new();
        };
        let own = root.path.file_name().filter(|_| root.named);
        let parents = inside.parent().into_iter().flat_map(Path::components);
        own.into_iter()
            .chain(parents.filter_map(|part| match part {
                Component::Normal(name) => Some(name),
                _ => None,
            }))
            // 全是空白的名字不能当文件夹名，这一层并进上一层。
            .filter_map(|name| folders::valid_name(&name.to_string_lossy()).ok())
            .collect()
    }

    /// 在提交事务里找到或建好 `names` 这一层，返回最终的保存位置。
    pub(super) fn resolve(
        &self,
        tx: &rusqlite::Connection,
        destination: &SaveDestination,
        names: &[String],
    ) -> Result<SaveDestination, Error> {
        let mut destination = destination.clone();
        let mut used = self.used.lock().unwrap_or_else(|e| e.into_inner());
        for depth in 1..=names.len() {
            let path = &names[..depth];
            // 记下的文件夹可能随那一项的事务撤回了，每次都核对。
            let known = match used.get(path) {
                Some(id) => match folders::ensure_folder(tx, id) {
                    Ok(()) => Some(id.clone()),
                    Err(Error::UnknownFolder) => None,
                    Err(error) => return Err(error),
                },
                None => None,
            };
            let id = match known {
                Some(id) => id,
                None => {
                    let parent = destination.folder_id.as_deref();
                    let id = folders::child_named(tx, parent, &names[depth - 1])?;
                    // 与删除文件夹一样在写线程上拿这把锁，两者不会交错。
                    self.receiving
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .push(id.clone());
                    if let Some(gone) = used.insert(path.to_vec(), id.clone()) {
                        self.release(&gone);
                    }
                    id
                }
            };
            destination.folder_id = Some(id);
        }
        Ok(destination)
    }

    fn release(&self, id: &str) {
        let mut receiving = self.receiving.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(at) = receiving.iter().position(|f| f == id) {
            receiving.swap_remove(at);
        }
    }
}

impl Drop for Subfolders {
    fn drop(&mut self) {
        let used = std::mem::take(self.used.get_mut().unwrap_or_else(|e| e.into_inner()));
        for id in used.values() {
            self.release(id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{FolderNode, Library};

    struct Setup {
        dir: tempfile::TempDir,
        library: Library,
    }

    impl Setup {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let library = Library::create(&dir.path().join("lib"), "库").unwrap();
            Self { dir, library }
        }

        /// 在来源文件夹里写一张图；`seed` 决定内容。
        fn png(&self, path: &str, seed: u8) -> PathBuf {
            let path = self.dir.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            image::RgbImage::from_pixel(4, 4, image::Rgb([seed, 0, 0]))
                .save(&path)
                .unwrap();
            path
        }

        fn import(&self, paths: &[&str], folder: Option<&str>) -> ImportReport {
            let paths = paths.iter().map(|p| self.dir.path().join(p)).collect();
            self.run(paths, folder, Vec::new())
        }

        fn run(
            &self,
            paths: Vec<PathBuf>,
            folder: Option<&str>,
            folders: Vec<ImportFolder>,
        ) -> ImportReport {
            start_validated(
                self.library.inner.clone(),
                ImportSource { paths },
                ImportOptions::default(),
                SaveDestination {
                    library_id: self.library.info().id.clone(),
                    folder_id: folder.map(str::to_owned),
                },
                ImportExtras {
                    track: folder.is_some(),
                    folders,
                    ..Default::default()
                },
            )
            .unwrap()
            .wait()
        }

        /// 文件夹树，写成 `人物(2)[正面(1)]` 这样。
        fn tree(&self) -> String {
            fn draw(nodes: &[FolderNode]) -> String {
                let nodes = nodes.iter().map(|node| {
                    let inner = draw(&node.children);
                    let inner = if inner.is_empty() {
                        inner
                    } else {
                        format!("[{inner}]")
                    };
                    format!("{}({}){inner}", node.name, node.count)
                });
                nodes.collect::<Vec<_>>().join(" ")
            }
            draw(&self.library.sidebar().unwrap().folders)
        }

        fn unassigned(&self) -> u32 {
            self.library
                .inner
                .readers
                .get()
                .query_row(
                    "SELECT COUNT(*) FROM image WHERE id NOT IN (SELECT image_id FROM folder_member)",
                    [],
                    |row| row.get(0),
                )
                .unwrap()
        }
    }

    #[test]
    fn one_folder_keeps_its_subfolders_under_the_destination() {
        let s = Setup::new();
        s.png("参考/封面.png", 1);
        s.png("参考/人物/a.png", 2);
        s.png("参考/人物/正面/b.png", 3);
        s.png("参考/场景/c.png", 4);
        let report = s.import(&["参考"], None);
        assert!(report.subfolders);
        assert_eq!(s.tree(), "人物(1)[正面(1)] 场景(1)");
        assert_eq!(s.unassigned(), 1, "直接放在所选文件夹里的图进未归类");

        let target = s.library.create_folder("收集", None).unwrap();
        s.import(&["参考"], Some(&target));
        assert_eq!(
            s.tree(),
            "人物(1)[正面(1)] 场景(1) 收集(1)[人物(1)[正面(1)] 场景(1)]"
        );
    }

    #[test]
    fn importing_again_reuses_folders_of_the_same_name() {
        let s = Setup::new();
        s.library.create_folder("人物", None).unwrap();
        s.png("参考/人物/a.png", 1);
        s.import(&["参考"], None);
        s.png("参考/人物/b.png", 2);
        s.import(&["参考"], None);
        assert_eq!(s.tree(), "人物(2)");
    }

    #[test]
    fn several_selected_folders_each_keep_their_own_name() {
        let s = Setup::new();
        s.png("人物/a.png", 1);
        s.png("场景/夜晚/b.png", 2);
        s.png("单张.png", 3);
        s.import(&["人物", "场景", "单张.png"], None);
        assert_eq!(s.tree(), "人物(1) 场景(0)[夜晚(1)]");
        assert_eq!(s.unassigned(), 1);
    }

    #[test]
    fn a_folder_without_subfolders_adds_no_folder() {
        let s = Setup::new();
        s.png("参考/a.png", 1);
        let report = s.import(&["参考"], None);
        assert!(!report.subfolders);
        assert_eq!((s.tree().as_str(), s.unassigned()), ("", 1));
    }

    #[test]
    fn a_subfolder_without_any_imported_image_is_not_created() {
        let s = Setup::new();
        s.png("参考/人物/a.png", 1);
        std::fs::create_dir_all(s.dir.path().join("参考/空的")).unwrap();
        std::fs::create_dir_all(s.dir.path().join("参考/文档")).unwrap();
        std::fs::write(s.dir.path().join("参考/文档/说明.txt"), "x").unwrap();
        s.import(&["参考"], None);
        assert_eq!(s.tree(), "人物(1)");
    }

    #[test]
    fn the_same_image_in_two_subfolders_is_in_both() {
        let s = Setup::new();
        s.png("参考/人物/a.png", 1);
        s.png("参考/场景/a.png", 1);
        s.import(&["参考"], None);
        assert_eq!(s.tree(), "人物(1) 场景(1)");
        assert_eq!(s.library.sidebar().unwrap().all, 1);
    }

    #[test]
    fn a_duplicate_in_the_trash_creates_no_subfolder() {
        let s = Setup::new();
        let image = s.png("参考/人物/a.png", 1);
        let report = s.run(vec![image], None, Vec::new());
        let id = report.items[0].outcome.image_id().unwrap().to_owned();
        let delete = [crate::library::ImageEdit::Delete];
        s.library.edit(&[id], &delete).unwrap();
        assert!(!s.import(&["参考"], None).subfolders);
        assert_eq!(s.tree(), "");
    }

    /// 回执里的“重新导入”只带失败的文件，它们仍回到自己的子文件夹。
    #[test]
    fn retrying_a_failed_file_puts_it_in_its_subfolder() {
        let s = Setup::new();
        let broken = s.png("参考/人物/a.png", 1);
        let bytes = std::fs::read(&broken).unwrap();
        std::fs::write(&broken, &bytes[..bytes.len() / 2]).unwrap();
        let target = s.library.create_folder("收集", None).unwrap();
        let report = s.import(&["参考"], Some(&target));
        assert_eq!(s.tree(), "收集(0)");
        let failed = report.retry_source().expect("读取失败的项").paths;

        std::fs::write(&broken, &bytes).unwrap();
        let retried = s.run(failed, Some(&target), report.folders.clone());
        assert_eq!(s.tree(), "收集(0)[人物(1)]");
        assert_eq!(retried.folders, report.folders);
    }

    #[test]
    fn a_subfolder_in_use_cannot_be_deleted_until_the_import_ends() {
        let s = Setup::new();
        let inner = s.library.inner.clone();
        let source = s.dir.path().join("参考");
        let file = s.png("参考/人物/正面/a.png", 1);
        let subfolders = Arc::new(Subfolders::new(&inner, Vec::new(), &[source]));
        let names = subfolders.of(&file);
        let destination = SaveDestination {
            library_id: inner.info.id.clone(),
            folder_id: None,
        };
        let held = subfolders.clone();
        let resolve = move |tx: &rusqlite::Transaction| held.resolve(tx, &destination, &names);
        let placed = inner.write(resolve.clone()).unwrap();
        let parent = s.library.sidebar().unwrap().folders[0].id.clone();
        assert!(matches!(
            s.library.delete_folder(&parent),
            Err(Error::FolderReceivingImport)
        ));
        // 中途改名，后面的图仍进同一个文件夹。
        s.library.rename_folder(&parent, "角色").unwrap();
        assert_eq!(inner.write(resolve).unwrap(), placed);
        drop(subfolders);
        s.library.delete_folder(&parent).unwrap();
        assert!(inner.receiving_folders().is_empty());
    }
}
