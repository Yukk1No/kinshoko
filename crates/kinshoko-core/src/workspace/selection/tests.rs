use super::*;
use crate::library::{
    ContentRating, ImageEdit, ImportSource, SafeMode, SafeModeScope, TagTranslations,
};
use crate::search::CatalogSearch;
use image::{Rgba, RgbaImage};

fn card(id: u32, library: &str, copies: usize) -> WorkspaceCard {
    let image_id = id.to_string();
    WorkspaceCard {
        id: format!("sha-{id}"),
        width: 1,
        height: 1,
        adult: false,
        placeholder: None,
        library_id: library.into(),
        image_id: image_id.clone(),
        sources: (0..copies)
            .map(|i| WorkspaceSource {
                library_id: if i == 0 {
                    library.into()
                } else {
                    "other".into()
                },
                library_name: String::new(),
                image_id: image_id.clone(),
                deleted: false,
                unavailable: None,
                matches: i == 0,
            })
            .collect(),
        set: None,
    }
}

#[test]
fn chunks_fill_with_online_targets_after_offline_rows() {
    let mut frozen = FrozenSelection::default();
    for (id, library) in ["offline", "offline", "online", "offline", "online"]
        .into_iter()
        .enumerate()
    {
        let mut row = card(id as u32, library, 1);
        if library == "offline" {
            row.sources[0].unavailable = Some(crate::error_projection::Failure::system("offline"));
        }
        frozen.push_row(row).unwrap();
    }
    let first = frozen.view().chunk(None, 1).unwrap();
    assert_eq!(first.skipped, 2);
    assert_eq!(first.targets[0].image_id, "2");
    let second = frozen.view().chunk(Some(first.next.unwrap()), 1).unwrap();
    assert_eq!(second.skipped, 1);
    assert_eq!(second.targets[0].image_id, "4");
    assert!(second.next.is_none());
}

#[test]
fn freezing_the_same_rows_keeps_each_handles_membership_independent() {
    let mut template = FrozenSelection::default();
    template.push_row(card(7, "a", 1)).unwrap();
    let mut first = template.fresh_handle();
    let mut second = template.fresh_handle();
    assert!(Arc::ptr_eq(&first.leaves, &second.leaves));
    assert_ne!(first.revision, second.revision);
    first.view().apply_delta(&["sha-7"], &[]);
    assert_eq!(first.view().summary().count, 0);
    assert_eq!(second.view().summary().count, 1);
}

#[test]
fn reproject_excludes_images_removed_from_the_current_folder() {
    let f = Fixture::new();
    let library = f.library("a");
    let ids = [f.import(&library, 1), f.import(&library, 2)];
    let folder = library.create_folder("current", None).unwrap();
    library
        .edit(
            &ids,
            &[ImageEdit::AddToFolder {
                folder_id: folder.clone(),
            }],
        )
        .unwrap();
    let mut query = Fixture::query();
    query.scope = WorkspaceScope::Library {
        library_id: library.info().id.clone(),
        scope: crate::library::BrowseScope::Folder { id: folder.clone() },
    };
    let grant = f.session.grant();
    let handle = f.session.freeze_selection(grant, &query).unwrap();
    library
        .edit(
            &ids[..1],
            &[ImageEdit::RemoveFromFolder { folder_id: folder }],
        )
        .unwrap();
    let next = f
        .session
        .mutate_selection(grant, handle, SelectionMutation::Reproject)
        .unwrap();
    assert_eq!(next.count, 1);
    let chunk = f
        .session
        .resolve_for_action(grant, next.handle, None, 2, |c| c)
        .unwrap();
    assert_eq!(chunk.targets[0].image_id, ids[1]);
}

#[test]
fn six_figure_wall_uses_one_index_across_unloaded_pages() {
    let mut frozen = FrozenSelection::default();
    for i in 0..100_000 {
        frozen.push_row(card(i, "a", 1)).unwrap();
    }
    let mut view = frozen.view();
    assert_eq!(view.summary().count, 100_000);
    view.range(view.revision(), 91_002, 1_002, RangeEdit::Replace)
        .unwrap();
    assert_eq!(view.summary().count, 90_001);
    assert_eq!(
        view.contains_ids(&["sha-1001", "sha-1002", "sha-91002", "sha-91003"]),
        [false, true, true, false]
    );
    view.apply_delta(&["sha-1002", "sha-1002"], &["sha-0"]);
    let chunk = view.chunk(None, 2).unwrap();
    assert_eq!(chunk.targets[0].content_id, "sha-0");
    assert_eq!(chunk.targets[1].content_id, "sha-1003");
    let cursor = chunk.next.unwrap();
    view.apply_delta(&["sha-1003"], &[]);
    assert!(view.chunk(Some(cursor), 2).is_err());
    assert_eq!(view.summary().sole_library.as_deref(), Some("a"));
}

#[test]
fn stack_range_targets_all_pages_and_leaf_delta_only_the_viewed_page() {
    let mut frozen = FrozenSelection::default();
    let mut cover = card(1, "a", 1);
    cover.set = Some(WorkspaceImageSet {
        key: "set".into(),
        pages: vec![cover.clone(), card(2, "b", 2), card(3, "a", 1)],
    });
    frozen.push_row(cover).unwrap();
    frozen.push_row(card(4, "a", 1)).unwrap();
    let mut view = frozen.view();
    assert_eq!(view.summary().count, 4);
    assert_eq!(view.summary().stacked_pages, 3);
    assert_eq!(view.summary().multi_source_count, 1);
    assert_eq!(view.summary().sole_library, None);
    assert_eq!(view.summary().libraries[0].count, 3);
    view.range(view.revision(), 0, 0, RangeEdit::Exclude)
        .unwrap();
    view.apply_delta(&[], &["sha-1"]);
    assert_eq!(view.contains_rows(&[0, 1]), [false, true]);
    assert_eq!(view.summary().count, 2);
    assert_eq!(view.summary().stacked_pages, 1);
    assert_eq!(view.summary().sole_library.as_deref(), Some("a"));
}

pub(super) struct Fixture {
    dir: tempfile::TempDir,
    pub(super) session: crate::WorkspaceSession,
}

impl Fixture {
    pub(super) fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        let search = CatalogSearch::new(
            app.clone(),
            TagTranslations::default(),
            BuiltinApproxTable::bundled(),
        );
        let session = crate::WorkspaceSession::new(
            app,
            SafeMode::new(false, SafeModeScope::Explicit),
            search,
        );
        Self { dir, session }
    }

    pub(super) fn library(&self, name: &str) -> std::sync::Arc<crate::Library> {
        let root = self.dir.path().join(name);
        let library = self
            .session
            .with_libraries(|d| d.create(&root, name))
            .unwrap();
        self.session.configure_library(&library);
        library
    }

    pub(super) fn import(&self, library: &crate::Library, red: u8) -> String {
        let path = self.dir.path().join(format!("{red}.png"));
        RgbaImage::from_pixel(2, 2, Rgba([red, 3, 4, 255]))
            .save(&path)
            .unwrap();
        library
            .import(ImportSource { paths: vec![path] })
            .wait()
            .items[0]
            .outcome
            .image_id()
            .unwrap()
            .into()
    }

    pub(super) fn query() -> WorkspaceQuery {
        WorkspaceQuery {
            scope: Default::default(),
            conditions: Default::default(),
            cursor: None,
            limit: 1,
            known_placeholders: vec![],
            stack_sets: true,
            ..Default::default()
        }
    }

    fn freeze(&self) -> SelectionHandle {
        self.session
            .freeze_selection(self.session.grant(), &Self::query())
            .unwrap()
    }
}

#[test]
fn tightened_lens_prunes_targets_rows_counts_and_continuations() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    f.import(&a, 1);
    f.import(&a, 2);
    let rated = f.import(&b, 2);
    let handle = f.freeze();
    let discard = f.freeze();
    let old = f.session.grant();
    let before = f
        .session
        .with_frozen_selection(old, handle, |v| Ok(v.summary()))
        .unwrap();
    assert_eq!((before.count, before.multi_source_count), (2, 1));
    let first = f
        .session
        .resolve_for_action(old, handle, None, 1, |c| c)
        .unwrap();
    let cursor = first.next.unwrap();
    b.edit(
        &[rated],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    f.import(&a, 3);
    let after = f
        .session
        .with_frozen_selection(old, handle, |v| Ok(v.summary()))
        .unwrap();
    assert_eq!((after.count, after.hidden_by_safe_mode), (2, 1));
    f.session
        .visibility()
        .replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
    assert!(
        f.session
            .resolve_for_action(old, handle, None, 10, |_| panic!("stale apply"))
            .is_err()
    );
    let safe = f.session.grant();
    assert!(
        f.session
            .with_frozen_selection(safe, handle, |v| Ok(v.summary()))
            .is_err()
    );
    let kept = f
        .session
        .reproject_on_safe_mode(safe, handle, true)
        .unwrap()
        .unwrap();
    assert!(
        f.session
            .reproject_on_safe_mode(safe, discard, false)
            .unwrap()
            .is_none()
    );
    assert!(
        f.session
            .with_frozen_selection(safe, discard, |v| Ok(v.summary()))
            .is_err()
    );
    assert!(
        f.session
            .resolve_for_action(safe, kept, Some(cursor), 1, |_| ())
            .is_err()
    );
    f.session
        .with_frozen_selection(safe, kept, |v| {
            let summary = v.summary();
            assert_eq!(
                (
                    summary.count,
                    summary.hidden_by_safe_mode,
                    summary.multi_source_count
                ),
                (1, 0, 0)
            );
            assert_eq!(v.contains_rows(&[0, 1]), [true, false]);
            Ok(())
        })
        .unwrap();
    let chunk = f
        .session
        .resolve_for_action(safe, kept, None, 2, |c| c)
        .unwrap();
    assert_eq!(
        (chunk.targets.len(), chunk.skipped, chunk.next),
        (1, 0, None)
    );
    f.session
        .visibility()
        .replace_safe_mode(SafeMode::new(false, SafeModeScope::Explicit));
    let off = f.session.grant();
    let restored = f
        .session
        .reproject_on_safe_mode(off, kept, true)
        .unwrap()
        .unwrap();
    assert_eq!(
        f.session
            .with_frozen_selection(off, restored, |v| Ok(v.summary().count))
            .unwrap(),
        1
    );
}

#[test]
fn handles_are_session_local_and_recent_reads_survive_eviction() {
    let f = Fixture::new();
    let first = f.freeze();
    let cold = f.freeze();
    for _ in 2..SelectionStore::CAPACITY {
        f.freeze();
    }
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                f.session
                    .with_frozen_selection(f.session.grant(), first, |v| {
                        assert_eq!(v.summary().count, 0);
                        Ok(())
                    })
                    .unwrap();
            });
        }
    });
    f.freeze();
    assert!(matches!(
        f.session
            .with_frozen_selection(f.session.grant(), cold, |_| Ok(())),
        Err(WorkspaceLensError::CursorExpired)
    ));
    assert!(
        f.session
            .with_frozen_selection(f.session.grant(), first, |_| Ok(()))
            .is_ok()
    );
    let other = Fixture::new();
    other.freeze();
    assert!(
        other
            .session
            .with_frozen_selection(other.session.grant(), first, |_| Ok(()))
            .is_err()
    );
}

#[test]
fn folder_drop_skips_trashed_copies_before_and_after_materialization() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    f.import(&a, 1);
    f.import(&a, 2);
    let trashed = f.import(&b, 1);
    let live = f.import(&b, 2);
    b.edit(&[trashed], &[ImageEdit::Delete]).unwrap();

    let grant = f.session.grant();
    let handle = f.freeze();
    let check = || {
        let chunk = f
            .session
            .resolve_action_in(grant, handle, None, 10, Some(&b.info().id), |c| c)
            .unwrap();
        assert_eq!((chunk.targets.len(), chunk.skipped), (1, 1));
        assert_eq!(chunk.targets[0].image_id, live);
    };
    check();
    f.session
        .with_frozen_selection(grant, handle, |v| {
            v.apply_delta(&[], &[]);
            Ok(())
        })
        .unwrap();
    check();
}

#[test]
fn offline_display_source_counts_as_skipped_and_never_retargets_a_copy() {
    let f = Fixture::new();
    let a = f.library("a");
    let first_id = a.info().id.clone();
    let image_id = f.import(&a, 9);
    let b = f.library("b");
    f.import(&b, 8);
    let handle = f.freeze();
    f.import(&b, 9);
    drop(a);
    f.session.release_readers();
    std::fs::rename(f.dir.path().join("a"), f.dir.path().join("away")).unwrap();
    let grant = f.session.grant();
    let summary = f
        .session
        .with_frozen_selection(grant, handle, |v| Ok(v.summary()))
        .unwrap();
    assert_eq!((summary.count, summary.multi_source_count), (2, 1));
    let offline = summary
        .libraries
        .iter()
        .find(|g| g.library_id == first_id)
        .unwrap();
    assert!(offline.unavailable);
    assert_eq!(offline.count, 1);
    let chunk = f
        .session
        .resolve_for_action(grant, handle, None, 10, |c| c)
        .unwrap();
    assert_eq!((chunk.targets.len(), chunk.skipped), (1, 1));
    assert_eq!(chunk.targets[0].library_id, b.info().id);
    assert_ne!(chunk.targets[0].image_id, image_id);
    let destination = f
        .session
        .resolve_action_in(grant, handle, None, 2, Some(&b.info().id), |c| c)
        .unwrap();
    assert_eq!(destination.targets.len(), 2);
    assert!(
        destination
            .targets
            .iter()
            .all(|t| t.library_id == b.info().id)
    );
    assert_eq!(destination.skipped, 0);
    assert!(destination.next.is_none());
}

#[test]
fn later_page_inclusion_rechecks_the_shown_source_and_a_new_rating_under_the_same_grant() {
    let f = Fixture::new();
    let library = f.library("a");
    f.session
        .visibility()
        .replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
    let grant = f.session.grant();
    let handle = f.freeze();
    let image_id = f.import(&library, 4);
    let content_id = format!(
        "{:x}",
        Sha256::digest(std::fs::read(f.dir.path().join("4.png")).unwrap())
    );
    let target = WorkspaceSourceTarget {
        library_id: library.info().id.clone(),
        image_id,
        content_id,
    };
    let include = || {
        f.session
            .edit_frozen_selection(grant, handle, &[], std::slice::from_ref(&target))
            .unwrap()
    };
    assert_eq!(include().count, 1);
    assert_eq!(include().count, 1);
    let chunk = f
        .session
        .resolve_for_action(grant, handle, None, 1, |chunk| chunk)
        .unwrap();
    assert_eq!(chunk.targets, std::slice::from_ref(&target));

    library
        .edit(
            std::slice::from_ref(&target.image_id),
            &[ImageEdit::SetRating {
                rating: ContentRating::Explicit,
            }],
        )
        .unwrap();
    let hidden = include();
    assert_eq!((hidden.count, hidden.hidden_by_safe_mode), (0, 0));
    assert!(hidden.libraries.is_empty());
    f.session
        .with_frozen_selection(grant, handle, |view| {
            assert_eq!(
                view.contains_ids(&[&target.content_id, "absent"]),
                [false, false]
            );
            Ok(())
        })
        .unwrap();
    let chunk = f
        .session
        .resolve_for_action(grant, handle, None, 1, |chunk| chunk)
        .unwrap();
    assert_eq!(
        (chunk.targets.len(), chunk.skipped, chunk.next),
        (0, 0, None)
    );
}

#[test]
fn missing_selected_source_is_counted_without_replacing_its_handle() {
    let f = Fixture::new();
    let a = f.library("a");
    f.import(&a, 7);
    let b = f.library("b");
    f.import(&b, 8);
    let handle = f.freeze();
    f.session
        .with_libraries(|d| d.unregister(&a.info().id))
        .unwrap();
    let chunk = f
        .session
        .resolve_for_action(f.session.grant(), handle, None, 10, |chunk| chunk)
        .unwrap();
    assert_eq!((chunk.targets.len(), chunk.skipped), (1, 1));
    assert_eq!(chunk.targets[0].library_id, b.info().id);
}

#[test]
fn safe_mode_commit_waits_for_action_delivery_after_resources_are_released() {
    use std::sync::mpsc;
    use std::time::Duration;
    let f = Fixture::new();
    let grant = f.session.grant();
    let handle = f.freeze();
    std::thread::scope(|threads| {
        let (start, wait) = mpsc::channel();
        let (enter, entering) = mpsc::channel();
        let (finish, finished) = mpsc::channel();
        let session = &f.session;
        threads.spawn(move || {
            wait.recv().unwrap();
            enter.send(()).unwrap();
            session
                .visibility()
                .replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
            finish.send(()).unwrap();
        });
        session
            .resolve_for_action(grant, handle, None, 1, |_| {
                session.with_workspace_resources(|_, _, _| Ok(())).unwrap();
                start.send(()).unwrap();
                entering.recv().unwrap();
                assert_eq!(
                    finished.recv_timeout(Duration::from_millis(100)),
                    Err(mpsc::RecvTimeoutError::Timeout)
                );
            })
            .unwrap();
        finished.recv_timeout(Duration::from_secs(5)).unwrap();
    });
}

#[test]
fn delete_chunks_resume_after_removed_prefix_and_count_only_unread_losses() {
    let f = Fixture::new();
    let library = f.library("a");
    for red in 1..=5 {
        f.import(&library, red);
    }
    let handle = f.freeze();
    let grant = f.session.grant();
    let original = f
        .session
        .resolve_for_action(grant, handle, None, 10, |c| c.targets)
        .unwrap();
    let first = f
        .session
        .resolve_for_action(grant, handle, None, 1, |c| {
            assert_eq!(c.targets, original[..1]);
            library
                .edit(
                    std::slice::from_ref(&c.targets[0].image_id),
                    &[ImageEdit::Delete],
                )
                .unwrap();
            c.next.unwrap()
        })
        .unwrap();
    // A separate write also removes the next unread image.
    library
        .edit(
            std::slice::from_ref(&original[1].image_id),
            &[ImageEdit::Delete],
        )
        .unwrap();
    let second = f
        .session
        .resolve_for_action(grant, handle, Some(first), 2, |c| {
            assert_eq!(c.targets, original[2..4]);
            assert_eq!(c.skipped, 1);
            let ids = c
                .targets
                .into_iter()
                .map(|target| target.image_id)
                .collect::<Vec<_>>();
            library.edit(&ids, &[ImageEdit::Delete]).unwrap();
            c.next.unwrap()
        })
        .unwrap();
    let last = f
        .session
        .resolve_for_action(grant, handle, Some(second), 2, |c| c)
        .unwrap();
    assert_eq!(last.targets, original[4..]);
    assert_eq!((last.skipped, last.next), (0, None));
}

#[test]
fn global_trash_excludes_one_copy_without_retargeting_the_other() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    for lib in [&a, &b] {
        let image = f.import(lib, 42);
        lib.edit(&[image], &[ImageEdit::Delete]).unwrap();
    }
    let grant = f.session.grant();
    let query = WorkspaceQuery {
        scope: WorkspaceScope::Trash,
        ..Fixture::query()
    };
    let handle = f.session.freeze_selection(grant, &query).unwrap();
    let chunk = f
        .session
        .resolve_for_action(grant, handle, None, 10, |c| c)
        .unwrap();
    assert_eq!(chunk.targets.len(), 2);
    let first = &chunk.targets[0];
    let second = &chunk.targets[1];
    assert_ne!(first.content_id, second.content_id);
    f.session
        .with_frozen_selection(grant, handle, |v| {
            let ids = [first.content_id.as_str(), second.content_id.as_str()];
            assert_eq!(v.contains_ids(&ids), [true, true]);
            v.apply_delta(&ids[..1], &[]);
            assert_eq!(v.contains_ids(&ids), [false, true]);
            let batches = v.delete_batches();
            assert_eq!(batches.len(), 1);
            assert_eq!(batches[0].library_id, second.library_id);
            Ok(())
        })
        .unwrap();
    let chunk = f
        .session
        .resolve_action_in(grant, handle, None, 10, Some(&first.library_id), |c| c)
        .unwrap();
    assert!(chunk.targets.is_empty());
    assert_eq!(chunk.skipped, 1);
}

#[test]
fn batches_keep_library_ids_and_drop_only_sealed_sources() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    let left = f.import(&a, 1);
    let right = f.import(&b, 2);
    f.import(&a, 3);
    let rated = f.import(&b, 3);
    b.edit(
        &[rated],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    f.session
        .visibility()
        .replace_safe_mode(SafeMode::new(true, SafeModeScope::Explicit));
    let handle = f.freeze();
    let batches = f
        .session
        .with_frozen_selection(f.session.grant(), handle, |v| Ok(v.delete_batches()))
        .unwrap();
    assert_eq!(batches.len(), 2);
    for (library, id) in [(a, left), (b, right)] {
        let batch = batches
            .iter()
            .find(|x| x.library_id == library.info().id)
            .unwrap();
        assert_eq!(batch.image_ids, [id]);
    }
}

#[test]
fn freeze_rejects_a_snapshot_predating_another_library_rating_change() {
    let f = Fixture::new();
    let a = f.library("a");
    let b = f.library("b");
    f.import(&a, 1);
    let copy = f.import(&b, 1);
    let snapshot = f
        .session
        .with_workspace_resources(|ws, d, c| ws.snapshot(d, c))
        .unwrap();
    b.edit(
        &[copy],
        &[ImageEdit::SetRating {
            rating: ContentRating::Explicit,
        }],
    )
    .unwrap();
    let result = f.session.with_workspace_resources(|ws, d, c| {
        ws.freeze_rows(d, c, &Fixture::query(), true, &snapshot)
    });
    assert!(matches!(result, Err(WorkspaceLensError::CursorExpired)));
}
