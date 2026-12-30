//! A move publishes a verified copy. The original remains an independent fallback.
//! The expensive part holds neither the device registry nor the workspace lock.

use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use rusqlite::Connection;
use tempfile::TempDir;

use super::{DeviceLibraries, DeviceLibraryError};
use crate::library::{
    CopyError, DB_FILE, Dependency, Error, ORIGINALS_DIR, STAGING_DIR, copy_hashed, hash_file,
    sqlite_path,
};
use crate::written_names::{chosen_library_dir, library_dir_name};
use crate::{Library, RegisteredLibrary};

#[derive(Debug)]
pub enum LibraryMoveError {
    Busy,
    Target,
    Occupied,
    NotSwitched(std::io::Error),
    Name,
    Changed,
    Verification,
    Cancelled,
    NoSpace { missing: u64 },
    Library(Error),
}

use LibraryMoveError as Failure;

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Library(error) => error.fmt(f),
            other => write!(f, "library move: {other:?}"),
        }
    }
}

impl std::error::Error for Failure {}

impl From<Failure> for DeviceLibraryError {
    fn from(error: Failure) -> Self {
        Self::Move(error)
    }
}

impl From<std::io::Error> for Failure {
    fn from(error: std::io::Error) -> Self {
        Self::Library(error.into())
    }
}

impl From<rusqlite::Error> for Failure {
    fn from(error: rusqlite::Error) -> Self {
        Self::Library(error.into())
    }
}

pub struct LibraryMove {
    source: RegisteredLibrary,
    registry: crate::device::RegistrationVersion,
    parent: PathBuf,
    folder: String,
}

pub struct StagedMove {
    plan: LibraryMove,
    copy: TempDir,
    observer: Connection,
    version: i64,
}

impl DeviceLibraries {
    pub fn plan_move(
        &mut self,
        expected: &RegisteredLibrary,
        parent: &Path,
        folder: &str,
    ) -> Result<LibraryMove, DeviceLibraryError> {
        self.check_move(expected)?;
        if folder.is_empty()
            || library_dir_name(folder) != folder
            || chosen_library_dir(folder) != folder
        {
            return Err(Failure::Name.into());
        }
        Ok(LibraryMove {
            source: expected.clone(),
            registry: self.registration_version(),
            parent: parent.to_path_buf(),
            folder: folder.to_owned(),
        })
    }

    fn check_move(&mut self, source: &RegisteredLibrary) -> Result<(), DeviceLibraryError> {
        if !self.libraries().contains(source) {
            return Err(DeviceLibraryError::StaleLibrary);
        }
        for task in self.tasks.values_mut().filter(|t| t.belongs_to(&source.id)) {
            task.check_dismissible().map_err(|_| Failure::Busy)?;
        }
        let current = self.current.as_ref().filter(|l| l.info().id == source.id);
        let writer = self.writers.get(&source.id);
        let handles = current.into_iter().chain(writer);
        for library in handles.clone() {
            let held = handles.clone().filter(|l| Arc::ptr_eq(l, library)).count();
            if Arc::strong_count(library) > held {
                return Err(Failure::Busy.into());
            }
        }
        Ok(())
    }

    /// A data_version belongs to one connection. Take the SQLite write lock on that
    /// same connection before checking it so a concurrent edit can never be lost.
    pub fn commit_move(
        &mut self,
        staged: StagedMove,
    ) -> Result<RegisteredLibrary, DeviceLibraryError> {
        let StagedMove {
            plan,
            copy,
            observer,
            version,
        } = staged;
        let source = &plan.source;
        observer
            .execute_batch("BEGIN IMMEDIATE")
            .map_err(Failure::from)?;
        if data_version(&observer)? != version {
            return Err(Failure::Changed.into());
        }
        self.check_move(source)?;
        if !plan.registry.is_current()? {
            return Err(DeviceLibraryError::StaleLibrary);
        }
        Self::inspect(&source.root, Some(&source.id))?;
        let parent = plan.checked_parent()?;
        if copy.path().parent() != Some(parent.as_path()) {
            return Err(Failure::Target.into());
        }
        Self::inspect(copy.path(), Some(&source.id))?;
        let root = plan.parent.join(&plan.folder);
        fs::rename(copy.path(), parent.join(&plan.folder)).map_err(Failure::from)?;
        let _ = copy.keep();
        // Never remove the published folder, even if another process has already
        // changed its contents. A failed registry update leaves the original selected.
        if !self
            .device
            .repoint(source, &root)
            .map_err(Failure::NotSwitched)?
        {
            return Err(Failure::NotSwitched(std::io::Error::other("registration changed")).into());
        }
        self.close_import_preview(None);
        if let Some(writer) = self.writers.remove(&source.id) {
            writer.revoke_save_destination();
        }
        if let Some(current) = self.current.take_if(|l| l.info().id == source.id) {
            current.revoke_save_destination();
        }
        self.finished.advance();
        Ok(RegisteredLibrary {
            root,
            ..source.clone()
        })
    }
}

impl LibraryMove {
    /// Require a fresh sibling on the chosen volume. Never merge, overwrite or
    /// create a library inside another library, including via a directory link.
    fn checked_parent(&self) -> Result<PathBuf, Failure> {
        if !self.parent.is_absolute() || !self.parent.is_dir() {
            return Err(Failure::Target);
        }
        let parent = self.parent.canonicalize()?;
        for dir in parent.ancestors() {
            if dir.join(DB_FILE).try_exists()? {
                return Err(Failure::Target);
            }
        }
        match fs::symlink_metadata(parent.join(&self.folder)) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(parent),
            Ok(_) => Err(Failure::Occupied),
            Err(e) => Err(e.into()),
        }
    }

    pub fn stage(
        self,
        free_bytes: Option<u64>,
        mut progress: impl FnMut(u64, u64) -> bool,
    ) -> Result<StagedMove, DeviceLibraryError> {
        let parent = self.checked_parent()?;
        let source = &self.source;
        DeviceLibraries::inspect(&source.root, Some(&source.id))?;
        let copy = tempfile::Builder::new()
            .prefix(".kinshoko-moving-")
            .tempdir_in(parent)
            .map_err(Failure::from)?;
        let (observer, version) = copy_library(source, copy.path(), free_bytes, &mut progress)?;
        Ok(StagedMove {
            plan: self,
            copy,
            observer,
            version,
        })
    }
}

fn data_version(conn: &Connection) -> Result<i64, Failure> {
    Ok(conn.query_row("PRAGMA data_version", [], |row| row.get(0))?)
}

fn copy_library(
    entry: &RegisteredLibrary,
    into: &Path,
    free: Option<u64>,
    progress: &mut impl FnMut(u64, u64) -> bool,
) -> Result<(Connection, i64), Failure> {
    let source_db = entry.root.join(DB_FILE);
    check_entry(&source_db, false)?;
    let observer = crate::sqlite::open_existing(sqlite_path(&source_db)?)?;
    let version = data_version(&observer)?;
    let snapshot = Library::snapshot_at(&entry.root, &entry.id, into).map_err(Failure::Library)?;
    let database = crate::sqlite::read_only(sqlite_path(&snapshot.database)?)?;
    if database.query_row(
        "SELECT EXISTS (SELECT 1 FROM import_pending) OR EXISTS (SELECT 1 FROM original_removal)
         OR EXISTS (SELECT 1 FROM capture_move WHERE phase <> 'applied')",
        [],
        |row| row.get::<_, bool>(0),
    )? {
        return Err(Failure::Busy);
    }
    drop(database);
    if !crate::sqlite::quick_check_copy(sqlite_path(&snapshot.database)?)? {
        return Err(Failure::Verification);
    }
    let mut done = fs::metadata(&snapshot.database)?.len();
    let total = snapshot
        .originals
        .iter()
        .fold(done, |n, dep| n.saturating_add(dep.file.size));
    if let Some(bytes) = free.filter(|b| *b < total) {
        return Err(Failure::NoSpace {
            missing: total - bytes,
        });
    }
    fs::create_dir(into.join(ORIGINALS_DIR))?;
    fs::create_dir(into.join(STAGING_DIR))?;
    if !progress(done, total) {
        return Err(Failure::Cancelled);
    }
    for dep in &snapshot.originals {
        copy_original(dep, into)?;
        done = done.saturating_add(dep.file.size);
        if !progress(done, total) {
            return Err(Failure::Cancelled);
        }
    }
    Ok((observer, version))
}

fn copy_original(dep: &Dependency, into: &Path) -> Result<(), Failure> {
    let file = &dep.file;
    let hash = &file.sha256;
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(Failure::Verification);
    }
    let prefix = format!("{ORIGINALS_DIR}/{}/{hash}.", &hash[..2]);
    if !file
        .key
        .strip_prefix(&prefix)
        .is_some_and(|ext| !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
    {
        return Err(Failure::Verification);
    }
    // A valid relative key can still leave the library through a junction.
    for dir in dep.source.ancestors().skip(1).take(2) {
        check_entry(dir, true)?;
    }
    check_entry(&dep.source, false)?;
    let target = into.join(&file.key);
    let bucket = into.join(ORIGINALS_DIR).join(&hash[..2]);
    fs::create_dir_all(&bucket)?;
    check_entry(&bucket, true)?;
    if fs::symlink_metadata(&target).is_ok() {
        return Err(Failure::Verification);
    }
    let copied = copy_hashed(&dep.source, &target).map_err(|e| match e {
        CopyError::Read(_) => Failure::Verification,
        CopyError::Write(error) => Failure::from(error),
    })?;
    if copied != *hash || fs::metadata(&target)?.len() != file.size || hash_file(&target)? != *hash
    {
        return Err(Failure::Verification);
    }
    Ok(())
}

fn check_entry(path: &Path, directory: bool) -> Result<(), Failure> {
    let meta = fs::symlink_metadata(path).map_err(|_| Failure::Verification)?;
    if !(if directory {
        meta.is_dir()
    } else {
        meta.is_file()
    }) {
        return Err(Failure::Verification);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(Failure::Verification);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_requires_the_registration_version_from_planning() {
        let dir = tempfile::tempdir().unwrap();
        let mut device = DeviceLibraries::open(dir.path()).unwrap();
        let add = |device: &mut DeviceLibraries, name: &str| {
            let library = Library::create(&dir.path().join(name), name).unwrap();
            device.add_registration(&library.info().root).unwrap()
        };
        let source = add(&mut device, "source");
        let staged = device
            .plan_move(&source, dir.path(), "copy")
            .unwrap()
            .stage(None, |_, _| true)
            .unwrap();
        add(&mut device, "other");
        assert!(matches!(
            device.commit_move(staged),
            Err(DeviceLibraryError::StaleLibrary)
        ));
        assert!(!dir.path().join("copy").exists());
        assert!(source.root.exists());
    }
}
