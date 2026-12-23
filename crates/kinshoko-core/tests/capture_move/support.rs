//! 换位置测试的夹具：设备数据根（截图历史、参考组、桌面、移动日志）与两个真资料库 A、B。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use image::RgbaImage;
use kinshoko_core::Library;
use kinshoko_core::capture_move::{CaptureMoveRequest, CaptureMoves, MoveHost, MoveOutcome};
use kinshoko_core::desktop::{
    CaptureHistory, CollectedCapture, CollectedItem, GroupMemberRef, PinContent, Placement,
    SavedPin, Screenshot,
};
use kinshoko_core::error_projection::{ErrorKind, Failure};
use kinshoko_core::library::{ImageEdit, SaveDestination};
use kinshoko_core::reference_groups::{Desk, MemberSource, ReferenceGroups};

#[path = "../support/group_fixture.rs"]
mod group_fixture;
pub use group_fixture::save_group_with_history;

pub fn shot(seed: u8) -> Screenshot {
    Screenshot {
        image: RgbaImage::from_fn(30, 20, |x, y| image::Rgba([seed, x as u8, y as u8, 255])),
        icc: None,
    }
}

pub fn capture_pin(id: &str, capture_id: &str) -> SavedPin {
    SavedPin {
        id: id.into(),
        content: PinContent::Capture {
            capture_id: capture_id.into(),
        },
        crop: None,
        width: 30,
        height: 20,
        placement: Placement {
            x: 40,
            ..Default::default()
        },
        opacity: 0.7,
        locked: true,
        grayscale: false,
        member: None,
    }
}

pub fn reference_pin(id: &str, reference: &CollectedCapture) -> SavedPin {
    SavedPin {
        content: PinContent::Reference {
            library_id: reference.library_id.clone(),
            image_id: reference.image_id.clone(),
            source_width: 30,
            source_height: 20,
        },
        ..capture_pin(id, "")
    }
}

/// 应用壳的替身：每段只在调用期间持自己的锁；`offline` 里的资料库取不到。
pub struct Host {
    pub roots: HashMap<String, PathBuf>,
    pub libraries: Mutex<HashMap<String, Arc<Library>>>,
    pub desk: Mutex<Desk>,
    pub history: Mutex<CaptureHistory>,
    pub groups: ReferenceGroups,
    pub offline: Mutex<HashSet<String>>,
    pub undo_holds: Mutex<Vec<CollectedCapture>>,
    /// 第 n 次进桌面 / 截图历史之前要做的事（模拟别处在这一刻改了东西）。不持任何锁时运行。
    pub hooks: Mutex<Vec<(&'static str, usize, Hook)>>,
    calls: Mutex<HashMap<&'static str, usize>>,
}

pub type Hook = Box<dyn FnOnce(&Host) + Send>;

impl Host {
    /// 第 `n` 次进 `participant`（"desk" 或 "history"）之前运行 `hook`。
    pub fn before(
        &self,
        participant: &'static str,
        n: usize,
        hook: impl FnOnce(&Host) + Send + 'static,
    ) {
        self.hooks
            .lock()
            .unwrap()
            .push((participant, n, Box::new(hook)));
    }

    fn enter(&self, participant: &'static str) {
        let n = {
            let mut calls = self.calls.lock().unwrap();
            let n = calls.entry(participant).or_default();
            *n += 1;
            *n
        };
        let hook = {
            let mut hooks = self.hooks.lock().unwrap();
            hooks
                .iter()
                .position(|(p, at, _)| *p == participant && *at == n)
                .map(|i| hooks.remove(i).2)
        };
        if let Some(hook) = hook {
            hook(self);
        }
    }
}

impl MoveHost for Host {
    fn library(&self, library_id: &str) -> Result<Arc<Library>, Failure> {
        if self.offline.lock().unwrap().contains(library_id) {
            return Err(Failure::new(ErrorKind::UnknownLibrary, "图库不在"));
        }
        self.libraries
            .lock()
            .unwrap()
            .get(library_id)
            .cloned()
            .ok_or_else(|| Failure::new(ErrorKind::UnknownLibrary, "没登记"))
    }

    fn with_desk<T>(&self, f: impl FnOnce(&mut Desk) -> T) -> T {
        self.enter("desk");
        f(&mut self.desk.lock().unwrap())
    }

    fn with_history<T>(&self, f: impl FnOnce(&mut CaptureHistory) -> T) -> T {
        self.enter("history");
        f(&mut self.history.lock().unwrap())
    }

    fn undo_references(&self, reference: &CollectedCapture) -> bool {
        // 应用壳在桌面锁里登记与取出撤销记录：核对它们也得在桌面锁里，否则撤销进行到一半时
        // 两头（组里的成员、撤销记录）都看不到。
        assert!(
            self.desk.try_lock().is_err(),
            "等撤销的记录要在桌面锁里核对"
        );
        self.undo_holds.lock().unwrap().contains(reference)
    }
}

pub struct World {
    pub root: PathBuf,
    pub a: String,
    pub b: String,
    pub host: Host,
    pub moves: CaptureMoves,
    /// 最后放下：资料库句柄先关，临时目录才删得掉。
    _dir: Option<tempfile::TempDir>,
}

impl World {
    pub fn new() -> World {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        drop(Library::create(&root.join("a"), "A").unwrap());
        drop(Library::create(&root.join("b"), "B").unwrap());
        let mut world = World::open(&root);
        world._dir = Some(dir);
        world
    }

    /// 重开同一个数据根（崩溃后、子进程里）。
    pub fn open(root: &Path) -> World {
        let mut roots = HashMap::new();
        let mut libraries = HashMap::new();
        let mut ids = Vec::new();
        for name in ["a", "b"] {
            let library = Library::open(&root.join(name)).unwrap();
            let id = library.info().id.clone();
            roots.insert(id.clone(), root.join(name));
            libraries.insert(id.clone(), Arc::new(library));
            ids.push(id);
        }
        let mut history = CaptureHistory::open(&root.join("captures")).unwrap();
        let groups = ReferenceGroups::open(&root.join("reference-groups")).unwrap();
        let desk = Desk::open(&root.join("desk"), groups.clone(), &mut history).unwrap();
        World {
            root: root.to_path_buf(),
            _dir: None,
            a: ids[0].clone(),
            b: ids[1].clone(),
            host: Host {
                roots,
                libraries: Mutex::new(libraries),
                desk: Mutex::new(desk),
                history: Mutex::new(history),
                groups,
                offline: Mutex::default(),
                undo_holds: Mutex::default(),
                hooks: Mutex::default(),
                calls: Mutex::default(),
            },
            moves: CaptureMoves::new(root),
        }
    }

    /// 关掉所有句柄（子进程要独自打开），数据根留着。
    pub fn close(mut self) -> (PathBuf, tempfile::TempDir) {
        let dir = self._dir.take().expect("World::new 建的数据根");
        (self.root.clone(), dir)
    }

    /// 重开以后由这个 World 留住数据根。
    pub fn keep(&mut self, dir: tempfile::TempDir) {
        self._dir = Some(dir);
    }

    pub fn lib(&self, id: &str) -> Arc<Library> {
        self.host.libraries.lock().unwrap()[id].clone()
    }

    pub fn db(&self, id: &str) -> rusqlite::Connection {
        rusqlite::Connection::open(self.host.roots[id].join("library.sqlite")).unwrap()
    }

    pub fn capture(&self, seed: u8) -> String {
        self.host
            .history
            .lock()
            .unwrap()
            .add(&shot(seed))
            .unwrap()
            .id
    }

    pub fn folder(&self, library: &str, name: &str) -> String {
        self.lib(library).create_folder(name, None).unwrap()
    }

    pub fn dest(&self, library: &str, folder: Option<&str>) -> SaveDestination {
        SaveDestination {
            library_id: library.to_owned(),
            folder_id: folder.map(str::to_owned),
        }
    }

    /// 截图只存在一个新参考组里（钉图已关），返回那个成员。
    pub fn keep_in_group(&self, name: &str, capture_id: &str) -> GroupMemberRef {
        let mut pins = [capture_pin("p", capture_id)];
        let mut history = self.host.history.lock().unwrap();
        let group =
            save_group_with_history(&self.host.groups, &mut history, name, &mut pins).unwrap();
        GroupMemberRef {
            group_id: group.id.clone(),
            member_id: group.members[0].id.clone(),
        }
    }

    /// 像应用壳那样收藏一张截图：一次导入、历史提交、改连参考组、登记放置，发凭据。
    pub fn collect(&self, capture_id: &str, to: &SaveDestination) -> (String, CollectedCapture) {
        let library = self.lib(&to.library_id);
        let request = uuid::Uuid::new_v4().simple().to_string();
        let mut history = self.host.history.lock().unwrap();
        let (batch, _) = history.prepare_collect_batch(&[capture_id.to_owned()]);
        drop(history);
        let imported = batch.import(&library, to, &request).unwrap();
        let mut history = self.host.history.lock().unwrap();
        let (items, failure) = history.finish_collect_batch(imported);
        assert!(failure.is_none());
        let CollectedItem::Collected {
            placement_id,
            collected,
            ..
        } = items.into_iter().next().unwrap()
        else {
            panic!("收藏失败")
        };
        let mut desk = self.host.desk.lock().unwrap();
        let done = desk
            .collected_with_placement(
                &mut history,
                capture_id,
                &collected,
                Some(library.placement_relinks(&placement_id)),
            )
            .unwrap();
        assert!(done.report.complete());
        library
            .settle_collect_placement(
                &placement_id,
                &serde_json::to_string(&done.report.relinked).unwrap(),
            )
            .unwrap();
        self.moves.credentials.issue(&placement_id, &to.library_id);
        (placement_id, collected)
    }

    pub fn request(
        &self,
        placement: &str,
        to: &SaveDestination,
        request: &str,
    ) -> CaptureMoveRequest {
        CaptureMoveRequest {
            placement_id: placement.to_owned(),
            destination: to.clone(),
            request_id: request.to_owned(),
        }
    }

    pub fn run(
        &self,
        placement: &str,
        to: &SaveDestination,
        request: &str,
    ) -> Result<MoveOutcome, kinshoko_core::capture_move::CaptureMoveError> {
        self.moves
            .run(&self.host, &self.request(placement, to, request))
    }

    /// 资料库里所有图（含回收站）：id、sha、是否在回收站。
    pub fn images(&self, library: &str) -> Vec<(String, String, bool)> {
        let db = self.db(library);
        let mut stmt = db
            .prepare("SELECT id, sha256, deleted_at IS NOT NULL FROM image ORDER BY id")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    pub fn folders_of(&self, library: &str, image: &str) -> Vec<String> {
        let db = self.db(library);
        let mut stmt = db
            .prepare("SELECT folder_id FROM folder_member WHERE image_id = ?1 ORDER BY 1")
            .unwrap();
        stmt.query_map([image], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    }

    pub fn originals(&self, library: &str) -> Vec<PathBuf> {
        let mut out = Vec::new();
        let base = self.host.roots[library].join("originals");
        for dir in std::fs::read_dir(&base).into_iter().flatten().flatten() {
            for file in std::fs::read_dir(dir.path())
                .into_iter()
                .flatten()
                .flatten()
            {
                out.push(file.path());
            }
        }
        out.sort();
        out
    }

    pub fn source_of(&self, member: &GroupMemberRef) -> MemberSource {
        let group = self.host.groups.get(&member.group_id).unwrap();
        group
            .members
            .iter()
            .find(|m| m.id == member.member_id)
            .unwrap()
            .source
            .clone()
    }

    pub fn group_file(&self, group_id: &str) -> PathBuf {
        self.root
            .join("reference-groups")
            .join(format!("{group_id}.json"))
    }

    pub fn collected_of(&self, capture_id: &str) -> Vec<CollectedCapture> {
        self.host
            .history
            .lock()
            .unwrap()
            .entry(capture_id)
            .map(|e| e.collected)
            .unwrap_or_default()
    }

    pub fn edit(&self, library: &str, image: &str, edit: ImageEdit) {
        self.lib(library)
            .edit(&[image.to_owned()], &[edit])
            .unwrap();
    }

    /// 移动日志目录里还剩什么。
    pub fn journals(&self) -> Vec<String> {
        std::fs::read_dir(self.root.join("capture-moves"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect()
    }

    pub fn staging_left(&self, library: &str) -> bool {
        std::fs::read_dir(self.host.roots[library].join("capture-moves"))
            .into_iter()
            .flatten()
            .flatten()
            .next()
            .is_some()
    }

    pub fn prepared_rows(&self, library: &str) -> i64 {
        self.db(library)
            .query_row(
                "SELECT count(*) FROM capture_move WHERE phase <> 'applied'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    }
}

/// 把参考图 `reference` 钉进一个新参考组（钉图已关），像画师在别处用了它。
pub fn pin_into_new_group(host: &Host, name: &str, reference: &CollectedCapture) {
    let mut pins = [reference_pin("q", reference)];
    let mut history = host.history.lock().unwrap();
    save_group_with_history(&host.groups, &mut history, name, &mut pins).unwrap();
}

pub fn library_member(reference: &CollectedCapture) -> MemberSource {
    MemberSource::Library {
        library_id: reference.library_id.clone(),
        image_id: reference.image_id.clone(),
    }
}

pub fn moved_reference(outcome: &MoveOutcome) -> CollectedCapture {
    match outcome {
        MoveOutcome::Moved { reference, .. } | MoveOutcome::Unchanged { reference, .. } => {
            reference.clone()
        }
        MoveOutcome::Pending { reason } => panic!("还没做完：{reason}"),
    }
}

pub fn is_conflict(
    result: &Result<MoveOutcome, kinshoko_core::capture_move::CaptureMoveError>,
) -> bool {
    matches!(
        result,
        Err(kinshoko_core::capture_move::CaptureMoveError::Conflict)
    )
}
