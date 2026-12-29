//! 应用壳：本设备登记的资料库，存放在应用数据目录的 `device.json`。
//!
//! 登记表只记录资料库在哪里，不保存任何整理结果，丢失后可以重新登记。

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::library::{LibraryInfo, SaveDestination};

const FILE: &str = "device.json";
const FORMAT: &str = "kinshoko.device";
const FORMAT_VERSION: u32 = 1;

/// 登记在本设备上的一个资料库。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RegisteredLibrary {
    pub id: String,
    pub name: String,
    #[ts(type = "string")]
    pub root: PathBuf,
}

/// 保存入口各记各的“上次亲手选的”（ADR-0016），不是跨入口的默认资料库。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct SaveMemory {
    pub import_destination: Option<SaveDestination>,
    #[ts(type = "string | null")]
    pub new_library_parent: Option<PathBuf>,
    /// 应用内浏览（#461）收进资料库时亲手选的。
    pub pixiv_destination: Option<SaveDestination>,
    /// 订阅设置里亲手选的“新订阅收进”（#461）：关注画师、打开榜单或收藏夹同步时就地订阅，收进它。
    pub subscription_destination: Option<SaveDestination>,
    /// 主窗口截图历史亲手「收藏到…」或换位置成功的目标（#149）。直存只读它，不写它。
    pub capture_destination: Option<SaveDestination>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    format: String,
    format_version: u32,
    libraries: Vec<RegisteredLibrary>,
    last_opened: Option<String>,
    #[serde(default)]
    save_memory: SaveMemory,
}

impl State {
    fn add_library(&mut self, info: &LibraryInfo) {
        let entry = RegisteredLibrary {
            id: info.id.clone(),
            name: info.name.clone(),
            root: info.root.clone(),
        };
        match self.libraries.iter_mut().find(|l| l.id == info.id) {
            Some(existing) => *existing = entry,
            None => self.libraries.push(entry),
        }
    }
}

/// 本设备的资料库登记表。
pub struct DeviceRegistry {
    path: Arc<Path>,
    state: Arc<State>,
    /// 改过几次（#313）：缩略图请求不拿登记表的锁，按它判断发布出去的工作区快照是否还对应
    /// 当前的登记。
    generation: Arc<AtomicU64>,
}

/// A cheap snapshot of the expected membership. The counter detects local changes;
/// reading the authoritative file also detects registrations made by another instance.
#[derive(Clone)]
pub(crate) struct RegistrationVersion {
    path: Arc<Path>,
    state: Arc<State>,
    generation: Arc<AtomicU64>,
    observed: u64,
}

impl RegistrationVersion {
    pub(crate) fn is_current(&self) -> std::io::Result<bool> {
        let stored = DeviceRegistry::read_state(&self.path)?;
        Ok(self.generation.load(Ordering::SeqCst) == self.observed
            && stored.libraries == self.state.libraries)
    }

    /// 取下时登记的资料库都还登记在原位置，上次打开的也没换。改名、恢复时另外登记一个、记下
    /// 保存位置都不算变：[`Self::is_current`] 会把它们算上，后台任务不该因此停下。读不出登记表时按变过算。
    pub(crate) fn same_locations(&self) -> bool {
        DeviceRegistry::read_state(&self.path).is_ok_and(|now| {
            now.last_opened == self.state.last_opened
                && self.state.libraries.iter().all(|was| {
                    now.libraries
                        .iter()
                        .any(|library| library.id == was.id && library.root == was.root)
                })
        })
    }
}

impl DeviceRegistry {
    /// 读取 `dir/device.json`；不存在时为空表。
    pub fn open(dir: &Path) -> std::io::Result<DeviceRegistry> {
        let path = dir.join(FILE);
        let state = Self::read_state(&path)?;
        Ok(DeviceRegistry {
            path: path.into(),
            state: Arc::new(state),
            generation: Arc::default(),
        })
    }

    fn read_state(path: &Path) -> std::io::Result<State> {
        match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(std::io::Error::other),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(State {
                format: FORMAT.into(),
                format_version: FORMAT_VERSION,
                ..State::default()
            }),
            Err(e) => Err(e),
        }
    }

    pub fn libraries(&self) -> &[RegisteredLibrary] {
        &self.state.libraries
    }

    /// 上次打开的资料库：只决定启动时后端先把可写句柄给谁，不给界面当依据（ADR-0016）。
    pub fn last_opened(&self) -> Option<&RegisteredLibrary> {
        let id = self.state.last_opened.as_ref()?;
        self.state.libraries.iter().find(|l| &l.id == id)
    }

    /// 登记资料库并记为上次打开。同一资料库（按身份）只登记一次，位置与名称随之更新。
    pub fn register(&mut self, info: &LibraryInfo) -> std::io::Result<()> {
        self.update(|state| {
            state.add_library(info);
            state.last_opened = Some(info.id.clone());
        })
    }

    /// 只登记，不记为上次打开（恢复出的资料库）。同一身份已登记时更新位置与名称。
    pub fn add(&mut self, info: &LibraryInfo) -> std::io::Result<()> {
        self.add_all(std::slice::from_ref(info))
    }

    /// 一次登记多个资料库，规则同 [`Self::add`]。只写一次盘：要么全部登记，要么一个也不登记（#888）。
    pub fn add_all(&mut self, infos: &[LibraryInfo]) -> std::io::Result<()> {
        if infos.is_empty() {
            return Ok(());
        }
        self.update(|state| {
            for info in infos {
                state.add_library(info);
            }
        })
    }

    /// 更新一条登记的名字（图库改名后）。不在登记表里时不做什么。
    pub fn rename(&mut self, id: &str, name: &str) -> std::io::Result<()> {
        self.update(|state| {
            if let Some(entry) = state.libraries.iter_mut().find(|l| l.id == id) {
                entry.name = name.to_owned();
            }
        })
    }

    /// 取消本设备的登记；资料库文件与整理结果仍保存在原位置。
    pub fn unregister(&mut self, id: &str) -> std::io::Result<()> {
        self.update(|state| {
            state.libraries.retain(|library| library.id != id);
            if state.last_opened.as_deref() == Some(id) {
                state.last_opened = None;
            }
            let memory = &mut state.save_memory;
            for remembered in [
                &mut memory.import_destination,
                &mut memory.pixiv_destination,
                &mut memory.subscription_destination,
                &mut memory.capture_destination,
            ] {
                if remembered
                    .as_ref()
                    .is_some_and(|destination| destination.library_id == id)
                {
                    *remembered = None;
                }
            }
        })
    }

    pub fn save_memory(&self) -> &SaveMemory {
        &self.state.save_memory
    }

    /// 导入对话框里亲手选定的保存目标。资料库已不在登记表里时（选定后被取消登记）不记。
    pub fn remember_import_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> std::io::Result<()> {
        self.remember_destination(destination, |memory| &mut memory.import_destination)
    }

    /// 应用内浏览收进资料库时亲手选定的保存目标（#461）。规则同导入。
    pub fn remember_pixiv_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> std::io::Result<()> {
        self.remember_destination(destination, |memory| &mut memory.pixiv_destination)
    }

    /// 订阅设置里亲手选的“新订阅收进”（#461）。规则同导入。
    pub fn remember_subscription_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> std::io::Result<()> {
        self.remember_destination(destination, |memory| &mut memory.subscription_destination)
    }

    /// 主窗口截图亲手收藏到的目标（#149）。只由已成功的收藏命令在事务尾写，规则同导入。
    pub fn remember_capture_destination(
        &mut self,
        destination: &SaveDestination,
    ) -> std::io::Result<()> {
        self.remember_destination(destination, |memory| &mut memory.capture_destination)
    }

    fn remember_destination(
        &mut self,
        destination: &SaveDestination,
        entry: impl FnOnce(&mut SaveMemory) -> &mut Option<SaveDestination>,
    ) -> std::io::Result<()> {
        self.update(|state| {
            if state
                .libraries
                .iter()
                .any(|l| l.id == destination.library_id)
            {
                *entry(&mut state.save_memory) = Some(destination.clone());
            }
        })
    }

    /// 亲手选定的新建资料库位置。
    pub fn remember_new_library_parent(&mut self, parent: &Path) -> std::io::Result<()> {
        self.update(|state| state.save_memory.new_library_parent = Some(parent.to_path_buf()))
    }

    /// The registered libraries this reader expects, including its local invalidation counter.
    pub(crate) fn version(&self) -> RegistrationVersion {
        RegistrationVersion {
            path: self.path.clone(),
            state: self.state.clone(),
            generation: self.generation.clone(),
            observed: self.generation.load(Ordering::SeqCst),
        }
    }

    /// Change only the location under the same file lock as the authoritative read.
    /// Keep the device's ordering, last opened library and saved destinations.
    pub(crate) fn repoint(
        &mut self,
        expected: &RegisteredLibrary,
        target: &Path,
    ) -> std::io::Result<bool> {
        let mut changed = false;
        self.update(|state| {
            if let Some(entry) = state.libraries.iter_mut().find(|l| **l == *expected) {
                target.clone_into(&mut entry.root);
                changed = true;
            }
        })?;
        Ok(changed)
    }

    fn update(&mut self, edit: impl FnOnce(&mut State)) -> std::io::Result<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        // Renaming device.json changes its file identity. Keep the lock on a stable
        // sibling, held from the authoritative read through the atomic replacement.
        let writer = std::fs::File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.path.with_extension("json.lock"))?;
        writer.lock()?;
        let stored = Self::read_state(&self.path)?;
        let mut next = stored.clone();
        edit(&mut next);
        if next != stored {
            // Invalidate before the replacement. Failed writes may cause an extra refresh.
            self.generation.fetch_add(1, Ordering::SeqCst);
            crate::atomic_file::replace_json(&self.path, &next)?;
        }
        self.state = Arc::new(next);
        Ok(())
    }
}
