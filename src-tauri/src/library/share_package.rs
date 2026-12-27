//! 分享包的命令层：文件对话框、目标位置、进度事件与取消。格式与内容归 `kinshoko-core`。

use super::*;
use kinshoko_core::library::{
    ShareExportOptions, SharePackagePreview, ShareProgress, read_share_package,
};
use kinshoko_core::package::{PACKAGE_EXTENSION, PackageError, PackageReader};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock};
use tauri::Emitter;

static CANCELLATIONS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SharePackageProgressEvent {
    operation_id: String,
    action: &'static str,
    progress: ShareProgress,
}

fn emit_progress<R: Runtime>(
    app: &AppHandle<R>,
    operation_id: &str,
    action: &'static str,
    progress: ShareProgress,
) {
    let _ = app.emit(
        "share-package-progress",
        SharePackageProgressEvent {
            operation_id: operation_id.to_owned(),
            action,
            progress,
        },
    );
}

fn begin_operation(operation_id: &str) -> Arc<AtomicBool> {
    let cancel = Arc::new(AtomicBool::new(false));
    lock(&CANCELLATIONS).insert(operation_id.to_owned(), cancel.clone());
    cancel
}

fn end_operation(operation_id: &str) {
    lock(&CANCELLATIONS).remove(operation_id);
}

pub(super) fn coalesce<'a>(
    cancel: &'a AtomicBool,
    mut emit: impl FnMut(ShareProgress) + 'a,
) -> impl FnMut(ShareProgress) -> Result<(), PackageError> + 'a {
    let mut previous = None;
    move |progress| {
        if cancel.load(Ordering::Relaxed) {
            return Err(PackageError::Cancelled);
        }
        let percent =
            (u128::from(progress.done_bytes) * 100).checked_div(u128::from(progress.total_bytes));
        if percent.is_some() && previous != percent {
            previous = percent;
            emit(progress);
        }
        Ok(())
    }
}

/// 导出前的预览：总张数与体积，不列图片。
#[tauri::command]
pub(super) async fn share_export_preview<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
) -> Result<SharePackagePreview, CommandError> {
    verbs::browse(app, library_id, |library| {
        library.share_export_preview().map_err(CommandError::from)
    })
    .await
}

/// 选择分享包的保存位置；取消时返回 `null`。
#[tauri::command]
pub(super) async fn pick_share_export_path<R: Runtime>(
    window: tauri::Window<R>,
    library_name: String,
) -> Result<Option<PathBuf>, CommandError> {
    blocking::command(move || {
        let dialog = window.dialog().file();
        #[cfg(any(windows, target_os = "macos"))]
        let dialog = dialog.set_parent(&window);
        Ok(dialog
            .set_file_name(format!("{library_name}.{PACKAGE_EXTENSION}"))
            .add_filter(
                crate::ui_text::text(crate::ui_text::Text::FilterSharePackage),
                &[PACKAGE_EXTENSION],
            )
            .blocking_save_file()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

/// 导出整库为分享包。写出进度经 `share-package-progress` 推送；取消时目标位置不留下半成品。
#[tauri::command]
pub(super) async fn export_share_package<R: Runtime>(
    app: AppHandle<R>,
    library_id: String,
    path: PathBuf,
    options: ShareExportOptions,
    operation_id: String,
) -> Result<(), CommandError> {
    let cancel = begin_operation(&operation_id);
    let worker = app.clone();
    let operation_for_end = operation_id.clone();
    let catalog_worker = app.clone();
    // 智能文件夹引用的标签分组在导出时展开成当时的标签：分组与标签定义一起读。
    let catalog =
        match blocking::command(move || super::content_definitions_with_groups(&catalog_worker))
            .await
        {
            Ok(catalog) => catalog,
            Err(error) => {
                end_operation(&operation_for_end);
                return Err(error);
            }
        };
    let result = verbs::browse(app.clone(), library_id, move |library| {
        let volume = crate::package::volume_limits(&path);
        let mut progress = coalesce(&cancel, |p| {
            emit_progress(&worker, &operation_id, "export", p)
        });
        let (catalog, groups) = &catalog;
        library
            .export_share_package(&path, options, Some(catalog), groups, volume, &mut progress)
            .map_err(CommandError::from)
    })
    .await;
    end_operation(&operation_for_end);
    result
}

/// 打开一个分享包并读预览；不核对每份原图字节。
#[tauri::command]
pub(super) async fn inspect_share_package(
    path: PathBuf,
) -> Result<SharePackagePreview, CommandError> {
    blocking::command(move || read_share_package(&path).map_err(CommandError::from)).await
}

/// 选择分享包；取消时返回 `null`。
#[tauri::command]
pub(super) async fn pick_share_package_path<R: Runtime>(
    window: tauri::Window<R>,
) -> Result<Option<PathBuf>, CommandError> {
    blocking::command(move || {
        let dialog = window.dialog().file();
        #[cfg(any(windows, target_os = "macos"))]
        let dialog = dialog.set_parent(&window);
        Ok(dialog
            .add_filter(
                crate::ui_text::text(crate::ui_text::Text::FilterSharePackage),
                &[PACKAGE_EXTENSION],
            )
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

/// 按本设备已登记图库给分享包名字编号：重名时追加「 2」「 3」。
#[tauri::command]
pub(super) async fn suggest_share_library_name<R: Runtime>(
    app: AppHandle<R>,
    base: String,
) -> Result<String, CommandError> {
    verbs::registry(app, move |libraries| {
        let names: std::collections::BTreeSet<_> = libraries
            .libraries()
            .iter()
            .map(|library| library.name.as_str())
            .collect();
        // 来源图库的显示名可以带 '/' 等字符，不能直接当文件夹名：
        // 建议名先把这些字符换成空格，空结果留给收图人自己起。
        let base = sanitize_file_name(&base);
        if base.is_empty() {
            return Ok(base);
        }
        if !names.contains(base.as_str()) {
            return Ok(base);
        }
        for number in 2..1000 {
            let candidate = format!("{base} {number}");
            if !names.contains(candidate.as_str()) {
                return Ok(candidate);
            }
        }
        Ok(format!("{base} {}", uuid::Uuid::now_v7().simple()))
    })
    .await
}

const WINDOWS_FORBIDDEN: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// 把不能进文件名的字符换成空格并收拢空白；只用于建议名，校验仍在建库边界。
fn sanitize_file_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    let mut pending_space = false;
    for c in name.trim().chars() {
        if c.is_control() || c.is_whitespace() || WINDOWS_FORBIDDEN.contains(&c) {
            pending_space = true;
        } else {
            if pending_space && !out.is_empty() {
                out.push(' ');
            }
            pending_space = false;
            out.push(c);
        }
    }
    out
}

/// 新图库名字直接当文件夹名：单文件名，不带路径成分与 Windows 不能用的字符。
fn valid_library_file_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name
            .chars()
            .any(|c| c.is_control() || WINDOWS_FORBIDDEN.contains(&c))
}

fn cancelled() -> CommandError {
    kinshoko_core::library::SharePackageError::Package(PackageError::Cancelled).into()
}

#[cfg(windows)]
fn publish_directory(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    fn wide(path: &Path) -> std::io::Result<Vec<u16>> {
        let mut units: Vec<_> = path.as_os_str().encode_wide().collect();
        if units.contains(&0) {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        units.push(0);
        Ok(units)
    }
    let from = wide(from)?;
    let to = wide(to)?;
    // SAFETY: both buffers are NUL-terminated and live until the synchronous move returns.
    // No REPLACE_EXISTING or COPY_ALLOWED: a collision or volume change must fail.
    #[allow(unsafe_code)]
    let moved = unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) };
    if moved == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[allow(unsafe_code)]
fn publish_directory(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::ffi::{CString, c_char};
    use std::os::unix::ffi::OsStrExt;
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    unsafe extern "C" {
        #[cfg(target_os = "linux")]
        fn renameat2(
            old_dir: i32,
            old: *const c_char,
            new_dir: i32,
            new: *const c_char,
            flags: u32,
        ) -> i32;
        #[cfg(target_os = "macos")]
        fn renamex_np(old: *const c_char, new: *const c_char, flags: u32) -> i32;
    }
    // SAFETY: CString keeps both paths valid during the call. Use AT_FDCWD and
    // RENAME_NOREPLACE on Linux, RENAME_EXCL on macOS. Never fall back to rename.
    #[cfg(target_os = "linux")]
    let result = unsafe { renameat2(-100, from.as_ptr(), -100, to.as_ptr(), 1) };
    #[cfg(target_os = "macos")]
    let result = unsafe { renamex_np(from.as_ptr(), to.as_ptr(), 4) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn publish_directory(_: &Path, _: &Path) -> std::io::Result<()> {
    Err(std::io::ErrorKind::Unsupported.into())
}

fn io_error(error: std::io::Error) -> CommandError {
    kinshoko_core::library::Error::from(error).into()
}

// Never follow a replacement directory or delete a foreign entry. A failed create
// has no confirmed identity, so only an empty directory can be reclaimed.
fn cleanup_stage(stage: &Path, id: Option<&str>) -> std::io::Result<()> {
    use std::{fs, io};
    let Some(id) = id else {
        return fs::remove_dir(stage);
    };
    if !stage.symlink_metadata()?.is_dir() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let deps =
        Library::dependencies_at(stage, id).map_err(|error| io::Error::other(error.to_string()))?;
    let originals = deps
        .originals
        .into_iter()
        .map(|dep| PathBuf::from(dep.file.key))
        .collect::<std::collections::HashSet<_>>();
    let mut dirs = vec![stage.to_owned()];
    let mut files = Vec::new();
    let mut next = 0;
    while next < dirs.len() {
        let dir = dirs[next].clone();
        next += 1;
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            let rel = path.strip_prefix(stage).map_err(io::Error::other)?;
            let kind = entry.file_type()?;
            if kind.is_dir()
                && matches!(
                    rel.components().next().and_then(|c| c.as_os_str().to_str()),
                    Some("originals" | ".staging" | "cache")
                )
            {
                dirs.push(path);
                continue;
            }
            let name = entry.file_name();
            let name = name.to_str().unwrap_or_default();
            let database = dir == stage
                && matches!(
                    name,
                    "library.sqlite"
                        | "library.sqlite-wal"
                        | "library.sqlite-shm"
                        | ".import.lock"
                        | ".staging.lock"
                );
            let cache = rel.starts_with("cache/thumbs")
                && dir.ends_with("pack")
                && (matches!(
                    name,
                    "writer.lock" | "index.sqlite" | "index.sqlite-wal" | "index.sqlite-shm"
                ) || name
                    .strip_suffix(".pack")
                    .is_some_and(|stem| uuid::Uuid::parse_str(stem).is_ok()));
            if !kind.is_file() || !(database || cache || originals.contains(rel)) {
                return Err(io::ErrorKind::DirectoryNotEmpty.into());
            }
            files.push(path);
        }
    }
    for file in files {
        fs::remove_file(file)?;
    }
    for dir in dirs.into_iter().rev() {
        fs::remove_dir(dir)?;
    }
    Ok(())
}

pub(super) fn stage_import(
    root: &Path,
    name: &str,
    cancel: &AtomicBool,
    write: impl FnOnce(&Library) -> Result<(), CommandError>,
) -> Result<kinshoko_core::RestoredLocation, CommandError> {
    let occupied = || CommandError::from(kinshoko_core::library::Error::NotEmpty(root.to_owned()));
    if root.try_exists().map_err(io_error)? {
        return Err(occupied());
    }
    let stage = root.with_file_name(format!(".kinshoko-import-{}", uuid::Uuid::new_v4()));
    let builder = &mut std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(builder, 0o700);
    builder.create(&stage).map_err(io_error)?;
    let mut id = None;
    let result = (|| {
        let library = Library::create(&stage, name)?;
        let expected = library.info().id.clone();
        id = Some(expected.clone());
        write(&library)?;
        drop(library);
        if Library::inspect(&stage)?.id != expected {
            return Err(DeviceLibraryError::IdentityChanged {
                root: stage.clone(),
            }
            .into());
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(cancelled());
        }
        publish_directory(&stage, root).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists || root.exists() {
                occupied()
            } else {
                io_error(error)
            }
        })?;
        Ok(kinshoko_core::RestoredLocation {
            id: expected,
            root: root.to_owned(),
        })
    })();
    if result.is_err()
        && let Err(error) = cleanup_stage(&stage, id.as_deref())
    {
        // 不上界面：只记录未能安全回收的暂存目录，保留原始失败原因
        eprintln!("分享包暂存目录清理失败 {}: {error}", stage.display());
    }
    result
}

/// 把分享包导入成一个新图库并登记，不切换当前图库。发布后即使登记失败也保留新图库。
#[tauri::command]
pub(super) async fn import_share_package<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
    package_id: String,
    parent: PathBuf,
    name: String,
    operation_id: String,
) -> Result<kinshoko_core::RegisteredLibrary, CommandError> {
    let name = name.trim().to_owned();
    if !valid_library_file_name(&name) {
        return Err(CommandError::new(
            ErrorKind::InvalidLibraryName,
            format!("图库名字不能带路径或 Windows 文件名不能用的字符：{name}"),
        ));
    }
    let cancel = begin_operation(&operation_id);
    let worker = app.clone();
    let operation_in_blocking = operation_id.clone();
    let root = parent.join(&name);
    let worker_cancel = cancel.clone();
    let blocking = blocking::command(move || {
        let reader = PackageReader::open_confirmed_share(&path, &package_id)?
            .ok_or_else(|| DeviceLibraryError::IdentityChanged { root: path.clone() })?;
        let catalog = super::content_definitions(&worker)?;
        let location = stage_import(&root, &name, &worker_cancel, |library| {
            let mut progress = coalesce(&worker_cancel, |p| {
                emit_progress(&worker, &operation_in_blocking, "import", p)
            });
            reader.import_share_into(&path, library, Some(&catalog), &mut progress)?;
            Ok(())
        })?;
        // Inspect the expected identity outside the registry lock. Never reopen
        // the path as an arbitrary library during registration.
        let (inspected, mut unavailable) =
            DeviceLibraries::inspect_restored(&[], std::slice::from_ref(&location));
        if let Some((_, error)) = unavailable.pop() {
            return Err(error.into());
        }
        Ok((location, inspected))
    })
    .await;
    let (location, inspected) = match blocking {
        Ok(value) => value,
        Err(error) => {
            end_operation(&operation_id);
            return Err(error);
        }
    };
    let registered = match verbs::transition_commit(
        app.clone(),
        move |libraries| {
            if cancel.load(Ordering::Relaxed) {
                return Ok(None);
            }
            if libraries.add_registrations(inspected)? != 1 {
                return Err(DeviceLibraryError::StaleLibrary);
            }
            libraries
                .libraries()
                .iter()
                .find(|entry| entry.id == location.id)
                .cloned()
                .map(Some)
                .ok_or(DeviceLibraryError::StaleLibrary)
        },
        |app, registered| {
            let registered = registered.ok_or_else(cancelled)?;
            app.state::<LibraryState>().release_readers();
            publish(app, AppNotice::RegistryChanged);
            Ok(registered)
        },
    )
    .await
    {
        Ok(registered) => registered,
        Err(error) => {
            end_operation(&operation_id);
            return Err(error);
        }
    };
    let publish_worker = app.clone();
    let publish_id = registered.id.clone();
    let published = blocking::command(move || {
        super::publish_definition_dependencies(&publish_worker, &publish_id)
    })
    .await;
    if let Err(error) = published {
        end_operation(&operation_id);
        return Err(CommandError::caused_by(
            error,
            |cause| ErrorKind::SavedDefinitionsNotSaved { cause },
            |error| format!("Library imported but tag definitions were not saved: {error}"),
        ));
    }
    publish(&app, AppNotice::LibraryWriteCommitted);
    end_operation(&operation_id);
    Ok(registered)
}

/// 取消导出或导入；未知的操作 id 视为已经结束，不报错。
#[tauri::command]
pub(super) async fn cancel_share_package(operation_id: String) -> Result<(), CommandError> {
    if let Some(cancel) = lock(&CANCELLATIONS).get(&operation_id) {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}
