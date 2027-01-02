//! Compatibility adapter for the event names, targets and payloads used by WebViews.

use kinshoko_core::desktop::PinMenuOpen;
use kinshoko_core::library::LibraryEvent;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

use crate::app_notice::{AppNotice, VocabularyRevision};
#[cfg(windows)]
use crate::command_error::CommandError;

const LIBRARY_EVENT: &str = "library-event";
/// One event for every state change a window mirror re-reads on (#147 S12-b).
const STATE_CHANGED_EVENT: &str = "state-changed";
#[cfg(windows)]
pub(crate) const FILE_DROP_EVENT: &str = "kinshoko-file-drop";

pub(crate) fn on_notice<R: Runtime>(app: &AppHandle<R>, notice: &AppNotice) {
    // Sent before the per-notice event. Mirrors re-read on these topics only; the per-notice
    // event goes to the listeners that use its payload, so each change invalidates once.
    let topics = state_topics(notice);
    if !topics.is_empty() {
        let _ = app.emit(STATE_CHANGED_EVENT, StateChanged { topics });
    }
    let _ = match notice {
        AppNotice::Library(event) => app.emit(LIBRARY_EVENT, event),
        AppNotice::WritableLibraryChanged(info) => app.emit("writable-library", info),
        AppNotice::OrganizeWaiting(notice) => app.emit("organize-waiting", notice),
        // Existing label consumers refresh from this library-scoped payload.
        AppNotice::CatalogLabelsChanged(Some(VocabularyRevision {
            library_id,
            revision,
        })) => app.emit(
            LIBRARY_EVENT,
            LibraryEvent::VocabularyChanged {
                library_id: library_id.clone(),
                revision: *revision,
            },
        ),
        AppNotice::WorkspaceChanged(status) => app.emit("workspace-changed", status),
        AppNotice::SafeModeCommitted(mode) => app.emit("safe-mode-setting", mode.on),
        AppNotice::ApplicationSettingsRestored(mode) => {
            let _ = app.emit("application-settings-restored", ());
            app.emit("safe-mode-setting", mode.on)
        }
        AppNotice::ReferenceGroupsChanged => app.emit("reference-groups", ()),
        AppNotice::DeskChanged => app.emit("desktop://desk-changed", ()),
        AppNotice::DeskGroupStarted {
            group_id,
            previous_id,
        } => app.emit(
            "desk-group-started",
            DeskGroupStarted {
                group_id,
                previous_id,
            },
        ),
        // Legacy stub: no payload; windows re-read the reconciled list.
        AppNotice::CaptureHistoryChanged | AppNotice::CaptureCollectionCommitted => {
            app.emit("capture-history", ())
        }
        AppNotice::OpenInKinshokoRequested => app.emit("open-in-kinshoko", ()),
        AppNotice::OpenFilesRequested => app.emit("open-files", ()),
        AppNotice::CaptureCollectionRequested => app.emit("capture-collection-request", ()),
        AppNotice::InterfaceLanguageChanged(lang) => app.emit("interface-language", lang),
        AppNotice::BackupStatus(status) => app.emit("backup-status", status),
        AppNotice::SubscriptionStatus(status) => app.emit("subscription-status", status),
        AppNotice::ArtistDirectoryChanged(change) => app.emit("artist-directory", change),
        AppNotice::TaggingStatus(status) => app.emit("tagging-status", status),
        AppNotice::UpdateChannelChanged => app.emit("update-channel-changed", ()),
        AppNotice::UpdateProgress(progress) => app.emit("update-progress", progress),
        AppNotice::RegistryChanged
        | AppNotice::ShortcutProblemsChanged
        | AppNotice::LibraryWriteCommitted
        | AppNotice::TagGroupsChanged
        | AppNotice::PersonalApproxChanged
        | AppNotice::CatalogLabelsChanged(None)
        | AppNotice::GuideActivityChanged
        | AppNotice::GuideProgressChanged
        | AppNotice::MainWindowActivated
        | AppNotice::PaletteFillChanged => return,
    };
}

#[derive(Clone, Serialize)]
struct StateChanged {
    topics: Vec<String>,
}

/// Topics of a state change. Keep in step with `StateTopic` in `src/ipc/stateEvents.ts`.
fn state_topics(notice: &AppNotice) -> Vec<String> {
    match notice {
        AppNotice::GuideActivityChanged => fixed(&["guide-activity"]),
        AppNotice::GuideProgressChanged => fixed(&["guide"]),
        AppNotice::Library(event) => library_topics(event),
        AppNotice::CatalogLabelsChanged(Some(VocabularyRevision { library_id, .. })) => {
            scoped("vocabulary", library_id)
        }
        AppNotice::WritableLibraryChanged(_) => fixed(&["writable-library"]),
        AppNotice::OrganizeWaiting(_) => fixed(&["organize-waiting"]),
        AppNotice::WorkspaceChanged(_) => fixed(&["workspace"]),
        AppNotice::SafeModeCommitted(_) => fixed(&["safe-mode"]),
        AppNotice::ApplicationSettingsRestored(_) => fixed(&["settings-restored", "safe-mode"]),
        AppNotice::ReferenceGroupsChanged => fixed(&["reference-groups"]),
        AppNotice::DeskChanged => fixed(&["desk"]),
        AppNotice::CaptureHistoryChanged | AppNotice::CaptureCollectionCommitted => {
            fixed(&["capture-history"])
        }
        // Registry and library commits change what a capture's collection points at; the list
        // re-reads once per commit. High-frequency task progress never reaches it.
        AppNotice::RegistryChanged | AppNotice::LibraryWriteCommitted => {
            fixed(&["capture-history"])
        }
        AppNotice::InterfaceLanguageChanged(_) => fixed(&["language"]),
        AppNotice::BackupStatus(_) => fixed(&["backup"]),
        AppNotice::SubscriptionStatus(_) => fixed(&["subscription"]),
        AppNotice::ArtistDirectoryChanged(_) => fixed(&["artist-directory"]),
        AppNotice::TaggingStatus(_) => fixed(&["tagging"]),
        AppNotice::UpdateChannelChanged => fixed(&["update-channel"]),
        AppNotice::ShortcutProblemsChanged => fixed(&["shortcuts"]),
        AppNotice::UpdateProgress(_) => fixed(&["update-progress"]),
        AppNotice::PaletteFillChanged => fixed(&["palette-fill"]),
        // Requests to one window and notices no window listens to are not state changes.
        AppNotice::DeskGroupStarted { .. }
        | AppNotice::OpenInKinshokoRequested
        | AppNotice::OpenFilesRequested
        | AppNotice::CaptureCollectionRequested
        | AppNotice::TagGroupsChanged
        | AppNotice::PersonalApproxChanged
        | AppNotice::CatalogLabelsChanged(None)
        | AppNotice::MainWindowActivated => Vec::new(),
    }
}

fn library_topics(event: &LibraryEvent) -> Vec<String> {
    let (kind, library_id) = match event {
        LibraryEvent::ListStale { library_id } => ("library-list", library_id),
        LibraryEvent::ImagesChanged { library_id, .. } => ("library-images", library_id),
        LibraryEvent::VocabularyChanged { library_id, .. } => ("vocabulary", library_id),
        LibraryEvent::SafeModeChanged { library_id, .. } => ("library-safe-mode", library_id),
        LibraryEvent::TaskProgress { library_id, .. } => ("task-progress", library_id),
        LibraryEvent::TaskFinished { library_id, .. } => ("task-finished", library_id),
    };
    scoped(kind, library_id)
}

fn fixed(topics: &[&str]) -> Vec<String> {
    topics.iter().map(|topic| (*topic).to_owned()).collect()
}

/// A library change carries its kind, the kind in that library, and the library itself.
fn scoped(kind: &str, library_id: &str) -> Vec<String> {
    vec![
        kind.to_owned(),
        format!("{kind}:{library_id}"),
        format!("library:{library_id}"),
    ]
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeskGroupStarted<'a> {
    group_id: &'a str,
    previous_id: &'a str,
}

/// One-window requests can return a delivery error to their caller.
pub(crate) enum WindowRequest<'a> {
    CaptureSession,
    CaptureReference {
        request: &'a str,
    },
    DesktopMenu(&'a PinMenuOpen),
    #[cfg(windows)]
    FileDrop(FileDropReply),
}

pub(crate) fn send<R: Runtime>(
    app: &AppHandle<R>,
    request: WindowRequest<'_>,
) -> tauri::Result<()> {
    match request {
        WindowRequest::CaptureSession => {
            app.emit_to(crate::desktop::CAPTURE_WINDOW, "capture-session", ())
        }
        WindowRequest::CaptureReference { request } => app.emit_to(
            crate::shell::MAIN_WINDOW,
            "capture-reference-request",
            CaptureReference { request },
        ),
        WindowRequest::DesktopMenu(menu) => {
            app.emit_to(crate::desktop::MENU_WINDOW, "desktop-menu", menu)
        }
        #[cfg(windows)]
        WindowRequest::FileDrop(reply) => {
            app.emit_to(crate::shell::MAIN_WINDOW, FILE_DROP_EVENT, reply)
        }
    }
}

/// The reply to one drop. `request` is the page's own id for it, so replies that overlap
/// or go missing never pair a drop with another drop's folder.
#[cfg(windows)]
#[derive(Clone, Serialize)]
#[serde(untagged)]
pub(crate) enum FileDropReply {
    Paths {
        request: String,
        paths: Vec<String>,
    },
    Failed {
        request: String,
        error: CommandError,
    },
}

#[derive(Clone, Serialize)]
struct CaptureReference<'a> {
    request: &'a str,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_notice::{AppNotices, publish};
    use kinshoko_core::library::SafeMode;
    use kinshoko_core::workspace::WorkspaceStatus;
    use serde_json::{Value, json};
    use std::sync::mpsc;
    use tauri::Listener;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    #[test]
    fn window_subscribers_keep_their_event_names_and_payloads() {
        let app = mock_builder()
            .manage(AppNotices::<MockRuntime>::new(vec![on_notice]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();
        let (sender, receiver) = mpsc::channel();
        for name in [
            "state-changed",
            "safe-mode-setting",
            "library-event",
            "workspace-changed",
            "reference-groups",
            "application-settings-restored",
            "desk-group-started",
        ] {
            let sender = sender.clone();
            app.listen(name, move |event| {
                let value = serde_json::from_str::<Value>(event.payload()).unwrap();
                sender.send((name, value)).unwrap();
            });
        }
        publish(
            app,
            AppNotice::SafeModeCommitted(SafeMode::new(true, Default::default())),
        );
        publish(
            app,
            AppNotice::Library(LibraryEvent::ListStale {
                library_id: "library".into(),
            }),
        );
        publish(
            app,
            AppNotice::CatalogLabelsChanged(Some(VocabularyRevision {
                library_id: "library".into(),
                revision: 3,
            })),
        );
        publish(
            app,
            AppNotice::WorkspaceChanged(WorkspaceStatus {
                revision: "r1".into(),
                libraries: vec![],
            }),
        );
        publish(app, AppNotice::ReferenceGroupsChanged);
        publish(app, AppNotice::ShortcutProblemsChanged);
        publish(
            app,
            AppNotice::ApplicationSettingsRestored(SafeMode::new(false, Default::default())),
        );
        publish(
            app,
            AppNotice::DeskGroupStarted {
                group_id: "group".into(),
                previous_id: "previous".into(),
            },
        );

        assert_eq!(
            receiver.try_iter().collect::<Vec<_>>(),
            [
                ("state-changed", json!({"topics": ["safe-mode"]})),
                ("safe-mode-setting", json!(true)),
                (
                    "state-changed",
                    json!({"topics": ["library-list", "library-list:library", "library:library"]})
                ),
                (
                    "library-event",
                    json!({"kind": "listStale", "libraryId": "library"})
                ),
                (
                    "state-changed",
                    json!({"topics": ["vocabulary", "vocabulary:library", "library:library"]})
                ),
                (
                    "library-event",
                    json!({"kind": "vocabularyChanged", "libraryId": "library", "revision": 3})
                ),
                ("state-changed", json!({"topics": ["workspace"]})),
                (
                    "workspace-changed",
                    json!({"revision": "r1", "libraries": []})
                ),
                ("state-changed", json!({"topics": ["reference-groups"]})),
                ("reference-groups", Value::Null),
                ("state-changed", json!({"topics": ["shortcuts"]})),
                (
                    "state-changed",
                    json!({"topics": ["settings-restored", "safe-mode"]})
                ),
                ("application-settings-restored", Value::Null),
                ("safe-mode-setting", json!(false)),
                (
                    "desk-group-started",
                    json!({"groupId": "group", "previousId": "previous"})
                ),
            ],
        );
    }

    #[test]
    fn collection_facts_invalidate_the_capture_history_once_without_a_payload() {
        let app = mock_builder()
            .manage(AppNotices::<MockRuntime>::new(vec![on_notice]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();
        let (sender, receiver) = mpsc::channel();
        for name in ["state-changed", "capture-history"] {
            let sender = sender.clone();
            app.listen(name, move |event| {
                let value = serde_json::from_str::<Value>(event.payload()).unwrap();
                sender.send((name, value)).unwrap();
            });
        }
        publish(app, AppNotice::CaptureHistoryChanged);
        publish(app, AppNotice::RegistryChanged);
        publish(app, AppNotice::LibraryWriteCommitted);
        publish(
            app,
            AppNotice::Library(LibraryEvent::TaskProgress {
                library_id: "library".into(),
                task_id: "task".into(),
                progress: Default::default(),
            }),
        );

        let capture = json!({"topics": ["capture-history"]});
        let received: Vec<_> = receiver.try_iter().collect();
        assert_eq!(
            received[..4],
            [
                ("state-changed", capture.clone()),
                ("capture-history", Value::Null),
                ("state-changed", capture.clone()),
                ("state-changed", capture),
            ],
        );
        assert!(
            received[4..]
                .iter()
                .all(|(_, value)| !value.to_string().contains("capture-history")),
            "任务进度不让截图历史重读"
        );
    }

    #[test]
    fn combined_collection_commit_emits_one_capture_history_topic_and_legacy_event() {
        let app = mock_builder()
            .manage(AppNotices::<MockRuntime>::new(vec![on_notice]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let app = app.handle();
        let (sender, receiver) = mpsc::channel();
        for name in ["state-changed", "capture-history"] {
            let sender = sender.clone();
            app.listen(name, move |event| {
                let value = serde_json::from_str::<Value>(event.payload()).unwrap();
                sender.send((name, value)).unwrap();
            });
        }
        publish(app, AppNotice::CaptureCollectionCommitted);

        assert_eq!(
            receiver.try_iter().collect::<Vec<_>>(),
            [
                ("state-changed", json!({"topics": ["capture-history"]})),
                ("capture-history", Value::Null),
            ],
        );
    }
}
