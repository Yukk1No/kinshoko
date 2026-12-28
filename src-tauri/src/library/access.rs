//! 其他模块取资料库句柄、来源与安全模式的入口。

use super::*;
use std::convert::Infallible;

use kinshoko_core::backup::PendingRestore;
use kinshoko_core::error_projection::Failure;
use kinshoko_core::reference_groups::ReferenceGroups;
use kinshoko_core::session::TransitionCommitError;
use kinshoko_core::{PublicationGate, RestoredLocation};

/// 运行日志里的资料库编号（#219）：它在本设备登记表里的位置。登记表还没加载、或正被别处
/// 持有（例如切换资料库的途中）时为空：只为记日志，不等锁。
pub fn library_no<R: Runtime>(app: &AppHandle<R>, library_id: &str) -> Option<LibraryNo> {
    let state = app.try_state::<LibraryState>()?;
    state
        .session
        .try_with_libraries(|libraries| {
            libraries?
                .libraries()
                .iter()
                .position(|library| library.id == library_id)
                .map(LibraryNo::from_index)
        })
        .flatten()
}

/// 已登记资料库的身份，按登记顺序：自动打标逐个询问它们（ADR-0008 修订，#414）。
/// 登记表读取失败时无法确认是否还有待处理的图。
pub fn registered_library_ids<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<String>, CommandError> {
    let state = app
        .try_state::<LibraryState>()
        .ok_or_else(|| CommandError::system("library registry unavailable"))?;
    with_libraries(&state, |libraries| {
        Ok(libraries
            .libraries()
            .iter()
            .filter(|library| !state.moving.includes(&library.id))
            .map(|library| library.id.clone())
            .collect())
    })
}

/// 自动打标给某个库取可写句柄（#414）：与保存目标一样复用本设备的可写句柄，不切换活动库、
/// 不改“上次打开”。先在登记表的锁外核对位置，移动盘拔掉、网络盘不通时不在锁里等。
/// `fresh` 为真时（这个句柄第一次交给打标）经 [`LibraryState::configure_library`] 设上译名表、发布闸门与安全模式，同保存目标的 `fixed_library`。
pub fn tagging_writer<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
    fresh: impl FnOnce(&Arc<Library>) -> bool,
) -> Result<Arc<Library>, CommandError> {
    let state = app
        .try_state::<LibraryState>()
        .ok_or_else(|| CommandError::new(ErrorKind::LibraryNotOpen, "还没有打开资料库"))?;
    let registrations = with_libraries(&state, |libraries| Ok(libraries.libraries().to_vec()))?;
    DeviceLibraries::library_folder(&registrations, library_id).map_err(CommandError::from)?;
    let _transition = state.session.transition();
    if state.moving.includes(library_id) {
        return Err(DeviceLibraryError::Move(kinshoko_core::LibraryMoveError::Busy).into());
    }
    let library = with_libraries(&state, |device| device.write(library_id))?;
    if fresh(&library) {
        state.configure_library(&library);
    }
    Ok(library)
}

/// Overlap the foreground window's WebView creation with the usual library
/// restore. The first IPC still reads the current handle under the transition
/// lock and owns any error shown in the UI.
pub(crate) fn begin_foreground_restore<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    #[expect(
        clippy::disallowed_methods,
        reason = "early restore at startup, not a command"
    )]
    tauri::async_runtime::spawn_blocking(move || {
        let _ = restore(&app);
    });
}

/// 活动资料库；还没有时打开本设备上次打开的资料库并装配。会读文件，不要在主线程上调用。
/// 启动时的这几步记下耗时（#313）；之后再调用时资料库已经打开，不再记。
pub(super) fn restore<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Option<Arc<Library>>, CommandError> {
    use kinshoko_core::diagnostics::took;
    let started = std::time::Instant::now();
    let state = app.state::<LibraryState>();
    state
        .session
        .with_transition_commit(
            |libraries| {
                let first = libraries.current().is_none();
                if first {
                    took("打开资料库：等切换锁、可见性许可与登记表", started, None);
                }
                let opening = std::time::Instant::now();
                let opened = libraries.restore_last_opened();
                if first {
                    took("打开资料库：打开上次的库", opening, None);
                }
                opened.map(|library| (library, first, opening))
            },
            |(opened, first, opening)| {
                if first {
                    took("打开资料库：打开并核对可见性", opening, None);
                }
                if let Some(library) = &opened {
                    let forwarding = std::time::Instant::now();
                    forward_events(app, &state, library.clone());
                    if first {
                        took("打开资料库：装配（安全模式、打标、事件）", forwarding, None);
                    }
                }
                if first {
                    took("打开资料库：合计", started, None);
                }
                Ok::<_, Infallible>(opened)
            },
        )
        .map_err(|error| error.into_commit().into())
}

/// 活动资料库，还没打开时打开本设备上次打开的资料库。供其他模块（例如收藏截图）使用；
/// 会读文件，不要在主线程上调用。
pub fn current_or_last<R: Runtime>(app: &AppHandle<R>) -> Result<Arc<Library>, CommandError> {
    restore(app)?.ok_or_else(|| CommandError::new(ErrorKind::NoLibrary, "还没有资料库"))
}

/// 画师要整理的资料库（ADR-0008）：多个库可以同时可写，每个库只有一个可写句柄。按需切换活动库
/// 并装配后端（安全模式、打标、事件转发），不改“上次打开”。目标库或活动库有导入在收尾时，推送一次
/// `organize-waiting` 轻提示，等收尾结束后再取，请求不丢失、只执行一次；等到 [`ORGANIZE_LIMIT`]
/// 仍在收尾时报错给界面（这次整理没有执行）。会阻塞，只在阻塞任务里调用。
pub fn writable<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<Arc<Library>, CommandError> {
    let state = app.state::<LibraryState>();
    wait_for_writer(
        || {
            state
                .session
                .with_transition_commit(
                    |libraries| libraries.organize(library_id),
                    |access| {
                        if let WriterAccess::Ready {
                            library,
                            switched: true,
                        } = &access
                        {
                            let info = forward_events(app, &state, library.clone());
                            publish(app, AppNotice::WritableLibraryChanged(info));
                        }
                        Ok::<_, Infallible>(access)
                    },
                )
                .map_err(TransitionCommitError::into_commit)
        },
        |notice| {
            publish(app, AppNotice::OrganizeWaiting(notice.clone()));
        },
        ORGANIZE_RECHECK,
        ORGANIZE_LIMIT,
    )
    .map_err(CommandError::from)
}

/// 界面要读的资料库（浏览、详情、目录、标签……，ADR-0008）：按 id 取，不要求它持有可写句柄，
/// 也不切换；不是可写库时只读打开，按设置里的安全模式读。会读文件，只在阻塞任务里调用。
pub(super) fn readable<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<Arc<Library>, CommandError> {
    let state = app.state::<LibraryState>();
    #[expect(
        clippy::disallowed_methods,
        reason = "read-only opens skip configure_library; the switch goes to DeviceLibraries::resolve"
    )]
    let safe = saved_safe_mode(app);
    with_libraries(&state, |libraries| libraries.resolve(library_id, safe))
}

/// Validate the exact visible workspace source before creating a desktop reference.
pub fn visible_source<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
    image_id: &str,
) -> Result<Arc<Library>, CommandError> {
    workspace::read(app, library_id, image_id)
}

/// 图库在本设备上的位置（在资源管理器中打开，#114）：先取登记表的副本、放开锁，再检查那里
/// 仍是这个图库（与 `registered_libraries` 相同，网络盘的 I/O 不阻塞库操作）。会读文件。
pub fn library_folder<R: Runtime>(
    app: &AppHandle<R>,
    library_id: &str,
) -> Result<PathBuf, CommandError> {
    let state = app.state::<LibraryState>();
    let registered = with_libraries(&state, |libraries| Ok(libraries.libraries().to_vec()))?;
    DeviceLibraries::library_folder(&registered, library_id).map_err(CommandError::from)
}

/// 本设备上按“资料库＋参考图”取图的地方（参考组与桌面钉图用，#66）：活动资料库经它的参考视角
/// （现取），其他已登记的资料库只读打开，不切换活动库。会读文件，不要在主线程上调用。
pub fn with_references<R: Runtime, T>(
    app: &AppHandle<R>,
    f: impl FnOnce(&References<'_>) -> T,
) -> T {
    let state = app.state::<LibraryState>();
    let registry = lock_libraries(&state)
        .as_ref()
        .map(|libraries| libraries.libraries().to_vec())
        .or_else(|| {
            DeviceRegistry::open(state.device_dir())
                .ok()
                .map(|device| device.libraries().to_vec())
        })
        .unwrap_or_default();
    let current = lock(&state.reference).clone();
    #[expect(
        clippy::disallowed_methods,
        reason = "References carries the saved switch and the core decides by it"
    )]
    let safe_mode = saved_safe_mode(app);
    f(&References {
        current,
        registry: &registry,
        detached: &state.detached,
        safe_mode,
    })
}

/// 本设备的数据目录：资料库登记表、参考组与备份计划都在这里（见 `crate::data_dirs`）。
pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    app.state::<LibraryState>().device_dir().to_path_buf()
}

/// 本设备登记的资料库（备份范围用，#69）。在切换锁里读：不会读到切换进行到一半的登记表。
pub fn registered<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Vec<kinshoko_core::RegisteredLibrary>, CommandError> {
    let state = app.state::<LibraryState>();
    let _transition = state.session.transition();
    with_libraries(&state, |libraries| Ok(libraries.libraries().to_vec()))
}

/// 把恢复出的资料库登记到本设备，不切换过去（#69），返回没登记上的与原因。可以重复调用，已登记的
/// 不算失败。登记表一次写完，改过才发 `RegistryChanged`（#888）。
/// 核对位置时不持锁：恢复到的网络盘断开时，别的图库照常能用。
pub fn register_restored<R: Runtime>(
    app: &AppHandle<R>,
    groups: &ReferenceGroups,
    batch: &PendingRestore,
) -> Vec<(RestoredLocation, Failure)> {
    let mut pending = batch.clone();
    while !pending.libraries.is_empty() {
        let restored = pending.libraries.clone();
        let state = app.state::<LibraryState>();
        let known = {
            let _transition = state.session.transition();
            state
                .session
                .with_libraries(|libraries| Ok(libraries.libraries().to_vec()))
        };
        // 登记表读不出或写不进：除了已登记的和已有原因的，都没登记上。
        let blocked = |known: &[kinshoko_core::RegisteredLibrary],
                       mut failed: Vec<(RestoredLocation, Failure)>,
                       reason: Failure| {
            for library in &restored {
                if !known.iter().any(|l| l.id == library.id)
                    && !failed.iter().any(|(l, _)| l.id == library.id)
                {
                    failed.push((library.clone(), reason.clone()));
                }
            }
            failed
        };
        let known = match known {
            Ok(known) => known,
            Err(error) => return blocked(&[], Vec::new(), Failure::project(error)),
        };
        let (inspected, unavailable) = DeviceLibraries::inspect_restored(&known, &restored);
        let failed = unavailable
            .into_iter()
            .map(|(library, error)| (library, Failure::project(error)))
            .collect();
        match commit_restored(app, groups, &mut pending, inspected) {
            Ok(Some(())) => return failed,
            Ok(None) => continue,
            Err(error) => return blocked(&known, failed, error),
        }
    }
    Vec::new()
}

pub(super) fn commit_restored<R: Runtime>(
    app: &AppHandle<R>,
    groups: &ReferenceGroups,
    pending: &mut PendingRestore,
    inspected: kinshoko_core::InspectedLibraries,
) -> Result<Option<()>, Failure> {
    let state = app.state::<LibraryState>();
    pending
        .commit_if_current(groups, || {
            let committed = state.session.with_transition_commit(
                |libraries| libraries.add_registrations(inspected),
                |added| {
                    if added > 0 {
                        state.release_readers();
                        publish(app, AppNotice::RegistryChanged);
                    }
                    Ok::<_, Infallible>(())
                },
            );
            committed.map_err(|error| Failure::project(error.into_commit()))
        })
        .map_err(Failure::project)?
        .transpose()
}

/// 本设备的工作区会话：取锁顺序与可见性许可（[`kinshoko_core::VisibilityPermit`]）都在它上面。
/// 资料库插件还没装配时调用会 panic（同 `app.state`）。
pub(crate) fn workspace_session<R: Runtime>(app: &AppHandle<R>) -> &WorkspaceSession {
    &app.state::<LibraryState>().inner().session
}

/// Revoke receipt consent when its main window is destroyed.
pub fn revoke_import_preview_context<R: Runtime>(app: &AppHandle<R>) {
    // Never wait for the visibility permit on the window thread. Fence pending sends
    // immediately, then retire the session in the normal permit -> resources order.
    app.state::<LibraryState>().session.fence_import_preview();
    let app = app.clone();
    #[expect(
        clippy::disallowed_methods,
        reason = "window teardown callback, not a command"
    )]
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<LibraryState>()
            .session
            .with_visibility(|permit| permit.revoke_import_preview())
    });
}

/// The same pure Rust gate is injected into background result publication.
/// Lifecycle code must release it before stopping/joining a scheduler worker.
pub(crate) fn visibility_publication_gate<R: Runtime>(app: &AppHandle<R>) -> PublicationGate {
    app.state::<LibraryState>()
        .session
        .tagging_publication_gate()
}

/// 安全模式是否开启（全局设置）；读不到设置时按开启处理。
pub fn safe_mode_on<R: Runtime>(app: &AppHandle<R>) -> bool {
    saved_mode(app).on
}

/// 安全模式范围（全局设置，#223）。
pub fn safe_mode_scope<R: Runtime>(app: &AppHandle<R>) -> SafeModeScope {
    saved_mode(app).scope
}
