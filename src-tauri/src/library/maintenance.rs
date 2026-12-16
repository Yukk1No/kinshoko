//! Explicit upgrades and verified moves. Copying is outside the workspace permit.

use super::*;
use kinshoko_core::backup::PackageProgress;
use kinshoko_core::{LibraryMoveError, RegisteredLibrary};
use std::time::{Duration, Instant};

#[tauri::command]
pub(super) async fn inspect_library(root: PathBuf) -> Result<LibraryInfo, CommandError> {
    blocking::command(move || Library::inspect(&root).map_err(CommandError::from)).await
}

#[tauri::command]
pub(super) async fn upgrade_library<R: Runtime>(
    app: AppHandle<R>,
    library: RegisteredLibrary,
    selected: bool,
) -> Result<Option<PathBuf>, CommandError> {
    verbs::transition_commit(
        app,
        move |device| {
            if selected {
                let (opened, backup) = device.upgrade_and_register(&library)?;
                Ok((Some(opened), backup))
            } else {
                Ok((None, device.upgrade_registered(&library)?))
            }
        },
        |app, (opened, backup)| {
            app.state::<LibraryState>().release_readers();
            if let Some(library) = opened {
                finish_library_switch(app, library)?;
            } else {
                publish(app, AppNotice::RegistryChanged);
            }
            Ok(backup)
        },
    )
    .await
    // 不上界面：保留升级失败的具体原因，运行日志统一隐去路径和文件名
    .inspect_err(|error| crate::run_log::warn("升级图库", error))
}

struct Running {
    id: String,
    token: String,
    cancelled: bool,
}

#[derive(Default)]
pub(super) struct LibraryMoves(Mutex<Option<Running>>);

impl LibraryMoves {
    pub(super) fn includes(&self, id: &str) -> bool {
        lock(&self.0).as_ref().is_some_and(|job| job.id == id)
    }

    fn start(&self, id: String, token: String) -> Result<Moving<'_>, DeviceLibraryError> {
        let mut active = lock(&self.0);
        if active.is_some() {
            return Err(LibraryMoveError::Busy.into());
        }
        *active = Some(Running {
            id,
            token,
            cancelled: false,
        });
        Ok(Moving(self))
    }

    fn cancel(&self, token: &str) {
        if let Some(job) = lock(&self.0).as_mut().filter(|job| job.token == token) {
            job.cancelled = true;
        }
    }

    fn cancelled(&self) -> bool {
        lock(&self.0).as_ref().is_some_and(|job| job.cancelled)
    }
}

/// Release the exclusion on success, cancellation, an early error or a panic.
struct Moving<'a>(&'a LibraryMoves);

impl Drop for Moving<'_> {
    fn drop(&mut self) {
        *lock(&self.0.0) = None;
    }
}

#[tauri::command]
pub(super) async fn cancel_library_move<R: Runtime>(
    app: AppHandle<R>,
    token: String,
) -> Result<(), CommandError> {
    app.state::<LibraryState>().moving.cancel(&token);
    Ok(())
}

#[tauri::command]
pub(super) async fn move_library<R: Runtime>(
    app: AppHandle<R>,
    library: RegisteredLibrary,
    parent: PathBuf,
    folder: String,
    token: String,
    on_progress: tauri::ipc::Channel<PackageProgress>,
) -> Result<RegisteredLibrary, CommandError> {
    blocking::command(move || {
        let state = app.state::<LibraryState>();
        let _moving = state.moving.start(library.id.clone(), token)?;
        // Acknowledge the token before inspecting the database. Cancellation is now
        // safe even during the first snapshot, before we know the total size.
        if on_progress
            .send(PackageProgress {
                done_bytes: 0,
                total_bytes: 0,
            })
            .is_err()
            || state.moving.cancelled()
        {
            return Err(DeviceLibraryError::Move(LibraryMoveError::Cancelled).into());
        }
        // First stop the current batch. New batches skip the source until the guard drops.
        crate::tagging::release(&app, &library.id);
        let plan = with_libraries(&state, |device| {
            device.plan_move(&library, &parent, &folder)
        })?;
        let limits = crate::package::volume_limits(&parent.join(&folder));
        let mut last = None::<Instant>;
        let staged = plan.stage(limits.free_bytes, |done_bytes, total_bytes| {
            if last.is_none_or(|at| at.elapsed() >= Duration::from_millis(100))
                || done_bytes == total_bytes
            {
                last = Some(Instant::now());
                if on_progress
                    .send(PackageProgress {
                        done_bytes,
                        total_bytes,
                    })
                    .is_err()
                {
                    return false;
                }
            }
            !state.moving.cancelled()
        })?;
        state
            .session
            .with_transition_commit(
                |device| {
                    if state.moving.cancelled() {
                        return Err(LibraryMoveError::Cancelled.into());
                    }
                    let closed = device.current().is_some_and(|l| l.info().id == library.id);
                    Ok((device.commit_move(staged)?, closed))
                },
                |(entry, closed)| {
                    release_library_handles(&app, closed);
                    publish(&app, AppNotice::RegistryChanged);
                    Ok::<_, CommandError>(entry)
                },
            )
            .map_err(CommandError::from)
    })
    .await
    .inspect_err(|error| {
        if matches!(
            error.kind(),
            ErrorKind::LibraryMoveNotSwitched | ErrorKind::LibraryMoveVerification
        ) {
            // 不上界面：只记录核对和切换失败，不记录取消和选址
            crate::run_log::warn("移动图库", error);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{command_fixture, run};
    use super::super::*;
    use tauri::ipc::Channel;

    #[test]
    fn moving_an_open_library_releases_its_handles_and_refreshes_the_registered_path() {
        let fixture = command_fixture(false, &[42]);
        let app = fixture.handle();
        let before = run(registered_libraries(app.clone()))
            .unwrap()
            .remove(0)
            .library;
        let target = fixture._dir.path().join("moved");
        let sent = Arc::new(Mutex::new(0));
        let progress = sent.clone();
        let handle = app.clone();
        let channel = Channel::new(move |_| {
            handle.state::<LibraryState>().moving.cancel("expired");
            *lock(&progress) += 1;
            Ok(())
        });
        let result = run(super::move_library(
            app.clone(),
            before.clone(),
            fixture._dir.path().into(),
            "moved".into(),
            "job".into(),
            channel,
        ))
        .unwrap();
        assert!(target.join("library.sqlite").exists());
        assert_eq!(result.root, target);
        assert_eq!(result.id, before.id);
        assert!(*lock(&sent) >= 2, "preparing, then verified bytes");
        assert_eq!(
            run(registered_libraries(app.clone())).unwrap()[0].library,
            result
        );
        assert!(app.state::<LibraryState>().active().is_err());
        assert_eq!(fixture.writer().info().root, target);
        assert!(before.root.join("library.sqlite").exists());
    }

    #[test]
    fn cancellation_only_affects_the_named_move_and_releases_the_tagging_exclusion() {
        let fixture = command_fixture(false, &[10, 12]);
        let app = fixture.handle();
        let library = run(registered_libraries(app.clone()))
            .unwrap()
            .remove(0)
            .library;
        let handle = app.clone();
        let channel = Channel::new(move |_| {
            assert!(registered_library_ids(&handle).unwrap().is_empty());
            handle.state::<LibraryState>().moving.cancel("current");
            Ok(())
        });
        let error = run(super::move_library(
            app.clone(),
            library.clone(),
            fixture._dir.path().into(),
            "invalid/name".into(),
            "current".into(),
            channel,
        ))
        .unwrap_err();
        assert!(matches!(error.kind(), ErrorKind::LibraryMoveCancelled));
        assert_eq!(
            registered_library_ids(&app).unwrap(),
            vec![library.id.clone()]
        );
        assert_eq!(
            run(registered_libraries(app.clone())).unwrap()[0].library,
            library
        );
        assert!(!fixture._dir.path().join("invalid").exists());
    }
}
