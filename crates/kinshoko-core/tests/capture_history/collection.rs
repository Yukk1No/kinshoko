//! 读时对账：列表的收藏状态按资料库此刻的事实投影（登记、离线、回收、还原、安全模式），
//! 一次读只批量核对一次；清理未收藏跳过核对不了的条目。用真的会话、资料库与文件。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::desktop::{CaptureHistory, CollectionState, reconcile};
use kinshoko_core::library::{ContentRating, ImageEdit, SafeMode, SafeModeScope, TagTranslations};
use kinshoko_core::search::CatalogSearch;
use kinshoko_core::{Library, WorkspaceSession};

use super::shot;

fn session(app: &Path, safe: bool) -> WorkspaceSession {
    let search = CatalogSearch::new(
        app.to_path_buf(),
        TagTranslations::default(),
        BuiltinApproxTable::bundled(),
    );
    WorkspaceSession::new(
        app.to_path_buf(),
        SafeMode::new(safe, SafeModeScope::Explicit),
        search,
    )
}

struct Fixture {
    dir: tempfile::TempDir,
    session: WorkspaceSession,
    history: Mutex<CaptureHistory>,
}

impl Fixture {
    fn new(safe: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let session = session(&dir.path().join("app"), safe);
        let history = Mutex::new(CaptureHistory::open(&dir.path().join("captures")).unwrap());
        Self {
            dir,
            session,
            history,
        }
    }

    fn root(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    fn library(&self, name: &str) -> Arc<Library> {
        let root = self.root(name);
        let library = self
            .session
            .with_libraries(|device| device.create(&root, name))
            .unwrap();
        self.session.configure_library(&library);
        library
    }

    /// 新截一张图；`into` 不为空时收藏进去。返回截图 id 与参考图 id。
    fn capture(&self, seed: u8, into: Option<&Library>) -> (String, Option<String>) {
        let mut history = self.history.lock().unwrap();
        let entry = history.add(&shot(5, 4, seed, None)).unwrap();
        let image = into.map(|library| history.collect(&entry.id, library).unwrap().image_id);
        (entry.id, image)
    }

    fn states(&self) -> Vec<(String, CollectionState, usize)> {
        reconcile(&self.session, &self.history)
            .entries
            .into_iter()
            .map(|e| (e.id, e.collection_state, e.collected.len()))
            .collect()
    }

    fn state_of(&self, id: &str) -> (CollectionState, usize) {
        let (_, state, live) = self
            .states()
            .into_iter()
            .find(|(entry, ..)| entry == id)
            .unwrap();
        (state, live)
    }

    fn batches(&self) -> usize {
        self.session
            .with_workspace_resources(|workspace, _, _| Ok(workspace.collection_fact_batches()))
            .unwrap()
    }
}

fn trash(library: &Library, image: &str, edit: ImageEdit) {
    library.edit(&[image.to_owned()], &[edit]).unwrap();
}

#[test]
fn a_collected_capture_follows_the_trash_and_comes_back_when_restored() {
    let f = Fixture::new(false);
    let library = f.library("a");
    let (capture, image) = f.capture(1, Some(&library));
    let image = image.unwrap();
    let (never, _) = f.capture(2, None);

    let listed = reconcile(&f.session, &f.history);
    let entry = listed.entries.iter().find(|e| e.id == capture).unwrap();
    assert_eq!(entry.collection_state, CollectionState::Collected);
    assert_eq!(entry.collected[0].library_id, library.info().id);
    assert_eq!(entry.collected[0].image_id, image);
    assert_eq!(f.state_of(&never), (CollectionState::Uncollected, 0));

    trash(&library, &image, ImageEdit::Delete);
    assert_eq!(f.state_of(&capture), (CollectionState::Uncollected, 0));

    trash(&library, &image, ImageEdit::Restore);
    assert_eq!(
        f.state_of(&capture),
        (CollectionState::Collected, 1),
        "候选没被删"
    );
}

#[test]
fn unregistering_the_library_leaves_the_capture_uncollected() {
    let f = Fixture::new(false);
    let library = f.library("a");
    let (capture, _) = f.capture(1, Some(&library));
    let id = library.info().id.clone();
    drop(library);

    f.session
        .with_libraries(|device| device.unregister(&id))
        .unwrap();

    assert_eq!(f.state_of(&capture), (CollectionState::Uncollected, 0));
}

#[test]
fn an_offline_library_makes_the_capture_unavailable_and_cleanup_skips_it() {
    let dir;
    let (offline, uncollected);
    {
        let f = Fixture::new(false);
        let library = f.library("a");
        offline = f.capture(1, Some(&library)).0;
        uncollected = f.capture(2, None).0;
        assert_eq!(f.state_of(&offline).0, CollectionState::Collected);
        dir = f.dir;
    }
    std::fs::rename(dir.path().join("a"), dir.path().join("unplugged-a")).unwrap();
    let session = session(&dir.path().join("app"), false);
    let history = Mutex::new(CaptureHistory::open(&dir.path().join("captures")).unwrap());

    let listed = reconcile(&session, &history);
    let state = |id: &str| {
        let entry = listed.entries.iter().find(|e| &e.id == id).unwrap();
        (entry.collection_state, entry.collected.len())
    };
    assert_eq!(state(&offline), (CollectionState::Unavailable, 0));
    assert_eq!(state(&uncollected), (CollectionState::Uncollected, 0));

    let receipt = history
        .lock()
        .unwrap()
        .delete_checked(&listed.uncollected())
        .unwrap();
    assert_eq!(receipt.removed_ids, vec![uncollected]);
    let left: Vec<_> = history
        .lock()
        .unwrap()
        .entries()
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(left, vec![offline], "不能查不等于没有");
}

#[test]
fn a_sealed_reference_does_not_count_as_collected_or_leak_in_safe_mode() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let (capture, image) = f.capture(1, Some(&library));
    library.set_safe_mode(false);
    trash(
        &library,
        &image.unwrap(),
        ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        },
    );

    assert_eq!(f.state_of(&capture), (CollectionState::Unavailable, 0));
}

#[test]
fn one_read_checks_every_reference_in_one_batch() {
    let f = Fixture::new(false);
    let a = f.library("a");
    let b = f.library("b");
    for seed in 0..10 {
        f.capture(seed, Some(if seed % 2 == 0 { &a } else { &b }));
    }
    let before = f.batches();

    let states = f.states();

    assert_eq!(states.len(), 10);
    assert!(
        states
            .iter()
            .all(|(_, state, live)| *state == CollectionState::Collected && *live == 1)
    );
    assert_eq!(f.batches() - before, 1, "一次读只核对一批，不逐图开库");
}

#[test]
fn a_history_without_collections_does_not_touch_the_libraries() {
    let f = Fixture::new(false);
    f.library("a");
    f.capture(1, None);
    let before = f.batches();

    assert_eq!(f.states().len(), 1);

    assert_eq!(f.batches(), before);
}

#[test]
fn cleanup_removes_only_uncollected_captures_seen_by_the_check() {
    let f = Fixture::new(false);
    let library = f.library("a");
    let (kept, _) = f.capture(1, Some(&library));
    let (plain, _) = f.capture(2, None);
    let listed = reconcile(&f.session, &f.history);
    let (later, _) = f.capture(3, None);

    let receipt = f
        .history
        .lock()
        .unwrap()
        .delete_checked(&listed.uncollected())
        .unwrap();

    assert_eq!(receipt.removed_ids, vec![plain]);
    let left: Vec<_> = f
        .history
        .lock()
        .unwrap()
        .entries()
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(left, vec![later, kept], "核对之后新截的图不顺带删除");
}
