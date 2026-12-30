//! Command pipelines for organizing, reading and querying a library or workspace.

use std::future::Future;
use std::panic::Location;
use std::sync::Arc;

use kinshoko_core::safe_mode::LensStale;
use kinshoko_core::tag_catalog::{CatalogError, TagCatalog};
use kinshoko_core::workspace::Workspace;
use kinshoko_core::{DeviceLibraries, DeviceLibraryError, Library, VisibilityPermit};
use tauri::{AppHandle, Manager, Runtime};

use super::LibraryState;
use super::access::{readable, writable};
use super::lens::Hold;
use crate::app_notice::{AppNotice, publish};
use crate::blocking;
use crate::command_error::CommandError;

/// Wait for the named library's organize writer, then run a mutation on it.
pub(super) async fn organize<R: Runtime, T: Send + 'static, E: Into<CommandError>>(
    app: AppHandle<R>,
    library_id: String,
    action: impl FnOnce(&Library) -> Result<T, E> + Send + 'static,
) -> Result<T, CommandError> {
    blocking::command(move || {
        let library = writable(&app, &library_id)?;
        commit_organize(&app.state::<LibraryState>().session, &library, action)
    })
    .await
}

fn commit_organize<T, E: Into<CommandError>>(
    session: &kinshoko_core::WorkspaceSession,
    writer: &Library,
    action: impl FnOnce(&Library) -> Result<T, E>,
) -> Result<T, CommandError> {
    // Waiting for a writer must stay outside this lock. Registration changes
    // take the same transition lock, so release the registry before a smart
    // folder action takes the catalog, but exclude switches through commit.
    let _transition = session.transition();
    session.with_libraries(|device| device.require_registered_writer(writer))?;
    action(writer).map_err(Into::into)
}

/// Read from the named library using its visibility settings.
pub(super) async fn browse<R: Runtime, T: Send + 'static, E: Into<CommandError>>(
    app: AppHandle<R>,
    library_id: String,
    action: impl FnOnce(&Arc<Library>) -> Result<T, E> + Send + 'static,
) -> Result<T, CommandError> {
    blocking::command(move || {
        let library = readable(&app, &library_id)?;
        action(&library).map_err(Into::into)
    })
    .await
}

/// Resolve the fixed writable provider for a root-level library action inside the blocking task.
/// `publish_definitions` is on for content writes whose catalog definitions must be saved too.
pub(super) async fn fixed_library<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    library_id: String,
    publish_definitions: bool,
    action: impl FnOnce(&AppHandle<R>, &Library) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    blocking::command(move || {
        let destination = kinshoko_core::library::SaveDestination {
            library_id,
            folder_id: None,
        };
        let library = super::save_destination::fixed_library(&app, &destination)?;
        let value = action(&app, &library)?;
        if publish_definitions {
            super::save_destination::publish_saved(&app, &library)?;
        }
        Ok(value)
    })
    .await
}

/// Commit a catalog mutation through the confirmed lens. The notice is still published when the
/// mutation completed but the post-commit lens check rejected its result.
#[track_caller]
pub(super) fn commit_lens<R: Runtime>(
    app: AppHandle<R>,
    safe_mode: bool,
    notice: AppNotice,
    action: impl FnOnce(
        &mut Workspace,
        &mut DeviceLibraries,
        &mut TagCatalog,
    ) -> Result<(), CatalogError>
    + Send
    + 'static,
) -> impl Future<Output = Result<(), CommandError>> {
    let site = Location::caller();
    blocking::command(move || {
        let mut committed = false;
        let outcome = app.state::<LibraryState>().session.with_lens_at(
            safe_mode,
            Hold::Confirmed,
            site,
            |workspace, device, catalog| {
                action(workspace, device, catalog)?;
                committed = true;
                Ok(())
            },
        );
        if committed {
            publish(&app, notice);
        }
        outcome.map_err(CommandError::from)
    })
}

/// Query the workspace with the visibility and revision guarantees specified by `hold`.
#[track_caller]
pub(super) fn lens<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    safe_mode: bool,
    hold: Hold,
    action: impl FnOnce(
        &mut Workspace,
        &mut DeviceLibraries,
        &mut TagCatalog,
    ) -> Result<T, CatalogError>
    + Send
    + 'static,
) -> impl Future<Output = Result<T, CommandError>> {
    let site = Location::caller();
    blocking::command(move || {
        app.state::<LibraryState>()
            .session
            .with_lens_at(safe_mode, hold, site, action)
            .map_err(CommandError::from)
    })
}

/// Query using the saved safe mode and map a stale lens to the command's error.
#[track_caller]
pub(super) fn current_lens<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    stale: impl FnOnce(LensStale) -> CommandError + Send + 'static,
    action: impl FnOnce(
        &mut Workspace,
        &mut DeviceLibraries,
        &mut TagCatalog,
        bool,
    ) -> Result<T, CatalogError>
    + Send
    + 'static,
) -> impl Future<Output = Result<T, CommandError>> {
    let site = Location::caller();
    blocking::command(move || {
        app.state::<LibraryState>()
            .session
            .with_current_lens_at(site, stale, action)
    })
}

/// Read or record on the device registry. Takes only the registry lock: no transition, no permit.
#[track_caller]
pub(super) fn registry<R: Runtime, T: Send + 'static>(
    app: AppHandle<R>,
    action: impl FnOnce(&mut DeviceLibraries) -> Result<T, DeviceLibraryError> + Send + 'static,
) -> impl Future<Output = Result<T, CommandError>> {
    let site = Location::caller();
    blocking::command(move || {
        app.state::<LibraryState>()
            .session
            .with_libraries_at(site, action)
            .map_err(CommandError::from)
    })
}

/// Commit a registry change and finish forwarding or cleanup under the transition lock.
/// A failed commit and a failed callback are both projected once, at this boundary.
#[track_caller]
pub(super) fn transition_commit<R: Runtime, P, T: Send + 'static>(
    app: AppHandle<R>,
    commit: impl FnOnce(&mut DeviceLibraries) -> Result<P, DeviceLibraryError> + Send + 'static,
    after_commit: impl FnOnce(&AppHandle<R>, P) -> Result<T, CommandError> + Send + 'static,
) -> impl Future<Output = Result<T, CommandError>> {
    let site = Location::caller();
    blocking::command(move || {
        app.state::<LibraryState>()
            .session
            .with_transition_commit_at(site, commit, |committed| after_commit(&app, committed))
            .map_err(CommandError::from)
    })
}

/// Act on one visible image: `prepare` (decode, crop…) runs outside the visibility permit; `apply`
/// (the clipboard write, the send) runs inside it only after the session re-confirmed safe mode
/// and that the image is still visible ([`VisibilityPermit::commit_image`]).
pub(crate) async fn commit_image<R: Runtime, P, T: Send + 'static>(
    app: AppHandle<R>,
    library_id: String,
    image_id: String,
    prepare: impl FnOnce(&Arc<Library>, &str) -> Result<P, CommandError> + Send + 'static,
    apply: impl FnOnce(&AppHandle<R>, P) -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    blocking::command(move || {
        VisibilityPermit::commit_image(
            &app.state::<LibraryState>().session,
            &library_id,
            &image_id,
            |library| prepare(library, &image_id),
            |_, prepared| apply(&app, prepared),
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::{Path, PathBuf};

    use syn::visit::{self, Visit};

    #[test]
    fn organize_rejects_a_displaced_writer_before_deleting_a_folder() {
        use std::convert::Infallible;

        use kinshoko_core::error_projection::ErrorKind;
        use tauri::Manager;

        use crate::library::tests::{command_fixture, run};

        let fixture = command_fixture(false, &[1]);
        let app = fixture.handle();
        let state = app.state::<super::LibraryState>();
        let session = &state.session;
        let folder = fixture.writer().create_folder("keep", None).unwrap();
        let (original, plan) = session
            .with_libraries(|device| {
                let entry = device.libraries()[0].clone();
                let plan = device.plan_move(&entry, fixture._dir.path(), "moved")?;
                Ok((entry.root, plan))
            })
            .unwrap();
        let staged = plan.stage(None, |_, _| true).unwrap();
        let moved = session
            .with_transition_commit(|device| device.commit_move(staged), Ok::<_, Infallible>)
            .unwrap();
        let register = |root: &Path| {
            session
                .with_transition_commit(|device| device.register(root), Ok::<_, Infallible>)
                .unwrap()
        };
        register(&moved.root);
        let previous = super::writable(&app, &fixture.library_id).unwrap();
        let reopened = register(&original);
        assert_eq!(previous.sidebar().unwrap().folders[0].id, folder);
        assert_eq!(reopened.sidebar().unwrap().folders[0].id, folder);

        let mut called = false;
        let result = super::commit_organize(session, &previous, |library| {
            called = true;
            library.delete_folder(&folder)
        });
        assert_eq!(reopened.sidebar().unwrap().folders.len(), 1);
        assert_eq!(previous.sidebar().unwrap().folders.len(), 1);
        assert!(!called);
        assert_eq!(result.unwrap_err().kind(), &ErrorKind::StaleLibrary);

        run(crate::library::organize_commands::delete_folder(
            fixture.handle(),
            fixture.library_id.clone(),
            folder.clone(),
        ))
        .unwrap();
        assert!(reopened.sidebar().unwrap().folders.is_empty());
        assert_eq!(previous.sidebar().unwrap().folders[0].id, folder);
    }

    #[test]
    fn organize_can_take_the_catalog_after_releasing_the_registry() {
        use kinshoko_core::library::{SmartFolderEdit, SmartFolderScope};
        use tauri::Manager;

        use crate::library::tests::{command_fixture, run};

        let fixture = command_fixture(false, &[1]);
        let app = fixture.handle();
        let id = run(super::organize(
            fixture.handle(),
            fixture.library_id.clone(),
            move |library| {
                let state = app.state::<super::LibraryState>();
                let session = &state.session;
                assert!(session.try_with_libraries(|_| ()).is_some());
                session.with_catalog(|catalog| {
                    let edit = SmartFolderEdit {
                        name: "query".into(),
                        parent: None,
                        containing_folder_id: None,
                        scope: SmartFolderScope::Library,
                        query: Default::default(),
                    };
                    Ok(library.create_smart_folder(edit, catalog.synchronize(library)?)?)
                })
            },
        ))
        .unwrap();
        assert_eq!(fixture.writer().smart_folders().unwrap()[0].id, id);
    }

    fn collect_rs_files(dir: &Path, files: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).expect("read src directory") {
            let path = entry.expect("read src directory entry").path();
            if path.is_dir() {
                collect_rs_files(&path, files);
            } else if path.extension().is_some_and(|extension| extension == "rs") {
                files.push(path);
            }
        }
    }

    /// Functions that call both `.transition()` and `.with_visibility(…)`.
    #[derive(Default)]
    struct Nesting {
        transition: bool,
        visibility: bool,
        found: Vec<String>,
    }

    impl Nesting {
        fn function(&mut self, name: &syn::Ident, block: &syn::Block) {
            let outer = (self.transition, self.visibility);
            (self.transition, self.visibility) = (false, false);
            visit::visit_block(self, block);
            if self.transition && self.visibility {
                self.found.push(name.to_string());
            }
            (self.transition, self.visibility) = outer;
        }
    }

    impl<'ast> Visit<'ast> for Nesting {
        fn visit_item_fn(&mut self, item: &'ast syn::ItemFn) {
            self.function(&item.sig.ident, &item.block);
        }

        fn visit_impl_item_fn(&mut self, item: &'ast syn::ImplItemFn) {
            self.function(&item.sig.ident, &item.block);
        }

        fn visit_expr_method_call(&mut self, call: &'ast syn::ExprMethodCall) {
            self.transition |= call.method == "transition";
            self.visibility |= call.method == "with_visibility";
            visit::visit_expr_method_call(self, call);
        }
    }

    #[test]
    fn transition_visibility_nesting_stays_in_session() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut files = Vec::new();
        collect_rs_files(&src, &mut files);
        let mut found = Vec::new();
        for path in files {
            let source = fs::read_to_string(&path).expect("read Rust source");
            let mut nesting = Nesting::default();
            nesting.visit_file(&syn::parse_file(&source).expect("parse Rust source"));
            let path = path.strip_prefix(&src).expect("source under src");
            let path = path.to_string_lossy().replace('\\', "/");
            found.extend(nesting.found.iter().map(|name| format!("{path}::{name}")));
        }
        found.sort();
        assert_eq!(
            found,
            [
                "library/organize_commands.rs::with_visible_images",
                "library/settings_backup.rs::restore_application_settings",
            ],
            "take transition and visibility through a session verb"
        );
    }
}
