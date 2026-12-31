//! Library 的备份子接口（#69，#42“模块与接口”）：依赖清单（文件、大小、哈希）、原文件租约
//! （持有期间禁止清理）、快照到目录、从目录恢复（新的资料库身份，记录恢复来源）。
//!
//! Backup 只经这里接触资料库的存储：依赖清单里的 `key` 对它是不透明的，原文件放在资料库目录的
//! 哪里只有这里知道。这些入口按位置与身份工作，资料库是否是活动资料库都可以用（WAL 下只读
//! 与写入并发）。

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ts_rs::TS;

use super::{DB_FILE, Error, Library, LibraryInfo, ORIGINALS_DIR, STAGING_DIR, store};

mod curation;
mod snapshot;
use curation::curation;
pub(crate) use snapshot::SnapshotError;

/// 依赖清单里的一个原文件。`key` 只在资料库内部有意义，备份原样记下、恢复时原样交回。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalFile {
    pub key: String,
    pub sha256: String,
    pub size: u64,
}

/// 原文件及它此刻在磁盘上的位置（只读，供复制）。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dependency {
    pub file: OriginalFile,
    pub source: PathBuf,
}

/// 资料库的依赖清单：数据库大小与引用的全部原文件（含回收站里的图）。容量估计用。
#[derive(Debug, Clone)]
pub struct LibraryDependencies {
    pub library: LibraryInfo,
    pub database_size: u64,
    pub originals: Vec<Dependency>,
}

/// 一张表整理信息的摘要：恢复后按同样的列重算，核对逐行一致。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDigest {
    pub table: String,
    pub columns: Vec<String>,
    pub rows: u64,
    pub sha256: String,
}

/// 快照到目录的结果。持有期间这个资料库的原文件不会被清理（原文件租约），复制完原文件再放下。
pub struct LibrarySnapshot {
    pub library: LibraryInfo,
    /// 目录里的数据库快照（SQLite Online Backup）。
    pub database: PathBuf,
    /// 快照引用的原文件；按快照，不按快照之后的变化。
    pub originals: Vec<Dependency>,
    /// 快照的整理信息摘要（资料库身份与恢复来源除外）。
    pub curation: Vec<TableDigest>,
    _lease: OriginalsLease,
}

impl LibrarySnapshot {
    /// Complete this private snapshot with current pure app definitions. The source stays read-only.
    pub(crate) fn apply_content_definitions(
        &mut self,
        catalog: &crate::tag_catalog::CatalogInspection,
    ) -> Result<(), Error> {
        let mut conn = Connection::open(store::sqlite_path(&self.database)?)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        let tx = conn.transaction()?;
        super::tag_definitions::seed(&tx)?;
        tx.commit()?;
        let dependencies = super::tag_definitions::read(&conn)?;
        let local_ids = dependencies
            .iter()
            .map(|binding| binding.local_tag_id.clone())
            .collect::<std::collections::BTreeSet<_>>();
        let mut bindings = catalog
            .content_bindings(&self.library.id, dependencies)
            .map_err(Error::tag_definitions)?;
        // A mapping can outlive a tag deleted before the fixed database snapshot.
        bindings.retain(|binding| local_ids.contains(&binding.local_tag_id));
        super::tag_definitions::publish(&mut conn, &bindings)?;
        // These legacy rows are program settings since #78. A new library identity must not
        // make their migration replay during a later content-only registration.
        clear_legacy_application_settings(&conn)?;
        self.curation = curation(&conn, None)?;
        Ok(())
    }
}

/// 这个资料库是从哪个备份恢复出来的。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoreProvenance {
    pub old_library_id: String,
    pub backup_id: String,
    #[ts(type = "number")]
    pub restored_at: i64,
}

/// 恢复后对一个资料库的往返检查结果。
#[derive(Debug, Default)]
pub struct LibraryCheck {
    /// 核对过哈希的原文件数。
    pub originals_checked: u32,
    /// 缺失或内容不符的原文件。
    pub original_problems: Vec<OriginalCheckProblem>,
    /// 与快照不一致的整理信息（表）。
    pub curation_problems: Vec<TableCheckProblem>,
    /// Content tables actually compared; legacy program settings are excluded.
    pub curation_checked: u32,
}

#[derive(Debug)]
pub enum OriginalCheckProblem {
    Missing(String),
    Mismatch(String),
    Unreadable { file: String, error: std::io::Error },
    Count { snapshot: u64, restored: u64 },
}

// 不上界面：用于恢复检查的诊断原文，界面使用 ErrorKind
impl std::fmt::Display for OriginalCheckProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Missing(file) => write!(f, "缺少原图 {file}"),
            Self::Mismatch(file) => write!(f, "原图内容不符 {file}"),
            Self::Unreadable { file, error } => write!(f, "读不到原图 {file}：{error}"),
            Self::Count { snapshot, restored } => {
                write!(f, "原图数量不符：快照 {snapshot} 张，恢复后 {restored} 张")
            }
        }
    }
}

#[derive(Debug)]
pub struct TableCheckProblem {
    pub(crate) table: String,
    pub(crate) snapshot: u64,
    pub(crate) restored: u64,
    pub(crate) same_content: bool,
}

// 不上界面：用于恢复检查的诊断原文，界面使用 ErrorKind
impl std::fmt::Display for TableCheckProblem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "表 {}：快照 {} 行，恢复后 {} 行，内容{}",
            self.table,
            self.snapshot,
            self.restored,
            if self.same_content {
                "一致"
            } else {
                "不一致"
            }
        )
    }
}

/// 原文件租约：持有期间不清除该资料库的原文件——永久删除（#67）照常删掉记录，原文件留在待清除
/// 表里，租约放下后的下一次永久删除或打开资料库时再清。进程内按资料库身份登记，
/// 跨进程用同一把文件锁让备份持有共享锁，撤回原件时持有独占锁。
pub struct OriginalsLease {
    library_id: String,
    _shared: std::fs::File,
}

const ORIGINALS_LOCK: &str = ".originals.lock";

/// A cleaner already holds the publication lock. Never wait for a backup
/// while holding it: leave the debt for the next cleanup instead.
pub(super) fn try_cleanup(root: &Path, library_id: &str) -> Result<Option<std::fs::File>, Error> {
    if leased(library_id) {
        return Ok(None);
    }
    let file = super::import::lock_file(root, ORIGINALS_LOCK)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(e)) => Err(e.into()),
    }
}

fn leases() -> &'static Mutex<HashMap<String, usize>> {
    static LEASES: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
    LEASES.get_or_init(Mutex::default)
}

impl OriginalsLease {
    fn take(root: &Path, library_id: &str) -> Result<OriginalsLease, Error> {
        // 换位置正在发布（#149）：等它做完再复制，快照里不会只有一半。
        crate::capture_move::barrier::settle(library_id);
        let shared = match std::fs::File::open(root.join(ORIGINALS_LOCK)) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                super::import::lock_file(root, ORIGINALS_LOCK)?
            }
            Err(e) => return Err(e.into()),
        };
        shared.lock_shared()?;
        *leases()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(library_id.to_owned())
            .or_default() += 1;
        Ok(OriginalsLease {
            library_id: library_id.to_owned(),
            _shared: shared,
        })
    }
}

impl Drop for OriginalsLease {
    fn drop(&mut self) {
        let mut map = leases().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = map.get_mut(&self.library_id) {
            *n -= 1;
            if *n == 0 {
                map.remove(&self.library_id);
            }
        }
    }
}

/// 资料库 `library_id` 的原文件此刻有租约：永久删除的清除步骤（[`super::permanent_delete`]）据此暂缓。
pub(super) fn leased(library_id: &str) -> bool {
    leases()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains_key(library_id)
}

fn restore_provenance(conn: &Connection) -> Result<Vec<RestoreProvenance>, Error> {
    let mut stmt = conn.prepare(
        "SELECT old_library_id, backup_id, restored_at FROM restore_provenance
         ORDER BY restored_at, rowid",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(RestoreProvenance {
            old_library_id: r.get(0)?,
            backup_id: r.get(1)?,
            restored_at: r.get(2)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

impl Library {
    /// 有备份正在复制这个资料库的原文件（原文件租约）。持有期间不得清理原文件。
    pub fn originals_leased(&self) -> bool {
        leased(&self.inner.info.id)
    }

    /// 这个资料库的恢复来源，先恢复的在前；不是恢复出来的库为空。
    pub fn restore_provenance(&self) -> Result<Vec<RestoreProvenance>, Error> {
        restore_provenance(&self.inner.readers.get())
    }

    /// 位置 `root` 上的资料库的恢复来源（只读，不升级、不对账）；旧库没有这张表时为空。
    pub fn restore_provenance_at(
        root: &Path,
        expected_id: &str,
    ) -> Result<Vec<RestoreProvenance>, Error> {
        let (_, conn) = checked_connection(root, expected_id)?;
        let present: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='restore_provenance')",
            [],
            |r| r.get(0),
        )?;
        if !present {
            return Ok(Vec::new());
        }
        restore_provenance(&conn)
    }

    /// 依赖清单（只读，不升级、不对账）：数据库大小与引用的全部原文件。
    pub fn dependencies_at(root: &Path, expected_id: &str) -> Result<LibraryDependencies, Error> {
        let (library, conn) = checked_connection(root, expected_id)?;
        let db = root.join(DB_FILE);
        Ok(LibraryDependencies {
            database_size: std::fs::metadata(&db)?.len(),
            originals: originals(&conn, &library.root)?,
            library,
        })
    }

    pub(crate) fn snapshot_tag_definitions(
        database: &Path,
    ) -> Result<Vec<crate::portable_tags::PortableTagDefinition>, Error> {
        let conn = store::inspect_db(database)?;
        let present: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='tag_definition_dependency')", [], |r| r.get(0))?;
        if !present {
            return Ok(Vec::new());
        } // Backups made before portable dependencies remain compatible.
        Ok(super::tag_definitions::read(&conn)?
            .into_iter()
            .map(|binding| binding.definition)
            .collect())
    }

    /// 从快照恢复出一个新的资料库：放在 `root`（不存在或空文件夹），新的资料库身份、名称 `name`，
    /// 参考图身份不变，记下恢复来源。原文件由 `fetch(文件, 目标位置)` 写到资料库指定的位置，
    /// 写好后在这里核对哈希；`fetch` 给出 `InvalidData` 是内容与记下的大小不符。失败时删掉已写的部分。
    pub fn restore_at(
        database: &Path,
        root: &Path,
        name: &str,
        provenance: &RestoreProvenance,
        fetch: &mut dyn FnMut(&OriginalFile, &Path) -> std::io::Result<()>,
    ) -> Result<LibraryInfo, Error> {
        let name = name.trim();
        if name.is_empty() {
            return Err(Error::InvalidName);
        }
        if root.exists() && std::fs::read_dir(root)?.next().is_some() {
            return Err(Error::NotEmpty(root.to_path_buf()));
        }
        let result = (|| {
            std::fs::create_dir_all(root.join(ORIGINALS_DIR))?;
            std::fs::create_dir_all(root.join(STAGING_DIR))?;
            std::fs::copy(database, root.join(DB_FILE))?;
            let mut conn = store::open_db(&root.join(DB_FILE))?;
            for dep in originals(&conn, root)? {
                if let Some(dir) = dep.source.parent() {
                    std::fs::create_dir_all(dir)?;
                }
                let mismatch = || Error::RestoredOriginalMismatch(dep.file.key.clone());
                match fetch(&dep.file, &dep.source) {
                    Err(e) if e.kind() == std::io::ErrorKind::InvalidData => return Err(mismatch()),
                    fetched => fetched?,
                }
                if hash_file(&dep.source)? != dep.file.sha256 {
                    return Err(mismatch());
                }
            }
            // Old content snapshots can still contain the former per-library settings.
            // Restoring content must not give them a new migration identity in the target app.
            clear_legacy_application_settings(&conn)?;
            let tx = conn.transaction()?;
            tx.execute(
                "UPDATE library SET id = ?1, name = ?2",
                params![uuid::Uuid::new_v4().simple().to_string(), name],
            )?;
            // 换位置的准备行属于原设备上那次移动的日志：恢复出的是另一个资料库，留着会一直挡住
            // 那张图的编辑与同内容导入（#149）。
            tx.execute("DELETE FROM capture_move", [])?;
            tx.execute(
                "INSERT INTO restore_provenance (old_library_id, backup_id, restored_at)
                 VALUES (?1, ?2, ?3)",
                params![
                    provenance.old_library_id,
                    provenance.backup_id,
                    provenance.restored_at
                ],
            )?;
            tx.commit()?;
            // The caller can immediately rename or roll back this directory. Opening
            // a live Library would leave inventory and thumbnail workers racing it.
            super::recovery::reconcile(&mut conn, root)?;
            drop(conn);
            Library::inspect(root)
        })();
        if result.is_err() {
            let _ = std::fs::remove_dir_all(root);
        }
        result
    }

    /// 恢复后的往返检查：每个原文件都在、哈希与记录一致；整理信息按快照的表与列逐行一致。
    pub fn check_restored(
        root: &Path,
        expected_id: &str,
        expected: &[OriginalFile],
        curation_expected: &[TableDigest],
    ) -> Result<LibraryCheck, Error> {
        let (info, conn) = checked_connection(root, expected_id)?;
        let mut check = LibraryCheck::default();
        let present: HashMap<String, Dependency> = originals(&conn, &info.root)?
            .into_iter()
            .map(|d| (d.file.key.clone(), d))
            .collect();
        for file in expected {
            check.originals_checked += 1;
            match present.get(&file.key) {
                None => check
                    .original_problems
                    .push(OriginalCheckProblem::Missing(file.key.clone())),
                Some(dep) => match hash_file(&dep.source) {
                    Ok(sha) if sha == file.sha256 && dep.file.sha256 == file.sha256 => {}
                    Ok(_) => check
                        .original_problems
                        .push(OriginalCheckProblem::Mismatch(file.key.clone())),
                    Err(error) => check
                        .original_problems
                        .push(OriginalCheckProblem::Unreadable {
                            file: file.key.clone(),
                            error,
                        }),
                },
            }
        }
        if present.len() != expected.len() {
            check.original_problems.push(OriginalCheckProblem::Count {
                snapshot: expected.len() as u64,
                restored: present.len() as u64,
            });
        }
        let content_expected = curation::content(curation_expected);
        check.curation_checked = content_expected.len() as u32;
        let actual = curation(&conn, Some(&content_expected))?;
        for (want, got) in content_expected.iter().zip(&actual) {
            if want != got {
                check.curation_problems.push(TableCheckProblem {
                    table: want.table.clone(),
                    snapshot: want.rows,
                    restored: got.rows,
                    same_content: want.sha256 == got.sha256,
                });
            }
        }
        Ok(check)
    }
}

fn clear_legacy_application_settings(conn: &Connection) -> Result<(), Error> {
    conn.execute_batch("BEGIN IMMEDIATE; DELETE FROM tag_group_member; DELETE FROM tag_group; DELETE FROM personal_approx; COMMIT;")?;
    Ok(())
}

fn checked_connection(root: &Path, expected_id: &str) -> Result<(LibraryInfo, Connection), Error> {
    let (info, conn) = Library::inspect_connection(root)?;
    if info.id != expected_id {
        return Err(Error::NotALibrary(root.to_path_buf()));
    }
    Ok((info, conn))
}

fn originals(conn: &Connection, root: &Path) -> Result<Vec<Dependency>, Error> {
    let mut stmt = conn.prepare("SELECT rel_path, sha256, size FROM image ORDER BY seq")?;
    let rows = stmt.query_map([], |r| {
        let key: String = r.get(0)?;
        Ok(Dependency {
            source: root.join(&key),
            file: OriginalFile {
                key,
                sha256: r.get(1)?,
                size: r.get::<_, i64>(2)?.max(0) as u64,
            },
        })
    })?;
    let mut dependencies = Vec::new();
    for row in rows {
        let dep = row?;
        if !snapshot_key(&dep.file.key) {
            return Err(Error::NotALibrary(root.to_owned()));
        }
        dependencies.push(dep);
    }
    Ok(dependencies)
}

/// 备份里读出的位置只能落在资料库目录里。
fn snapshot_key(key: &str) -> bool {
    // Snapshot callers can also supply a single file at the library root.
    // Keep database files, private locks and managed directories off limits.
    if key.contains('/') {
        return safe_key(key);
    }
    safe_component(key)
        && !key.starts_with('.')
        && !key.eq_ignore_ascii_case(ORIGINALS_DIR)
        && !key.eq_ignore_ascii_case(super::CACHE_DIR)
        && !key.to_ascii_lowercase().starts_with("library.")
}

pub(super) fn safe_key(key: &str) -> bool {
    let Some((ORIGINALS_DIR, relative)) = key.split_once('/') else {
        return false;
    };
    relative.split('/').all(safe_component)
}

pub(super) fn safe_component(part: &str) -> bool {
    if part.is_empty()
        || part.ends_with(['.', ' '])
        || part
            .chars()
            .any(|c| c.is_control() || r#"\:<>"|?*"#.contains(c))
    {
        return false;
    }
    let stem = part
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end_matches(' ');
    if ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"]
        .iter()
        .any(|name| stem.eq_ignore_ascii_case(name))
    {
        return false;
    }
    !stem.get(..3).is_some_and(|prefix| {
        (prefix.eq_ignore_ascii_case("COM") || prefix.eq_ignore_ascii_case("LPT"))
            && (matches!(&stem.as_bytes()[3..], [b'0'..=b'9'])
                || matches!(&stem[3..], "¹" | "²" | "³"))
    })
}

pub(crate) fn hash_file(path: &Path) -> std::io::Result<String> {
    hash_open_file(&mut std::fs::File::open(path)?)
}

pub(super) fn hash_open_file(file: &mut std::fs::File) -> std::io::Result<String> {
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) enum CopyError {
    Read(std::io::Error),
    Write(std::io::Error),
}

/// 把 `source` 复制到 `target`，边复制边算哈希并落盘；返回写入内容的哈希。备份复制原文件用。
pub(crate) fn copy_hashed(source: &Path, target: &Path) -> Result<String, CopyError> {
    let mut from = std::fs::File::open(source).map_err(CopyError::Read)?;
    let mut to = std::fs::File::create(target).map_err(CopyError::Write)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        let n = from.read(&mut buf).map_err(CopyError::Read)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        to.write_all(&buf[..n]).map_err(CopyError::Write)?;
    }
    to.sync_all().map_err(CopyError::Write)?;
    Ok(hex(&hasher.finalize()))
}

#[cfg(test)]
mod restore_tests {
    use super::*;

    #[test]
    fn staged_restore_does_not_launch_background_inventory() {
        use crate::library::recovery::SCANS_STARTED;
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.sqlite");
        drop(store::create_db(&source, "source").unwrap());
        let stage = dir.path().join("stage");
        let before = SCANS_STARTED.get();
        let info = Library::restore_at(
            &source,
            &stage,
            "restored",
            &RestoreProvenance {
                old_library_id: "old".into(),
                backup_id: "backup".into(),
                restored_at: 1,
            },
            &mut |_, _| unreachable!(),
        )
        .unwrap();
        assert_eq!(SCANS_STARTED.get(), before);
        assert_eq!(info.name, "restored");
        std::fs::remove_dir_all(stage).unwrap();
    }

    #[test]
    fn backup_keys_are_portable_original_paths() {
        assert!(snapshot_key("a"));
        assert!(snapshot_key("file.png"));
        assert!(!safe_key("a"));
        assert!(snapshot_key("originals/ab/file.png"));
        for key in [
            "library.sqlite",
            "LIBRARY.SQLITE-wal",
            ".import.lock",
            "CACHE",
            "other/file.png",
            "NUL",
            "../a",
            "originals",
            "originals/../library.sqlite",
            r"originals/..\file",
            "originals/a:stream",
            "originals/a.",
            "originals/nul.png",
            "originals/COM1.txt",
            "originals/LPT².png",
            "originals/con .jpg",
            "originals//file",
            "originals/file ",
        ] {
            assert!(!snapshot_key(key), "{key}");
        }
    }
}
