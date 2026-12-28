//! 清理只遍历本次记录的文件。旧日志没有清单，宁可留下无法确认的内容。
use super::{BackupError, Journal, RestoreProblem};
use std::collections::BTreeSet;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

pub(super) fn plain(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

enum Stage {
    Gone,
    NoOwner,
    Owned,
}

fn inspect(journal: &Journal) -> Result<Stage, BackupError> {
    let stage = &journal.stage;
    let meta = match fs::symlink_metadata(stage) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Stage::Gone),
        result => result?,
    };
    if !plain(&meta) || !meta.is_dir() {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    let owner = stage.join("owner");
    let meta = match fs::symlink_metadata(&owner) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Stage::NoOwner),
        result => result?,
    };
    if !plain(&meta)
        || !meta.is_file()
        || meta.len() != 32
        || fs::read(owner)? != journal.id.as_bytes()
    {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    Ok(Stage::Owned)
}

pub(super) fn owned(journal: &Journal) -> Result<bool, BackupError> {
    Ok(matches!(inspect(journal)?, Stage::Owned))
}

fn walk(root: &Path, dir: &Path, entries: &mut BTreeSet<PathBuf>) -> Result<(), BackupError> {
    for entry in fs::read_dir(root.join(dir))? {
        let entry = entry?;
        let relative = dir.join(entry.file_name());
        if relative == Path::new("owner") {
            continue;
        }
        let meta = fs::symlink_metadata(entry.path())?;
        if !plain(&meta)
            || !(meta.is_file() || meta.is_dir())
            || (dir.as_os_str().is_empty()
                && (!meta.is_dir()
                    || !matches!(relative.to_str(), Some(".read" | ".libraries" | "groups"))))
        {
            return Err(RestoreProblem::StageNotOwned.into());
        }
        if meta.is_dir() {
            walk(root, &relative, entries)?;
        }
        entries.insert(relative);
    }
    Ok(())
}

pub(super) fn inventory(journal: &Journal) -> Result<BTreeSet<PathBuf>, BackupError> {
    if !owned(journal)? {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    let mut files = BTreeSet::new();
    walk(&journal.stage, Path::new(""), &mut files)?;
    Ok(files)
}

pub(super) fn remove(journal: &Journal) -> Result<(), BackupError> {
    let stage = &journal.stage;
    match inspect(journal)? {
        Stage::Gone => return Ok(()),
        Stage::NoOwner => return Ok(()),
        Stage::Owned => {}
    }
    // 没有清单（旧日志，或暂存里有恢复不会写的东西）时未知内容留盘，不挡住后面的恢复。
    if journal.staged.is_empty() {
        for entry in fs::read_dir(stage)? {
            if entry?.file_name() != "owner" {
                return Ok(());
            }
        }
    }
    let entries = inventory(journal)?;
    if !entries.is_subset(&journal.staged) {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    // 先子后父，目录只删空的。核对后多出来的内容也不会被递归删除。
    for relative in entries.iter().rev() {
        let path = stage.join(relative);
        let meta = fs::symlink_metadata(&path)?;
        if !plain(&meta) {
            return Err(RestoreProblem::StageNotOwned.into());
        }
        if meta.is_dir() {
            fs::remove_dir(path)?;
        } else {
            fs::remove_file(path)?;
        }
    }
    if !owned(journal)? {
        return Err(RestoreProblem::StageNotOwned.into());
    }
    fs::remove_file(stage.join("owner"))?;
    Ok(fs::remove_dir(stage)?)
}
