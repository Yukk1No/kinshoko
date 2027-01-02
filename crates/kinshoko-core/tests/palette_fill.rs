//! 色卡的读取与后台分批补齐：只经 `WorkspaceSession` 的对外接口，用临时目录里的真 SQLite 与真文件。

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::time::Duration;

use image::{Rgba, RgbaImage};
use kinshoko_core::approx::BuiltinApproxTable;
use kinshoko_core::data_dirs::DataDirs;
use kinshoko_core::error_projection::ErrorKind;
use kinshoko_core::library::{
    ContentRating, SafeMode, SafeModeScope, TagTranslations, extract_palette,
};
use kinshoko_core::palette_cache::{PaletteCache, PaletteKey, PaletteState};
use kinshoko_core::search::CatalogSearch;
use kinshoko_core::session::{
    PALETTE_FILL_BATCH, PaletteAccessError, PaletteFillEnd, PaletteFillProgress, PaletteFillReport,
    PaletteReadiness, PaletteView, VisibilityPermit, WorkspaceLensError,
};
use kinshoko_core::workspace::WorkspaceSourceTarget;
use kinshoko_core::{Library, WorkspaceSession};
use sha2::{Digest, Sha256};

#[path = "support/library.rs"]
mod support_library;
use support_library::{import_all, set_rating as rate};

fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

struct Fixture {
    dir: tempfile::TempDir,
    session: Arc<WorkspaceSession>,
}

impl Fixture {
    fn new(safe: bool) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let mode = SafeMode::new(safe, SafeModeScope::Explicit);
        Self {
            dir,
            session: Arc::new(WorkspaceSession::new(app, mode, search)),
        }
    }

    fn library(&self, name: &str) -> Arc<Library> {
        let root = self.dir.path().join(name);
        let library = self
            .session
            .with_libraries(|device| device.create(&root, name))
            .unwrap();
        self.session.configure_library(&library);
        library
    }

    /// 每个 `seed` 一张颜色不同的图，按顺序导入，返回各自的来源。
    fn import(
        &self,
        library: &Library,
        seeds: impl IntoIterator<Item = u8>,
    ) -> Vec<WorkspaceSourceTarget> {
        let paths: Vec<PathBuf> = seeds
            .into_iter()
            .map(|seed| {
                let path = self.dir.path().join(format!("{seed}.png"));
                RgbaImage::from_pixel(4, 3, Rgba([seed, 255 - seed, 90, 255]))
                    .save(&path)
                    .unwrap();
                path
            })
            .collect();
        let report = import_all(library, &paths);
        paths
            .iter()
            .zip(&report.items)
            .map(|(path, item)| WorkspaceSourceTarget {
                library_id: library.info().id,
                image_id: item.outcome.image_id().unwrap().to_owned(),
                content_id: sha(&std::fs::read(path).unwrap()),
            })
            .collect()
    }

    fn commit(&self, on: bool) {
        self.session
            .visibility()
            .try_commit_safe_mode(|mode| mode.on = on, |_| Ok::<_, ()>(()))
            .unwrap();
    }

    fn safe(&self) -> bool {
        self.session.safe_mode().current().on
    }

    fn read(&self, sources: &[WorkspaceSourceTarget]) -> PaletteView {
        self.session.read_palettes(self.safe(), sources).unwrap()
    }

    fn counts(&self, sources: &[WorkspaceSourceTarget]) -> (usize, usize) {
        let view = self.read(sources);
        (view.ready, view.pending)
    }

    fn fill(&self, sources: &[WorkspaceSourceTarget]) -> PaletteFillReport {
        self.fill_with(sources, &Arc::default(), |_| {})
    }

    fn fill_with(
        &self,
        sources: &[WorkspaceSourceTarget],
        cancel: &Arc<AtomicBool>,
        progress: impl FnMut(PaletteFillProgress),
    ) -> PaletteFillReport {
        self.session
            .fill_palettes(self.safe(), sources.to_vec(), cancel, progress)
            .unwrap()
    }

    /// 绕开会话，直接看缓存里有没有这些内容的色卡。
    fn cached(&self, sources: &[WorkspaceSourceTarget]) -> Vec<bool> {
        let keys: Vec<_> = sources
            .iter()
            .map(|source| PaletteKey::from_sha256(&source.content_id).unwrap())
            .collect();
        let device = self.session.device_dir();
        PaletteCache::open(&DataDirs::resolve(device, Some(device.to_path_buf())))
            .unwrap()
            .read(&keys, || false)
            .unwrap()
            .iter()
            .map(|state| matches!(state, PaletteState::Ready(_)))
            .collect()
    }

    fn cache_db(&self) -> rusqlite::Connection {
        rusqlite::Connection::open(self.session.device_dir().join("palettes-v2.sqlite")).unwrap()
    }
}

fn original(library: &Library, source: &WorkspaceSourceTarget) -> PathBuf {
    library.original_path(&source.image_id).unwrap()
}

/// 让资料库里登记的原图换成另一份内容，图片 id 不变；像外部恢复过的副本。
fn replace_registered(root: &Path, source: &mut WorkspaceSourceTarget, bytes: &[u8]) {
    let db = rusqlite::Connection::open(root.join("library.sqlite")).unwrap();
    let rel: String = db
        .query_row(
            "SELECT rel_path FROM image WHERE id=?1",
            [&source.image_id],
            |row| row.get(0),
        )
        .unwrap();
    std::fs::write(root.join(rel), bytes).unwrap();
    source.content_id = sha(bytes);
    let changed = db
        .execute(
            "UPDATE image SET sha256=?1 WHERE id=?2",
            (&source.content_id, &source.image_id),
        )
        .unwrap();
    assert_eq!(changed, 1);
}

fn png(rgb: [u8; 3]) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(5, 5, image::Rgb(rgb))
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}

#[test]
fn a_cold_cache_fills_in_batches_and_is_never_recomputed() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..35);
    let expected: Vec<_> = sources
        .iter()
        .map(|source| {
            let bytes = std::fs::read(original(&library, source)).unwrap();
            PaletteReadiness::Ready(extract_palette(&bytes).unwrap())
        })
        .collect();

    let cold = f.read(&sources);
    assert_eq!((cold.ready, cold.pending), (0, 35));
    assert_eq!(cold.entries.len(), 35);

    let mut steps = Vec::new();
    let report = f.fill_with(&sources, &Arc::default(), |step| {
        steps.push((step.filled, step.remaining));
        // 进度在一切锁与许可之外交出：这里能读，也看得到刚写进去的这一批。
        assert_eq!(f.counts(&sources), (step.filled, step.remaining));
    });
    assert_eq!(steps, [(0, 35), (16, 19), (32, 3), (35, 0)]);
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 35));
    assert_eq!(report.failures, []);

    // 原图都没了还能读全，再补一次也不去碰它们：没有重算。
    for source in &sources {
        std::fs::remove_file(original(&library, source)).unwrap();
    }
    let warm = f.read(&sources);
    assert_eq!((warm.ready, warm.pending), (35, 0));
    let expected: Vec<_> = expected.into_iter().enumerate().collect();
    assert_eq!(warm.entries, expected);
    let again = f.fill(&sources);
    assert_eq!((again.end, again.filled), (PaletteFillEnd::Completed, 0));
    assert_eq!(again.failures, []);
}

#[test]
fn filling_only_touches_the_device_cache() {
    /// 资料库里的每个文件与内容。锁文件只看在不在：Windows 上被占着时读不出内容。
    fn files(root: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        let mut found = Vec::new();
        for entry in std::fs::read_dir(root).unwrap() {
            let path = entry.unwrap().path();
            let name = path.to_string_lossy();
            if path.is_dir() {
                found.extend(files(&path));
            } else if name.ends_with(".lock") {
                found.push((path, Vec::new()));
            } else if !name.ends_with("-shm") {
                let digest = Sha256::digest(std::fs::read(&path).unwrap()).to_vec();
                found.push((path, digest));
            }
        }
        found.sort();
        found
    }
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..3);
    f.read(&sources);
    let root = library.info().root;
    let before = files(&root);
    assert_eq!(f.fill(&sources).filled, 3);
    assert_eq!(files(&root), before);
}

#[test]
fn every_visible_source_counts_but_the_same_content_is_filled_once() {
    let f = Fixture::new(true);
    let a = f.library("a");
    let b = f.library("b");
    let mut sources = f.import(&a, [1, 2]);
    sources.extend(f.import(&b, [2]));
    assert_eq!(f.counts(&sources), (0, 3));
    assert_eq!(f.fill(&sources).filled, 2);
    assert_eq!(f.counts(&sources), (3, 0));
}

#[test]
fn another_source_of_the_same_content_stands_in_for_a_missing_original() {
    let f = Fixture::new(true);
    let a = f.library("a");
    let b = f.library("b");
    let mut sources = f.import(&a, [1]);
    sources.extend(f.import(&b, [1]));
    std::fs::remove_file(original(&a, &sources[0])).unwrap();
    let report = f.fill(&sources);
    assert_eq!((report.filled, report.failures.len()), (1, 0));
    assert_eq!(f.counts(&sources), (2, 0));
}

#[test]
fn swapped_and_damaged_cards_are_pending_until_rebuilt() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, [10, 200, 120]);
    f.fill(&sources);
    let right = f.read(&sources);
    assert_eq!(right.ready, 3);

    let db = f.cache_db();
    let raw = |source: &WorkspaceSourceTarget| -> Vec<u8> {
        db.query_row(
            "SELECT sha FROM palette WHERE lower(hex(sha))=?1",
            [&source.content_id],
            |row| row.get(0),
        )
        .unwrap()
    };
    let (first, second, third) = (raw(&sources[0]), raw(&sources[1]), raw(&sources[2]));
    let card: Vec<u8> = db
        .query_row("SELECT card FROM palette WHERE sha=?1", [&second], |row| {
            row.get(0)
        })
        .unwrap();
    db.execute("UPDATE palette SET card=?1 WHERE sha=?2", (&card, &first))
        .unwrap();
    db.execute("UPDATE palette SET card=x'00' WHERE sha=?1", [&third])
        .unwrap();
    drop(db);

    let damaged = f.read(&sources);
    assert_eq!((damaged.ready, damaged.pending), (1, 2));
    assert_eq!(damaged.entries[0].1, PaletteReadiness::Pending);
    assert_eq!(damaged.entries[2].1, PaletteReadiness::Pending);
    assert_eq!(f.fill(&sources).filled, 2);
    assert_eq!(f.read(&sources), right);
}

#[test]
fn a_file_overwritten_outside_the_library_never_gives_its_colours_to_the_registered_image() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, [10]);
    let path = original(&library, &sources[0]);
    let registered = std::fs::read(&path).unwrap();
    std::fs::write(&path, png([0, 0, 255])).unwrap();
    let report = f.fill(&sources);
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 0));
    assert_eq!(report.failures[0].source, sources[0]);
    assert_eq!(report.failures[0].reason.kind, ErrorKind::SourceChanged);
    assert_eq!(f.counts(&sources), (0, 1));

    std::fs::write(&path, &registered).unwrap();
    assert_eq!(f.fill(&sources).filled, 1);
    assert_eq!(
        f.read(&sources).entries,
        [(
            0,
            PaletteReadiness::Ready(extract_palette(&registered).unwrap())
        )]
    );
}

#[test]
fn a_replaced_original_is_pending_and_the_old_request_never_gets_the_new_card() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, [10]);
    assert_eq!(f.fill(&sources).filled, 1);
    let old = library.info().root;

    // 搬走一份，把留在原处的那份换成另一张图，再登记回来：图片 id 相同，内容不同。
    let entry = f
        .session
        .with_libraries(|device| Ok(device.libraries()[0].clone()))
        .unwrap();
    drop(library);
    let plan = f
        .session
        .with_libraries(|device| device.plan_move(&entry, f.dir.path(), "moved"))
        .unwrap();
    let staged = plan.stage(None, |_, _| true).unwrap();
    f.session
        .with_transition_commit(
            |device| device.commit_move(staged),
            Ok::<_, std::convert::Infallible>,
        )
        .unwrap();
    let replacement = png([0, 0, 255]);
    let mut now = sources[0].clone();
    replace_registered(&old, &mut now, &replacement);
    f.session.release_readers();
    f.session
        .with_transition_commit(
            |device| device.register(&old),
            Ok::<_, std::convert::Infallible>,
        )
        .unwrap();

    assert_eq!(f.counts(&sources), (0, 1), "旧内容的色卡不能给新内容用");
    assert_eq!(f.fill(&sources).filled, 1, "按此刻登记的内容重建");
    assert_eq!(f.read(&sources).entries, [(0, PaletteReadiness::Pending)]);
    let ready = PaletteReadiness::Ready(extract_palette(&replacement).unwrap());
    assert_eq!(f.read(&[now]).entries, [(0, ready)]);
}

#[test]
fn cancelling_keeps_finished_batches_and_a_later_fill_completes_the_rest() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..40);
    let cancel = Arc::new(AtomicBool::new(false));
    let report = f.fill_with(&sources, &cancel, |step| {
        cancel.store(step.filled > 0, Ordering::SeqCst);
    });
    assert_eq!(report.end, PaletteFillEnd::Cancelled);
    assert_eq!(report.filled, PALETTE_FILL_BATCH);
    let cached = f.cached(&sources);
    assert!(cached[..PALETTE_FILL_BATCH].iter().all(|ready| *ready));
    assert!(!cached[PALETTE_FILL_BATCH..].iter().any(|ready| *ready));
    let rest = f.fill(&sources);
    assert_eq!((rest.end, rest.filled), (PaletteFillEnd::Completed, 24));
    assert_eq!(f.counts(&sources), (40, 0));
}

#[test]
fn unregistering_relocating_or_switching_stops_the_old_fill() {
    type Change = fn(&Fixture, &str);
    let changes: [(&str, Change); 3] = [
        ("unregister", |f, id| {
            f.session
                .with_transition_commit(
                    |device| device.unregister(id),
                    Ok::<_, std::convert::Infallible>,
                )
                .unwrap();
        }),
        ("relocate", |f, id| {
            let plan = f
                .session
                .with_libraries(|device| {
                    let entry = device.libraries().iter().find(|l| l.id == id).cloned();
                    device.plan_move(&entry.unwrap(), f.dir.path(), "moved")
                })
                .unwrap();
            let staged = plan.stage(None, |_, _| true).unwrap();
            f.session
                .with_transition_commit(
                    |device| device.commit_move(staged),
                    Ok::<_, std::convert::Infallible>,
                )
                .unwrap();
        }),
        ("switch", |f, id| {
            f.session
                .with_transition_commit(
                    |device| device.switch(id),
                    Ok::<_, std::convert::Infallible>,
                )
                .unwrap();
        }),
    ];
    for (name, change) in changes {
        let f = Fixture::new(true);
        let library = f.library("a");
        let sources = f.import(&library, 0..20);
        let other = f.library("b");
        let kept = f.import(&other, [200]);
        // 还有人拿着可写句柄时换不了位置。
        drop((library, other));
        let all: Vec<_> = sources.iter().chain(&kept).cloned().collect();
        let report = f.fill_with(&all, &Arc::default(), |step| {
            if step.filled == PALETTE_FILL_BATCH {
                change(&f, &sources[0].library_id);
            }
        });
        assert_eq!(report.end, PaletteFillEnd::LibrariesChanged, "{name}");
        assert_eq!(report.filled, PALETTE_FILL_BATCH, "{name}");
        let cached = f.cached(&all).iter().filter(|ready| **ready).count();
        assert_eq!(cached, PALETTE_FILL_BATCH, "{name}：停下之后又写了");
    }
}

#[test]
fn remembering_a_save_destination_does_not_stop_a_fill() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..20);
    let report = f.fill_with(&sources, &Arc::default(), |_| {
        f.session
            .with_libraries(|device| device.remember_new_library_parent(f.dir.path()))
            .unwrap();
    });
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 20));
}

#[test]
fn a_relocated_library_is_read_from_its_registered_location() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..3);
    let old: Vec<_> = sources.iter().map(|s| original(&library, s)).collect();
    drop(library);
    let entry = f
        .session
        .with_libraries(|device| Ok(device.libraries()[0].clone()))
        .unwrap();
    f.read(&sources);
    let plan = f
        .session
        .with_libraries(|device| device.plan_move(&entry, f.dir.path(), "moved"))
        .unwrap();
    let staged = plan.stage(None, |_, _| true).unwrap();
    f.session
        .with_transition_commit(
            |device| device.commit_move(staged),
            Ok::<_, std::convert::Infallible>,
        )
        .unwrap();
    for path in old {
        std::fs::write(path, b"stale copy").unwrap();
    }
    let report = f.fill(&sources);
    assert_eq!((report.filled, report.failures.len()), (3, 0));
}

#[test]
fn sealed_sources_are_neither_filled_nor_counted() {
    let f = Fixture::new(true);
    let a = f.library("a");
    let b = f.library("b");
    let mut sources = f.import(&a, [1, 2, 3]);
    // 同一份内容在另一个资料库里被评成成人：两处都算封印。
    let copy = f.import(&b, [2]).remove(0);
    rate(&a, &sources[0].image_id, ContentRating::Explicit);
    rate(&b, &copy.image_id, ContentRating::Explicit);
    sources.push(copy);
    let missing = WorkspaceSourceTarget {
        image_id: "no-such-image".into(),
        ..sources[2].clone()
    };
    sources.push(missing);

    let view = f.read(&sources);
    assert_eq!(view.entries, [(2, PaletteReadiness::Pending)]);
    assert_eq!((view.ready, view.pending), (0, 1));
    let mut steps = Vec::new();
    let report = f.fill_with(&sources, &Arc::default(), |step| steps.push(step));
    assert_eq!((report.filled, report.failures.len()), (1, 0));
    assert_eq!(steps[0].remaining, 1, "封印的图露进了进度");
    assert_eq!(f.cached(&sources[..4]), [false, false, true, false]);

    // 关掉安全模式时补齐，再打开：已经算好的也不给。
    f.commit(false);
    assert_eq!(f.fill(&sources).filled, 2);
    assert_eq!(f.counts(&sources), (4, 0));
    f.commit(true);
    let view = f.read(&sources);
    assert_eq!((view.ready, view.pending), (1, 0));
    assert_eq!(view.entries[0].0, 2);
}

#[test]
fn a_view_that_disagrees_with_the_setting_gets_nothing() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, [1]);
    assert!(matches!(
        f.session.read_palettes(false, &sources),
        Err(PaletteAccessError::Workspace(
            WorkspaceLensError::LensStale(_)
        ))
    ));
    assert!(matches!(
        f.session
            .fill_palettes(false, sources.clone(), &Arc::default(), |_| {}),
        Err(PaletteAccessError::Workspace(
            WorkspaceLensError::LensStale(_)
        ))
    ));
    assert_eq!(f.cached(&sources), [false]);
}

#[test]
fn a_safe_mode_commit_stops_the_fill_and_clears_its_report() {
    let f = Fixture::new(false);
    let library = f.library("a");
    let sources = f.import(&library, 0..20);
    // 第一张读不出来：打开安全模式后，连失败里也不能再提到它。
    std::fs::remove_file(original(&library, &sources[0])).unwrap();
    rate(&library, &sources[0].image_id, ContentRating::Explicit);
    rate(&library, &sources[19].image_id, ContentRating::Explicit);
    let report = f.fill_with(&sources, &Arc::default(), |step| {
        if step.filled > 0 {
            f.commit(true);
        }
    });
    assert_eq!(report.end, PaletteFillEnd::VisibilityChanged);
    assert_eq!((report.filled, report.failures.len()), (0, 0));
    assert!(!f.cached(&sources)[PALETTE_FILL_BATCH..].contains(&true));
    assert_eq!(f.counts(&sources), (PALETTE_FILL_BATCH - 1, 3));
}

/// 拿着可见性许可起一次补色，等它算完这一批、停在门外，再做 `change`，然后放它进门。
fn while_a_batch_waits(
    f: &Fixture,
    sources: &[WorkspaceSourceTarget],
    change: impl FnOnce(&VisibilityPermit<'_>),
) -> PaletteFillReport {
    let permit = f.session.visibility();
    let (started_tx, started) = mpsc::channel();
    std::thread::scope(|scope| {
        let worker = scope.spawn(move || {
            f.fill_with(sources, &Arc::default(), |_| {
                let _ = started_tx.send(());
            })
        });
        started.recv().unwrap();
        std::thread::sleep(Duration::from_millis(200));
        change(&permit);
        drop(permit);
        worker.join().unwrap()
    })
}

#[test]
fn a_waiting_batch_is_checked_again_before_it_is_written() {
    let f = Fixture::new(false);
    let library = f.library("a");
    let sources = f.import(&library, 0..3);
    rate(&library, &sources[1].image_id, ContentRating::Explicit);
    f.read(&sources);
    let report = while_a_batch_waits(&f, &sources, |permit| {
        permit
            .try_commit_safe_mode(|mode| mode.on = true, |_| Ok::<_, ()>(()))
            .unwrap();
    });
    assert_eq!(report.end, PaletteFillEnd::VisibilityChanged);
    assert_eq!(f.cached(&sources), [false; 3]);

    let report = while_a_batch_waits(&f, &sources, |_| {
        rate(&library, &sources[0].image_id, ContentRating::Explicit);
    });
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 1));
    assert_eq!(f.cached(&sources), [false, false, true]);

    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..3);
    f.read(&sources);
    // 重复提交成同一值也作废进行中的授权。
    let report = while_a_batch_waits(&f, &sources, |permit| {
        permit
            .try_commit_safe_mode(|mode| mode.on = true, |_| Ok::<_, ()>(()))
            .unwrap();
    });
    assert_eq!(report.end, PaletteFillEnd::VisibilityChanged);
    assert_eq!(f.cached(&sources), [false; 3]);

    let report = while_a_batch_waits(&f, &sources, |_| {
        f.session
            .with_libraries(|device| device.unregister(&sources[0].library_id))
            .unwrap();
    });
    assert_eq!(
        (report.end, report.filled),
        (PaletteFillEnd::LibrariesChanged, 0)
    );
    assert_eq!(f.cached(&sources), [false; 3]);
}

#[test]
fn cancelling_does_not_wait_for_the_permit() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..3);
    let cancel = Arc::new(AtomicBool::new(false));
    let permit = f.session.visibility();
    let (started_tx, started) = mpsc::channel();
    let (done_tx, done) = mpsc::channel();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            let report = f.fill_with(&sources, &cancel, |_| started_tx.send(()).unwrap());
            done_tx.send(report).unwrap();
        });
        started.recv().unwrap();
        std::thread::sleep(Duration::from_millis(100));
        cancel.store(true, Ordering::SeqCst);
        let ended = done.recv_timeout(Duration::from_secs(5));
        drop(permit);
        assert_eq!(ended.unwrap().end, PaletteFillEnd::Cancelled);
    });
    assert_eq!(f.cached(&sources), [false; 3]);
}

#[test]
fn an_image_sealed_during_the_fill_is_dropped_without_a_trace() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..20);
    let report = f.fill_with(&sources, &Arc::default(), |step| {
        if step.filled == PALETTE_FILL_BATCH {
            // 分级来自另一个句柄（例如自动打标），没有安全模式提交。
            rate(&library, &sources[17].image_id, ContentRating::Explicit);
        }
    });
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 19));
    assert_eq!(report.failures, []);
    assert!(!f.cached(&sources)[17]);
    assert_eq!(f.counts(&sources), (19, 0));

    // 前一批已经记下的失败，之后被封印也不留在报告里。
    let sources = f.import(&library, 100..120);
    std::fs::remove_file(original(&library, &sources[0])).unwrap();
    let report = f.fill_with(&sources, &Arc::default(), |step| {
        if step.failed == 1 && step.remaining > 0 {
            rate(&library, &sources[0].image_id, ContentRating::Explicit);
        }
    });
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 19));
    assert_eq!(report.failures, []);
}

#[test]
fn unreadable_originals_are_reported_one_by_one_and_the_rest_still_fills() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let mut sources = f.import(&library, 0..20);
    std::fs::remove_file(original(&library, &sources[0])).unwrap();
    // 位置上是文件夹：在各系统上都打不开或读不出，和没有权限一样是读取失败。
    let denied = original(&library, &sources[3]);
    std::fs::remove_file(&denied).unwrap();
    std::fs::create_dir(&denied).unwrap();
    // 登记的内容本身就解不出来：截断的 PNG，和不是图片的文件。
    let whole = png([9, 9, 9]);
    let root = library.info().root;
    replace_registered(&root, &mut sources[5], &whole[..whole.len() / 2]);
    replace_registered(&root, &mut sources[18], b"not a picture");

    let report = f.fill(&sources);
    assert_eq!((report.end, report.filled), (PaletteFillEnd::Completed, 16));
    let reasons: Vec<_> = report
        .failures
        .iter()
        .map(|failure| {
            let at = sources.iter().position(|s| *s == failure.source).unwrap();
            let kind = match failure.reason.kind {
                ErrorKind::OriginalMissing { .. } => "missing",
                ErrorKind::Io { .. } => "io",
                ErrorKind::Undecodable { .. } => "undecodable",
                _ => "other",
            };
            (at, kind)
        })
        .collect();
    assert_eq!(
        reasons,
        [
            (0, "missing"),
            (3, "io"),
            (5, "undecodable"),
            (18, "undecodable")
        ]
    );
    assert_eq!(f.counts(&sources), (16, 4));
}

#[test]
fn the_same_batch_runs_once_and_a_new_batch_replaces_it() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, 0..40);
    let (session, latest) = (&f, &sources[30..]);
    let cancel = Arc::new(AtomicBool::new(false));
    let mut ends = Vec::new();
    std::thread::scope(|scope| {
        let mut newer = None;
        let first = f.fill_with(&sources, &cancel, |step| {
            if step.filled != PALETTE_FILL_BATCH {
                return;
            }
            ends.push(f.fill(&sources).end);
            newer = Some(scope.spawn(move || session.fill(latest)));
            while !cancel.load(Ordering::SeqCst) {
                std::thread::yield_now();
            }
        });
        ends.push(first.end);
        assert_eq!(first.filled, PALETTE_FILL_BATCH);
        let newer = newer.unwrap().join().unwrap();
        assert_eq!((newer.end, newer.filled), (PaletteFillEnd::Completed, 10));
    });
    assert_eq!(
        ends,
        [PaletteFillEnd::AlreadyRunning, PaletteFillEnd::Cancelled]
    );
    assert_eq!(f.counts(&sources), (PALETTE_FILL_BATCH + 10, 14));
    // 结束之后同样的一批可以再开始。
    assert_eq!(f.fill(&sources).end, PaletteFillEnd::Completed);
}

#[test]
fn an_unusable_cache_is_an_error_and_later_calls_recover() {
    let f = Fixture::new(true);
    let library = f.library("a");
    let sources = f.import(&library, [1]);
    let slots = ["palettes-v2.sqlite", "palettes-v2-spare.sqlite"]
        .map(|name| f.session.device_dir().join(name));
    for slot in &slots {
        std::fs::create_dir_all(slot).unwrap();
    }
    assert!(matches!(
        f.session.read_palettes(true, &sources),
        Err(PaletteAccessError::Cache(_))
    ));
    assert!(matches!(
        f.session
            .fill_palettes(true, sources.clone(), &Arc::default(), |_| {}),
        Err(PaletteAccessError::Cache(_))
    ));
    for slot in &slots {
        std::fs::remove_dir(slot).unwrap();
    }
    assert_eq!(f.fill(&sources).filled, 1);
    assert_eq!(f.counts(&sources), (1, 0));
}

#[test]
fn imported_frame_is_cached_byte_for_byte_only_under_the_original_grant() {
    use kinshoko_core::library::{ImportSource, SaveDestination};
    for stale in [false, true] {
        let f = Fixture::new(false);
        let library = f.library("frames");
        let path = f.dir.path().join("frame.jpg");
        image::RgbImage::from_fn(421, 237, |x, y| {
            image::Rgb([x as u8, y as u8, (x * y) as u8])
        })
        .save(&path)
        .unwrap();
        let bytes = std::fs::read(&path).unwrap();
        let (_, pending) = f
            .session
            .start_import_with_palettes(
                SaveDestination {
                    library_id: library.info().id,
                    folder_id: None,
                },
                ImportSource { paths: vec![path] },
                Default::default(),
                Default::default(),
            )
            .unwrap();
        if stale {
            f.commit(true);
            f.commit(false);
        }
        f.session.cache_import_palettes(pending);
        let dirs = DataDirs::resolve(
            f.session.device_dir(),
            Some(f.session.device_dir().to_owned()),
        );
        let mut cache = PaletteCache::open(&dirs).unwrap();
        let key = PaletteKey::from_sha256(&sha(&bytes)).unwrap();
        let cards = cache.read(&[key], || false).unwrap();
        if stale {
            assert!(matches!(cards[0], PaletteState::Pending));
        } else {
            let PaletteState::Ready(card) = &cards[0] else {
                panic!("missing imported palette")
            };
            assert_eq!(card.encode(), extract_palette(&bytes).unwrap().encode());
        }
    }
}
