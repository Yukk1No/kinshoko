//! 删除参考组可撤销（#480）：刚删除的参考组暂放在 `trash/<参考组>/` 下。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{EXTENSION, GroupError, ReferenceGroups, RelinkReport};
use crate::desktop::CaptureHistory;

/// 刚删除、还能撤销的参考组暂放在 `trash/` 下。
pub(super) const TRASH_DIR: &str = "trash";

/// 删除了的参考组（#480）：由应用壳在删除时返回、撤销时带回；参考组本身暂放在回收位置
/// （[`ReferenceGroups::trash`]）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DeletedGroup {
    pub group_id: String,
    pub name: String,
}

impl ReferenceGroups {
    /// 删除参考组（#480，可撤销）：参考组文件和它自带的截图移到 `trash/<参考组>/` 下，列表里不再出现。
    /// 提示期内 [`Self::untrash`] 原样放回；过期后 [`Self::purge`] 真正删除；程序在提示期间退出的，
    /// 下次启动时 [`Self::purge_all_trashed`] 清掉。
    pub fn trash(&self, id: &str) -> Result<(), GroupError> {
        let file = self.path(id)?;
        if !file.exists() {
            return Err(GroupError::UnknownGroup);
        }
        let slot = self.trash_slot(id)?;
        // 上次可能只移走了截图，先恢复，不能用新一轮删除覆盖它。
        self.purge(id)?;
        fs::create_dir_all(self.dir.join(TRASH_DIR))?;
        fs::create_dir(&slot)?;
        let moved = (|| -> Result<(), GroupError> {
            let captures = self.captures_dir(id)?;
            if captures.try_exists()? {
                fs::rename(
                    &captures,
                    slot.join(captures.file_name().unwrap_or_default()),
                )?;
            }
            fs::rename(&file, slot.join(file.file_name().unwrap_or_default()))?;
            Ok(())
        })();
        if moved.is_err() {
            // 半途失败：把已移走的放回，参考组保持原样。
            let _ = self.move_back(id, &slot);
        }
        moved
    }

    /// 撤销 [`Self::trash`]：参考组文件和组内截图放回原处。已经过期清掉了为 [`GroupError::UnknownGroup`]。
    pub fn untrash(&self, id: &str) -> Result<(), GroupError> {
        let slot = self.trash_slot(id)?;
        if !slot.join(format!("{id}.{EXTENSION}")).exists() {
            return Err(GroupError::UnknownGroup);
        }
        self.move_back(id, &slot)?;
        let _ = fs::remove_dir_all(&slot);
        Ok(())
    }

    /// 撤销 [`Self::trash`] 并补上期间发生的收藏：参考组在回收位置时，从截图历史收藏了属于它的
    /// 组内截图（那时 [`Self::relink_collected`] 留着关联不动），放回后把这些成员改为引用收藏的参考图。
    /// 返回补上的改连结果。
    pub fn untrash_reconciling(
        &self,
        id: &str,
        history: &mut CaptureHistory,
    ) -> Result<RelinkReport, GroupError> {
        self.untrash(id)?;
        let mut report = RelinkReport::default();
        // 含已从历史列表删掉、但还被钉图显示的截图：它们也能从钉图菜单收藏。
        for entry in history.entries_linked_to(id) {
            let Some(collected) = entry.collected.first() else {
                continue;
            };
            let done = self.relink_collected(history, &entry.id, collected);
            report.relinked.extend(done.relinked);
            report.skipped.extend(done.skipped);
            report.failed.extend(done.failed);
            report.unlink_error = report.unlink_error.or(done.unlink_error);
        }
        Ok(report)
    }

    /// 参考组 `id` 现在暂放在回收位置。
    pub(super) fn is_trashed(&self, id: &str) -> bool {
        self.trash_slot(id)
            .is_ok_and(|slot| slot.join(format!("{id}.{EXTENSION}")).exists())
    }

    /// 撤销提示过期：真正删除回收位置里的这个参考组。没有时什么也不做。
    pub fn purge(&self, id: &str) -> Result<(), GroupError> {
        let slot = self.trash_slot(id)?;
        if !slot.try_exists()? {
            return Ok(());
        }
        if !slot.symlink_metadata()?.is_dir() {
            return Err(io::Error::from(io::ErrorKind::InvalidData).into());
        }
        let file = self.path(id)?;
        let kept = slot.join(file.file_name().unwrap_or_default());
        // 组文件最后移走，只有它确实进了回收槽才算删除完成。
        if kept.try_exists()? {
            if file.try_exists()? || !kept.symlink_metadata()?.is_file() {
                return Err(io::Error::from(io::ErrorKind::AlreadyExists).into());
            }
            fs::remove_dir_all(slot)?;
        } else {
            if file.try_exists()? {
                self.restore_captures(id, &slot)?;
            }
            // 无法确认归属的残留只尝试移除空目录。
            fs::remove_dir(slot)?;
        }
        Ok(())
    }

    /// 逐槽恢复或清理，一处失败不影响其他参考组。
    pub fn purge_all_trashed(&self) -> Result<(), GroupError> {
        let trash = self.dir.join(TRASH_DIR);
        if !trash.try_exists()? {
            return Ok(());
        }
        if !trash.symlink_metadata()?.is_dir() {
            return Err(io::Error::from(io::ErrorKind::InvalidData).into());
        }
        let mut failure = None;
        for entry in fs::read_dir(&trash)? {
            let entry = entry?;
            if entry.file_type()?.is_dir()
                && let Some(id) = entry.file_name().to_str()
                && let Err(error) = self.purge(id)
            {
                failure.get_or_insert(error);
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
        match fs::remove_dir(trash) {
            Err(e) if e.kind() == io::ErrorKind::DirectoryNotEmpty => Ok(()),
            result => Ok(result?),
        }
    }

    pub(super) fn trash_slot(&self, id: &str) -> Result<PathBuf, GroupError> {
        self.path(id)?;
        Ok(self.dir.join(TRASH_DIR).join(id))
    }

    fn restore_captures(&self, id: &str, slot: &Path) -> Result<(), GroupError> {
        let captures = self.captures_dir(id)?;
        let kept_captures = slot.join(captures.file_name().unwrap_or_default());
        if kept_captures.try_exists()? {
            if captures.try_exists()? || !kept_captures.symlink_metadata()?.is_dir() {
                return Err(io::Error::from(io::ErrorKind::AlreadyExists).into());
            }
            fs::rename(&kept_captures, &captures)?;
        }
        Ok(())
    }

    fn move_back(&self, id: &str, slot: &Path) -> Result<(), GroupError> {
        self.restore_captures(id, slot)?;
        let file = self.path(id)?;
        let kept = slot.join(file.file_name().unwrap_or_default());
        if kept.try_exists()? {
            fs::rename(&kept, &file)?;
        }
        Ok(())
    }
}
