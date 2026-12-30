//! A digest proves content, not ownership. Bind the intent to the staged
//! file before publication, and check the object actually moved before unlink.
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use super::{Error, Pending, STAGING_DIR};

fn identity(file: &File) -> io::Result<Option<String>> {
    let meta = file.metadata()?;
    #[cfg(unix)]
    let (volume, index) = {
        use std::os::unix::fs::MetadataExt;
        (meta.dev(), meta.ino())
    };
    #[cfg(windows)]
    let (volume, index) = {
        let info = winapi_util::file::information(file)?;
        (info.volume_serial_number(), info.file_index())
    };
    #[cfg(not(any(unix, windows)))]
    let (volume, index) = (0_u64, 0_u64);
    // Inodes can be recycled; a rewrite in place can also leave the ID intact.
    let time = |value: io::Result<std::time::SystemTime>| {
        value
            .ok()?
            .duration_since(std::time::UNIX_EPOCH)
            .ok()
            .map(|t| t.as_nanos())
    };
    let (Some(created), Some(modified)) = (time(meta.created()), time(meta.modified())) else {
        return Ok(None);
    };
    Ok((meta.is_file() && index != 0)
        .then(|| format!("{volume:x}-{index:x}-{created:x}-{modified:x}")))
}

pub(in crate::library) fn bind(root: &Path, pending: &mut Pending) -> io::Result<()> {
    // The writer handle is closed first so Windows has finalized the last-write time.
    if let Some(stamp) = identity(&File::open(root.join(&pending.staging_path))?)? {
        pending.id.push(':');
        pending.id.push_str(&stamp);
    }
    Ok(())
}

pub(super) fn owner(id: &str) -> Option<&str> {
    id.split_once(':').map(|(_, stamp)| stamp)
}

pub(in crate::library) fn proof(root: &Path, rel: &str) -> PathBuf {
    root.join(STAGING_DIR)
        .join(format!(".owner-{:x}", Sha256::digest(rel.as_bytes())))
}

// original_removal has no intent id. Persist its proof before the transaction
// under the same publication lock. A rolled-back proof is swept like a stage.
fn remember(root: &Path, rel: &str, stamp: Option<&str>) -> io::Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(root.join(STAGING_DIR))?;
    file.write_all(stamp.unwrap_or_default().as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(proof(root, rel)).map_err(|e| e.error)?;
    Ok(())
}

pub(in crate::library) fn remember_image(
    conn: &Connection,
    root: &Path,
    id: &str,
) -> Result<(), Error> {
    let rel: Option<String> = conn
        .query_row("SELECT rel_path FROM image WHERE id=?1", [id], |r| r.get(0))
        .optional()?;
    if let Some(rel) = rel {
        remember_path(root, &rel)?;
    }
    Ok(())
}

pub(in crate::library) fn remember_path(root: &Path, rel: &str) -> io::Result<()> {
    let stamp = identity_at(&root.join(rel))?;
    remember(root, rel, stamp.as_deref())
}

fn identity_at(path: &Path) -> io::Result<Option<String>> {
    match File::open(path) {
        Ok(file) => identity(&file),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Multiple stages can register before any of them publishes. Only the
/// stage whose file actually won the public name can transfer its proof.
pub(super) fn defer(root: &Path, pending: &Pending) -> io::Result<bool> {
    let Some(stamp) = owner(&pending.id) else {
        return Ok(false);
    };
    let target = root.join(&pending.rel_path);
    if !detached(&target, stamp).try_exists()? && identity_at(&target)?.as_deref() != Some(stamp) {
        return Ok(false);
    }
    remember(root, &pending.rel_path, Some(stamp))?;
    Ok(true)
}

pub(in crate::library) fn removal(root: &Path, rel: &str) -> io::Result<Option<String>> {
    match fs::read_to_string(proof(root, rel)) {
        Ok(stamp) => Ok((!stamp.is_empty()).then_some(stamp)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn matches(path: &Path, stamp: &str, sha: &str, size: Option<i64>) -> io::Result<bool> {
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || size.is_some_and(|size| meta.len() != size as u64) {
        return Ok(false);
    }
    let mut file = File::open(path)?;
    Ok(identity(&file)?.as_deref() == Some(stamp)
        && crate::library::backup::hash_open_file(&mut file)? == sha
        && identity(&file)?.as_deref() == Some(stamp))
}

pub(in crate::library) fn move_without_overwrite(from: &Path, to: &Path) -> io::Result<()> {
    let mut source = tempfile::TempPath::try_from_path(from)?;
    source.disable_cleanup(true);
    source.persist_noclobber(to).map_err(|e| e.error)
}

// NTFS can tunnel the previous creation time onto a file renamed to a
// recently vacated name. Never reuse that name for another file generation.
// Derive it from the durable proof so crash recovery can find it again.
fn detached(target: &Path, stamp: &str) -> PathBuf {
    target.with_file_name(format!(
        ".withdrawing-{:x}",
        Sha256::digest(stamp.as_bytes())
    ))
}

/// Another open writer may arrive before the next reconciliation. Finish
/// checking the old generation before its evidence can be superseded.
pub(super) fn resume_detached(inner: &crate::library::Inner, rel: &str) -> Result<bool, Error> {
    let debts = {
        let conn = inner.readers.get();
        let mut stmt = conn.prepare_cached(
            "SELECT sha256, NULL FROM original_removal WHERE rel_path=?1
             UNION ALL SELECT sha256, id FROM import_pending WHERE rel_path=?1 AND target_existed=0",
        )?;
        stmt.query_map([rel], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?
    };
    for (sha, id) in debts {
        let stamp = match id {
            Some(id) => owner(&id).map(str::to_owned),
            None => removal(&inner.root, rel)?,
        };
        if let Some(stamp) = stamp
            && detached(&inner.root.join(rel), &stamp).try_exists()?
        {
            super::retire(&inner.root, rel, &sha, None, Some(&stamp))?;
            return Ok(true);
        }
    }
    Ok(false)
}

/// Never put an unchecked object in the sweepable staging area. A crash here
/// leaves it in originals, where the same generation can finish verification.
/// A racing replacement is put back without overwriting a second replacement.
pub(super) fn withdraw(
    target: &Path,
    private: &Path,
    sha: &str,
    size: Option<i64>,
    stamp: Option<&str>,
) -> io::Result<bool> {
    let Some(stamp) = stamp else { return Ok(false) };
    let checking = detached(target, stamp);
    if !checking.try_exists()? {
        match target.symlink_metadata() {
            Ok(meta) if meta.is_dir() => return Err(io::ErrorKind::IsADirectory.into()),
            Ok(_) if matches(target, stamp, sha, size)? => {}
            Ok(_) => return Ok(false),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(e),
        }
        #[cfg(test)]
        crate::library::fault::interleave("before_withdrawal");
        move_without_overwrite(target, &checking)?;
        crate::library::fault::hit("recovery_after_detach");
    }
    if matches(&checking, stamp, sha, size)? {
        move_without_overwrite(&checking, private)?;
        return Ok(true);
    }
    match move_without_overwrite(&checking, target) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            // Both names were replaced. Keep both for the orphan inventory.
            let orphan = target.with_file_name(format!(".preserved-{}", uuid::Uuid::new_v4()));
            move_without_overwrite(&checking, &orphan)?;
        }
        Err(e) => return Err(e),
    }
    Ok(false)
}
