//! 数据根目录（#145，ADR-0009）：单实例裁决之后准备一次，交给各插件与窗口。
//!
//! 规则与迁移在 `kinshoko_core::data_dirs`；这里只找 exe 所在目录与旧版本的两个目录、
//! 检查能不能写、在首次启动时迁移。其他模块一律从 [`app_data`] 取路径，不再自己调用
//! `app_data_dir`／`app_config_dir`／`app_local_data_dir`（`kinshoko-core` 的
//! `tests/data_dirs.rs` 检查源码锁住这一点：CI 只跑核心 crate 的测试）。

use crate::ui_text::{self, Text};
use std::path::{Path, PathBuf};
use std::time::Duration;

use kinshoko_core::data_dirs::{
    DataDirs, LegacyDirs, Migration, lock_startup, migrate_legacy, migration_staging_dir,
};
use tauri::{AppHandle, Manager, Runtime, WebviewWindowBuilder};

/// 测试用的覆盖：设置后全部数据（包括 `settings.json`）都在这个目录，不迁移旧数据。
/// WebDriver 冒烟测试用它隔离数据。
const DATA_DIR_ENV: &str = "KINSHOKO_DATA_DIR";
/// 旧版本按 Tauri `identifier` 在 `%APPDATA%` 与 `%LOCALAPPDATA%` 下建的目录名。
const LEGACY_DIR_NAME: &str = "dev.kinshoko";

/// 本进程的数据目录，以及首次启动迁移失败的原因（有的话本次运行用旧位置）。
pub struct AppData {
    pub first_run: bool,
    pub dirs: DataDirs,
    pub migration_problem: Option<String>,
    /// 安装目录的数据根：即使本次因迁移失败退回旧根，也能找到它旁边的迁移暂存目录。
    install_data_root: PathBuf,
    /// 受支持的两个旧数据根；只用于迁移与消费卸载留下的凭据清理标记。
    legacy_dirs: Option<LegacyDirs>,
}

impl AppData {
    /// 命令入口测试把数据根换到临时目录。
    #[cfg(test)]
    pub(crate) fn for_test(root: &Path) -> AppData {
        AppData {
            first_run: false,
            dirs: DataDirs::resolve(Path::new("."), Some(root.to_path_buf())),
            migration_problem: None,
            install_data_root: root.to_path_buf(),
            legacy_dirs: None,
        }
    }

    /// 启动入口测试同时指定受支持的旧数据根，不碰本机真实目录。
    #[cfg(test)]
    pub(crate) fn for_test_with_legacy(root: &Path, legacy_dirs: LegacyDirs) -> AppData {
        AppData {
            legacy_dirs: Some(legacy_dirs),
            ..Self::for_test(root)
        }
    }

    /// 卸载可能在这些 subscriptions 目录留下 pixiv 清理标记：当前根、迁移暂存、两个旧根。
    pub(crate) fn pixiv_cleanup_subscription_dirs(&self) -> Vec<PathBuf> {
        let mut dirs = vec![self.dirs.device().join("subscriptions")];
        let mut push = |dir: PathBuf| {
            if !dirs.contains(&dir) {
                dirs.push(dir);
            }
        };
        push(migration_staging_dir(&self.install_data_root).join("subscriptions"));
        if let Some(legacy) = &self.legacy_dirs {
            push(legacy.roaming.join("subscriptions"));
            push(legacy.local.join("subscriptions"));
        }
        dirs
    }
}

/// Serialize the single-instance handshake too: on Windows its mutex exists
/// briefly before the window that accepts forwarded arguments does.
pub fn startup() -> Result<(DataDirs, Option<std::fs::File>), String> {
    let exe = std::env::current_exe()
        .map_err(|e| ui_text::fill(Text::ExeNotFound, &[("error", &e.to_string())]))?;
    let exe_dir = exe.parent().unwrap_or(Path::new("."));
    let override_dir = std::env::var_os(DATA_DIR_ENV).map(PathBuf::from);
    // 开发构建（target\debug）不迁移：免得把本机正式安装的数据搬进开发目录。
    let migrate = override_dir.is_none() && !cfg!(debug_assertions);
    let dirs = DataDirs::resolve(exe_dir, override_dir);
    let guard = if migrate {
        Some(wait_for_startup(dirs.root(), Duration::from_secs(300))?)
    } else {
        None
    };
    Ok((dirs, guard))
}

fn wait_for_startup(root: &Path, timeout: Duration) -> Result<std::fs::File, String> {
    lock_startup(root, timeout).map_err(|error| match error {
        std::fs::TryLockError::WouldBlock => {
            std::io::Error::from(std::io::ErrorKind::TimedOut).to_string()
        }
        std::fs::TryLockError::Error(error) => unwritable(root, &error),
    })
}

/// Only the primary reaches this plugin. A failed migration can still select
/// the legacy directories for this run (ADR-0009).
pub fn prepare(dirs: DataDirs, migrate: bool) -> Result<AppData, String> {
    let install_data_root = dirs.root().to_path_buf();
    let legacy_dirs = legacy_dirs();
    let first_run =
        kinshoko_core::data_dirs::create_install_root(dirs.root(), legacy_dirs.as_ref())
            .map_err(|e| unwritable(dirs.root(), &e))?;
    probe_writable(dirs.root()).map_err(|e| unwritable(dirs.root(), &e))?;
    let mut data = AppData {
        first_run,
        dirs,
        migration_problem: None,
        install_data_root,
        legacy_dirs: legacy_dirs.clone(),
    };
    if !migrate {
        return Ok(data);
    }
    let Some(legacy) = legacy_dirs else {
        return Ok(data);
    };
    match migrate_legacy(data.dirs.root(), &legacy) {
        Ok(Migration::NotNeeded) => {}
        Ok(Migration::Migrated) => data.first_run = false,
        Err(e) if e.legacy_intact => {
            eprintln!(
                "把旧数据迁到 {} 失败，本次继续用旧位置：{e}",
                data.dirs.root().display()
            );
            data.first_run = false;
            data.dirs = DataDirs::legacy(&legacy);
            data.migration_problem = Some(e.to_string());
        }
        // 旧位置缺了东西：回到旧位置运行会在那里新建空的设置与登记表，停下来说明。
        Err(e) => {
            return Err(ui_text::fill(
                Text::DataMigrationFailed,
                &[
                    ("error", &e.source.to_string()),
                    ("staging", &e.staging.display().to_string()),
                ],
            ));
        }
    }
    Ok(data)
}

/// 本进程的数据目录。
pub fn app_data<R: Runtime>(app: &AppHandle<R>) -> &DataDirs {
    &app.state::<AppData>().inner().dirs
}

/// 首次启动迁移失败的原因（诊断信息用）。
pub fn migration_problem<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.state::<AppData>().migration_problem.clone()
}

/// 本进程每个窗口都要套上：同一个 WebView2 环境要求用户数据目录与启动参数一致，
/// 否则后建的窗口会因为环境冲突建不出来。
pub trait SharedWebview<R: Runtime> {
    fn shared_webview(self, app: &AppHandle<R>) -> Self;
}

impl<R: Runtime, M: Manager<R>> SharedWebview<R> for WebviewWindowBuilder<'_, R, M> {
    fn shared_webview(self, app: &AppHandle<R>) -> Self {
        self.data_directory(app_data(app).webview().to_path_buf())
            .additional_browser_args(crate::diagnostics::browser_args())
    }
}

/// 启动失败时给画师看的说明。数据根目录不可写时不悄悄换到别处（ADR-0009）。
fn unwritable(root: &Path, error: &std::io::Error) -> String {
    ui_text::fill(
        Text::DataDirUnwritable,
        &[
            ("root", &root.display().to_string()),
            ("error", &error.to_string()),
        ],
    )
}

/// 在数据根目录里建一个关闭即删的文件，确认能写。不留下任何东西，免得空目录被当成“已有数据”。
fn probe_writable(root: &Path) -> std::io::Result<()> {
    let probe = root.join(".kinshoko-write-test");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt as _;
        // GENERIC_WRITE | DELETE 与 FILE_FLAG_DELETE_ON_CLOSE：句柄关闭时系统删除文件。
        options.access_mode(0x4000_0000 | 0x0001_0000);
        options.custom_flags(0x0400_0000);
    }
    drop(options.open(&probe)?);
    if cfg!(windows) {
        Ok(())
    } else {
        std::fs::remove_file(&probe)
    }
}

/// 旧版本的两个数据目录：Tauri 的 `app_data_dir`／`app_config_dir`（Roaming）与
/// `app_local_data_dir`（Local）。按同样的规则从环境变量取。
fn legacy_dirs() -> Option<LegacyDirs> {
    if !cfg!(windows) {
        return None;
    }
    let roaming = std::env::var_os("APPDATA")?;
    let local = std::env::var_os("LOCALAPPDATA")?;
    Some(LegacyDirs {
        roaming: PathBuf::from(roaming).join(LEGACY_DIR_NAME),
        local: PathBuf::from(local).join(LEGACY_DIR_NAME),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{AppNotices, backup, forward_launch};
    use std::sync::Barrier;
    use tauri::test::{MockRuntime, mock_builder, mock_context, noop_assets};

    #[test]
    fn second_launch_waits_then_queues_files_before_waking_the_window() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        let guard = wait_for_startup(&root, Duration::ZERO).unwrap();
        let busy = Barrier::new(2);
        let args = std::thread::scope(|scope| {
            let second = scope.spawn(|| {
                let result = wait_for_startup(&root, Duration::ZERO);
                busy.wait();
                assert_eq!(
                    result.unwrap_err(),
                    std::io::Error::from(std::io::ErrorKind::TimedOut).to_string()
                );
                let _guard = wait_for_startup(&root, Duration::from_secs(5)).unwrap();
                ["kinshoko.exe", "--flag", "a.ksk", "ignored.png", "b.KSK"].map(String::from)
            });
            busy.wait();
            assert!(!root.exists());
            drop(guard);
            second.join().unwrap()
        });

        let app = mock_builder()
            .manage(backup::OpenedFiles::default())
            .manage(AppNotices::<MockRuntime>::new(vec![]))
            .build(mock_context(noop_assets()))
            .unwrap();
        let mut wakes = 0;
        forward_launch(app.handle(), &args, dir.path(), |app| {
            wakes += 1;
            assert_eq!(
                backup::take_opened_files(app.state()),
                ["a.ksk", "b.KSK"].map(|name| dir.path().join(name).to_str().unwrap().to_owned())
            );
        });
        forward_launch(app.handle(), &args[..1], dir.path(), |app| {
            wakes += 1;
            assert!(backup::take_opened_files(app.state()).is_empty());
        });
        assert_eq!(wakes, 2);
        assert!(!root.exists());
    }

    #[test]
    fn lock_open_failure_reports_the_path_without_probing_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("data");
        std::fs::create_dir(dir.path().join("data.lock")).unwrap();
        let message = wait_for_startup(&root, Duration::ZERO).unwrap_err();
        assert!(message.contains(&root.display().to_string()));
        assert!(!root.exists());
    }
}
