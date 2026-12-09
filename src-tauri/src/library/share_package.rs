//! 分享包的命令层：文件对话框、目标位置、进度事件与取消。格式与内容归 `kinshoko-core`。

use super::*;
use kinshoko_core::library::{
    ShareExportOptions, SharePackagePreview, ShareProgress,
    import_share_package as import_share_package_core, read_share_package,
};
use kinshoko_core::package::{FAT32_MAX_FILE, PackageError, VolumeLimits};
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

fn progress_callback<R: Runtime>(
    app: &AppHandle<R>,
    operation_id: String,
    action: &'static str,
    cancel: Arc<AtomicBool>,
) -> impl FnMut(ShareProgress) -> Result<(), PackageError> {
    let app = app.clone();
    move |progress| {
        if cancel.load(Ordering::Relaxed) {
            return Err(PackageError::Cancelled);
        }
        emit_progress(&app, &operation_id, action, progress);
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
            .set_file_name(format!("{library_name}.ksk"))
            .add_filter(
                crate::ui_text::text(crate::ui_text::Text::FilterSharePackage),
                &["ksk"],
            )
            .blocking_save_file()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

#[cfg(windows)]
#[allow(unsafe_code)]
fn volume_limits(path: &Path) -> VolumeLimits {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;

    fn volume_root(path: &Path) -> Option<PathBuf> {
        use std::path::Component;
        let mut root = PathBuf::new();
        let mut components = path.components();
        match components.next() {
            Some(Component::Prefix(prefix)) => root.push(prefix.as_os_str()),
            _ => return None,
        }
        if matches!(components.next(), Some(Component::RootDir)) {
            root.push("\\");
        }
        Some(root)
    }

    let max_file_size = volume_root(path).and_then(|root| {
        let root: Vec<u16> = root.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut fs = vec![0u16; 64];
        // SAFETY：输入与输出缓冲区都以 0 结尾且有声明容量；其余输出允许为空。
        let ok = unsafe {
            GetVolumeInformationW(
                root.as_ptr(),
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                fs.as_mut_ptr(),
                fs.len() as u32,
            )
        };
        if ok == 0 {
            return None;
        }
        let end = fs.iter().position(|c| *c == 0).unwrap_or(fs.len());
        let fs = String::from_utf16_lossy(&fs[..end]).to_ascii_uppercase();
        fs.starts_with("FAT").then_some(FAT32_MAX_FILE)
    });
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    VolumeLimits {
        free_bytes: crate::desktop::win32::available_disk_bytes(dir),
        max_file_size,
    }
}

#[cfg(not(windows))]
fn volume_limits(_path: &Path) -> VolumeLimits {
    VolumeLimits::default()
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
    let catalog = match blocking::command(move || super::content_definitions(&catalog_worker)).await
    {
        Ok(catalog) => catalog,
        Err(error) => {
            end_operation(&operation_for_end);
            return Err(error);
        }
    };
    let result = verbs::browse(app.clone(), library_id, move |library| {
        let volume = volume_limits(&path);
        let mut progress = progress_callback(&worker, operation_id, "export", cancel);
        library
            .export_share_package(&path, options, Some(&catalog), volume, &mut progress)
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
                &["ksk"],
            )
            .blocking_pick_file()
            .and_then(|p| p.into_path().ok()))
    })
    .await
}

/// 选择一个路径里有哪些是分享包。识别看根清单，不看扩展名。
#[tauri::command]
pub(super) async fn share_packages(source: ImportSource) -> Result<Vec<PathBuf>, CommandError> {
    blocking::command(move || {
        Ok(source
            .paths
            .iter()
            .filter(|path| {
                // 只看根清单的包类型：内容校验（版本太新、损坏）留给导入确认，
                // 不然损坏的分享包会被当成散图走普通导入。
                kinshoko_core::package::PackageReader::open(path)
                    .and_then(|reader| reader.kind())
                    .is_ok_and(|kind| kind == kinshoko_core::package::PackageKind::Library)
            })
            .cloned()
            .collect())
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

fn remove_created_library(root: &Path) {
    if root.exists() {
        let _ = std::fs::remove_dir_all(root);
    }
}

/// 把分享包导入成一个新图库并登记，不切换当前图库。包损坏或取消时不留下这个新文件夹。
#[tauri::command]
pub(super) async fn import_share_package<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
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
    let blocking = blocking::command(move || {
        // 标签目录的读取在占位之前做：它失败时不该留下占好的空文件夹。
        let catalog = super::content_definitions(&worker)?;
        // 目标盘可能是慢速网络盘：占用检查也要进 blocking 线程。
        // create_dir 原子占位：文件夹已存在就是别人（或上一次）的，不能清；
        // 占位成功之后，失败清理只清自己占下的目录。
        match std::fs::create_dir(&root) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                return Err(CommandError::from(DeviceLibraryError::Library(
                    kinshoko_core::library::Error::NotEmpty(root),
                )));
            }
            Err(error) => {
                return Err(CommandError::from(DeviceLibraryError::Library(
                    kinshoko_core::library::Error::from(error),
                )));
            }
        }
        // 建库失败也会留下半个文件夹：一并清掉，不然修好问题后重试会被占用检查挡住。
        let library = match Library::create(&root, &name) {
            Ok(library) => library,
            Err(error) => {
                remove_created_library(&root);
                return Err(CommandError::from(DeviceLibraryError::Library(error)));
            }
        };
        let mut progress = progress_callback(&worker, operation_in_blocking, "import", cancel);
        if let Err(error) =
            import_share_package_core(&path, &library, Some(&catalog), &mut progress)
        {
            drop(library);
            remove_created_library(&root);
            return Err(CommandError::from(error));
        }
        drop(library);
        Ok::<PathBuf, CommandError>(root)
    })
    .await;
    let root = match blocking {
        Ok(root) => root,
        Err(error) => {
            end_operation(&operation_id);
            return Err(error);
        }
    };
    let registered = match verbs::transition_commit(
        app.clone(),
        {
            let root = root.clone();
            move |libraries| libraries.add_registration(&root)
        },
        |app, registered| {
            app.state::<LibraryState>().release_readers();
            publish(app, AppNotice::RegistryChanged);
            Ok(registered)
        },
    )
    .await
    {
        Ok(registered) => registered,
        Err(error) => {
            // 登记失败时内容只是包里的副本：删掉半个结果，操作状态也要收尾。
            let cleanup = root.clone();
            let _ = blocking::command(move || {
                remove_created_library(&cleanup);
                Ok(())
            })
            .await;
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
            |cause| ErrorKind::PackageDefinitionsNotSaved { cause },
            |error| {
                format!(
                    "内容已写入，但资料库标签定义尚未更新：{error}。请重试保存标签定义或重新导入图库文件。"
                )
            },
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
