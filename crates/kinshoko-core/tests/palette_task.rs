//! 后台补色的启动、取消与进度（v1.3.1）：只经 `WorkspaceSession` 的对外接口。

use std::cell::RefCell;
use std::sync::Arc;

use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    BrowseScope, ContentRating, SafeMode, SafeModeScope, TagTranslations,
};
use kinshoko_core::search::CatalogSearch;
use kinshoko_core::session::{PaletteFillState, PaletteFillStatus};
use kinshoko_core::workspace::{WorkspaceQuery, WorkspaceScope};
use kinshoko_core::{Library, WorkspaceSession};

#[path = "support/library.rs"]
mod support_library;
use support_library::{import_seeded, set_rating};

struct Fixture {
    dir: tempfile::TempDir,
    session: Arc<WorkspaceSession>,
}

impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let mode = SafeMode::new(true, SafeModeScope::Explicit);
        Self {
            dir,
            session: Arc::new(WorkspaceSession::new(app, mode, search)),
        }
    }

    fn library(&self, name: &str, images: std::ops::Range<u8>) -> (Arc<Library>, Vec<String>) {
        let root = self.dir.path().join(name);
        let library = self
            .session
            .with_libraries(|device| device.create(&root, name))
            .unwrap();
        self.session.configure_library(&library);
        let ids = import_seeded(&library, self.dir.path(), images);
        (library, ids)
    }

    fn commit(&self, on: bool) {
        self.session
            .visibility()
            .try_commit_safe_mode(|mode| mode.on = on, |_| Ok::<_, ()>(()))
            .unwrap();
    }

    fn status(&self) -> PaletteFillStatus {
        let safe = self.session.safe_mode().current().on;
        self.session.palette_fill_status(safe).unwrap()
    }

    /// 状态、已补、失败、还剩。
    fn step(&self) -> (PaletteFillState, u32, u32, u32) {
        let s = self.status();
        (s.state, s.filled, s.failed, s.remaining)
    }

    fn pending(&self) -> u32 {
        let safe = self.session.safe_mode().current().on;
        let counts = self.session.count_colors(safe, &everywhere(), &[]).unwrap();
        counts.palettes.pending
    }
}

fn everywhere() -> WorkspaceQuery {
    WorkspaceQuery::default()
}

fn only(library: &Library) -> WorkspaceQuery {
    WorkspaceQuery {
        scope: WorkspaceScope::Library {
            library_id: library.info().id,
            scope: BrowseScope::All,
        },
        ..Default::default()
    }
}

#[test]
fn a_fill_reports_each_batch_and_leaves_nothing_pending() {
    let f = Fixture::new();
    f.library("a", 0..20);
    assert_eq!(f.status(), PaletteFillStatus::default());
    let job = f.session.start_palette_fill(true, &everywhere()).unwrap();
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 20));
    let steps = RefCell::new(Vec::new());
    f.session
        .run_palette_fill(job.unwrap(), || steps.borrow_mut().push(f.step()));
    assert_eq!(
        steps.into_inner(),
        [
            (PaletteFillState::Running, 0, 0, 20),
            (PaletteFillState::Running, 16, 0, 4),
            (PaletteFillState::Running, 20, 0, 0),
            (PaletteFillState::Completed, 20, 0, 0),
        ]
    );
    assert_eq!(f.pending(), 0);
    assert!(f.status().version > 0);
    // 没有要补的，就不用另起一条线程。
    assert!(
        f.session
            .start_palette_fill(true, &everywhere())
            .unwrap()
            .is_none()
    );
    assert_eq!(f.step(), (PaletteFillState::Completed, 0, 0, 0));
}

#[test]
fn the_same_place_runs_once_and_another_place_replaces_it() {
    let f = Fixture::new();
    let (a, _) = f.library("a", 0..20);
    f.library("b", 20..25);
    let first = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    let mut colored = everywhere();
    colored.colors = Some(Default::default());
    colored.limit = 9;
    assert!(
        f.session
            .start_palette_fill(true, &colored)
            .unwrap()
            .is_none()
    );
    let second = f
        .session
        .start_palette_fill(true, &only(&a))
        .unwrap()
        .unwrap();
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 20));
    // 被取代的一批晚到，既不补也不改新一批的进度。
    f.session.run_palette_fill(first, || {});
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 20));
    assert_eq!(f.pending(), 25);
    f.session.run_palette_fill(second, || {});
    assert_eq!(f.step(), (PaletteFillState::Completed, 20, 0, 0));
    assert_eq!(f.pending(), 5);
}

#[test]
fn cancelling_stops_between_images_and_can_be_started_again() {
    let f = Fixture::new();
    f.library("a", 0..40);
    f.session.cancel_palette_fill();
    assert_eq!(f.step().0, PaletteFillState::Idle);
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.session.run_palette_fill(job, || {
        if f.status().filled == 16 {
            f.session.cancel_palette_fill();
        }
    });
    assert_eq!(f.step(), (PaletteFillState::Cancelled, 16, 0, 24));
    assert_eq!(f.pending(), 24);
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 24));
    f.session.run_palette_fill(job, || {});
    assert_eq!(f.pending(), 0);
}

#[test]
fn a_safe_mode_commit_stops_the_fill_and_hides_its_numbers() {
    let f = Fixture::new();
    let (library, ids) = f.library("a", 0..40);
    for id in &ids[..30] {
        set_rating(&library, id, ContentRating::Explicit);
    }
    f.commit(false);
    let job = f
        .session
        .start_palette_fill(false, &everywhere())
        .unwrap()
        .unwrap();
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 40));
    let stale = f.session.palette_fill_status(true).unwrap_err();
    assert_eq!(ErrorKind::from(stale), ErrorKind::LensChanged);
    f.session.run_palette_fill(job, || {
        if f.session.safe_mode().current().on {
            return;
        }
        if f.status().filled == 16 {
            f.commit(true);
            assert_eq!(f.step(), (PaletteFillState::Idle, 0, 0, 0));
        }
    });
    assert_eq!(f.step(), (PaletteFillState::Idle, 0, 0, 0));
    // 改回去也不再露出那时的张数。
    f.commit(false);
    assert_eq!(f.step(), (PaletteFillState::Idle, 0, 0, 0));
    assert_eq!(f.pending(), 24);
}

#[test]
fn switching_or_unregistering_a_library_stops_the_fill() {
    let f = Fixture::new();
    let (a, _) = f.library("a", 0..40);
    let id = a.info().id;
    drop(a);
    f.library("b", 40..41);
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.session.run_palette_fill(job, || {
        if f.status().filled == 16 {
            let switched = f.session.with_libraries(|device| device.switch(&id));
            switched.unwrap();
        }
    });
    assert_eq!(f.step(), (PaletteFillState::Cancelled, 16, 0, 25));

    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.session.run_palette_fill(job, || {
        // 移除过了，再移除一次会失败。
        let _ = f.session.with_libraries(|device| device.unregister(&id));
    });
    assert_eq!(f.step().0, PaletteFillState::Cancelled);
    // 剩下的那个图库只有一张，前一批已经补好了。
    assert_eq!(f.pending(), 0);
}

#[test]
fn unreadable_originals_are_counted_and_an_unusable_cache_is_named() {
    let f = Fixture::new();
    let (library, ids) = f.library("a", 0..3);
    std::fs::remove_file(library.original_path(&ids[0]).unwrap()).unwrap();
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.session.run_palette_fill(job, || {});
    assert_eq!(f.step(), (PaletteFillState::Completed, 2, 1, 0));
    assert_eq!(f.pending(), 1);

    let f = Fixture::new();
    f.library("a", 0..3);
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.session.run_palette_fill(job, || {
        // 找出缺少的之后，写进去之前：两个位置都用不了。
        let dir = f.session.device_dir();
        std::fs::create_dir_all(dir.join("palettes-v2-spare.sqlite")).unwrap();
        if let Ok(db) = rusqlite::Connection::open(dir.join("palettes-v2.sqlite")) {
            let _ = db.execute_batch("DROP TABLE palette");
        }
    });
    let status = f.status();
    assert_eq!(status.state, PaletteFillState::Failed);
    let kind = status.error.unwrap().kind;
    assert!(matches!(kind, ErrorKind::PalettesUnavailable { .. }));
    assert_eq!(f.session.palette_fill_status(true).unwrap().filled, 0);
}

#[test]
fn a_job_that_never_runs_does_not_stay_running() {
    let f = Fixture::new();
    f.library("a", 0..3);
    drop(f.session.start_palette_fill(true, &everywhere()).unwrap());
    assert_eq!(f.step().0, PaletteFillState::Cancelled);
}

/// 应用里每一批各有一条线程：旧的还在解码时，新的已经起跑。
#[test]
fn a_batch_started_while_the_old_thread_still_works_runs_to_the_end() {
    for restart_same_place in [false, true] {
        let f = Fixture::new();
        // 只有一个图库：两个位置要补的图完全相同。
        let (library, _) = f.library("a", 0..40);
        let place = if restart_same_place {
            everywhere()
        } else {
            only(&library)
        };
        let old = f.session.start_palette_fill(true, &everywhere());
        let old = old.unwrap().unwrap();
        let new_thread = RefCell::new(None);
        f.session.run_palette_fill(old, || {
            if f.status().filled != 16 || new_thread.borrow().is_some() {
                return;
            }
            if restart_same_place {
                f.session.cancel_palette_fill();
            }
            let new = f.session.start_palette_fill(true, &place).unwrap().unwrap();
            let session = f.session.clone();
            let (running, started) = std::sync::mpsc::channel();
            *new_thread.borrow_mut() = Some(std::thread::spawn(move || {
                running.send(()).unwrap();
                session.run_palette_fill(new, || {});
            }));
            started.recv().unwrap();
            // 让新线程真的排到旧的一批后面。
            std::thread::sleep(std::time::Duration::from_millis(50));
        });
        new_thread.into_inner().unwrap().join().unwrap();
        assert_eq!(f.step(), (PaletteFillState::Completed, 24, 0, 0));
        assert_eq!(f.pending(), 0);
    }
}

#[test]
fn queued_fill_cannot_reacquire_a_grant_after_switching_back() {
    let f = Fixture::new();
    f.library("a", 0..3);
    let job = f
        .session
        .start_palette_fill(true, &everywhere())
        .unwrap()
        .unwrap();
    f.commit(false);
    f.commit(true);
    f.session.run_palette_fill(job, || {});
    assert_eq!(f.pending(), 3);
}

#[test]
fn dropped_and_late_jobs_cannot_cancel_or_notify_for_their_replacement() {
    let f = Fixture::new();
    f.library("a", 0..3);
    let queue = || {
        f.session
            .start_palette_fill(true, &everywhere())
            .unwrap()
            .unwrap()
    };
    let dropped = queue();
    f.session.cancel_palette_fill();
    let late = queue();
    f.session.cancel_palette_fill();
    let current = queue();
    drop(dropped);
    f.session
        .run_palette_fill(late, || panic!("stale progress"));
    assert_eq!(f.step(), (PaletteFillState::Running, 0, 0, 3));
    f.session.run_palette_fill(current, || {});
    assert_eq!(f.step(), (PaletteFillState::Completed, 3, 0, 0));
}
