//! 截图收藏换位置（#149）时参考组这一侧：成员按「预期旧来源 → 新来源」条件替换。
//!
//! 首次收藏把组内截图成员改连成了 `Library(A, imageA)`（[`super::ReferenceGroups::relink_collected`]
//! 之后截图历史的关联已去掉），再收藏一次改不动它。换位置只改这次收藏改连过的成员，且只在它仍指着
//! A 时改成 B；裁切、布局、成员身份、添加日期、锁定、透明度、关闭状态和参考组的保存时间都不变。
//! 回收位置里的参考组（可撤销的删除）同样照改，撤销后它指着的就是 B。

use std::fs;
use std::io;

use super::{EXTENSION, GroupError, MemberSource, ReferenceGroup, ReferenceGroups, parse};
use crate::desktop::{CollectedCapture, GroupMemberRef};
use crate::error_projection::ErrorKind;

/// 一个成员条件替换的结果。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SourceSwap {
    /// 从旧来源改成了新来源。
    Replaced,
    /// 已经指着新来源（上次做过）。
    AlreadyNew,
    /// 参考组或成员已不在，或成员已改指别处：不动。
    Gone,
}

fn is(source: &MemberSource, reference: &CollectedCapture) -> bool {
    source.library_image() == Some((reference.library_id.as_str(), reference.image_id.as_str()))
}

impl ReferenceGroups {
    /// 成员 `member` 仍指着 `old` 时改指 `new`。参考组在原位置或回收位置都照改；读不懂、写不进时报错，
    /// 什么也没改。
    pub fn swap_library_source(
        &self,
        member: &GroupMemberRef,
        old: &CollectedCapture,
        new: &CollectedCapture,
    ) -> Result<SourceSwap, GroupError> {
        let live = self.path(&member.group_id)?;
        let trashed = self
            .trash_slot(&member.group_id)?
            .join(format!("{}.{EXTENSION}", member.group_id));
        let path = if live.is_file() {
            live
        } else if trashed.is_file() {
            trashed
        } else {
            return Ok(SourceSwap::Gone);
        };
        let mut group = read(&path, &member.group_id)?;
        let Some(m) = group.members.iter_mut().find(|m| m.id == member.member_id) else {
            return Ok(SourceSwap::Gone);
        };
        if is(&m.source, new) {
            return Ok(SourceSwap::AlreadyNew);
        }
        if !is(&m.source, old) {
            return Ok(SourceSwap::Gone);
        }
        m.source = MemberSource::Library {
            library_id: new.library_id.clone(),
            image_id: new.image_id.clone(),
        };
        self.write_to(&path, &group)?;
        Ok(SourceSwap::Replaced)
    }

    /// 指着 `reference` 的全部成员，包括回收位置里的参考组。有读不懂的参考组时报错：
    /// 不能确认它没有用到这张图。
    pub fn library_references(
        &self,
        reference: &CollectedCapture,
    ) -> Result<Vec<GroupMemberRef>, GroupError> {
        let mut out = Vec::new();
        for summary in self.list()? {
            if let Some(problem) = summary.problem {
                return Err(GroupError::invalid(
                    ErrorKind::GroupUnreadable {
                        name: summary.name.clone(),
                        cause: Box::new(problem.kind.clone()),
                    },
                    format!("无法核对参考组“{}”：{problem}", summary.name),
                ));
            }
            if !summary.library_ids.contains(&reference.library_id) {
                continue;
            }
            collect(&self.get(&summary.id)?, reference, &mut out);
        }
        let trash = self.dir.join(super::trash::TRASH_DIR);
        let entries = match fs::read_dir(&trash) {
            Ok(entries) => entries,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(out),
            Err(e) => return Err(e.into()),
        };
        for entry in entries {
            let slot = entry?.path();
            let Some(id) = slot.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
                continue;
            };
            let file = slot.join(format!("{id}.{EXTENSION}"));
            if !file.is_file() {
                continue;
            }
            collect(&read(&file, &id)?, reference, &mut out);
        }
        Ok(out)
    }
}

fn read(path: &std::path::Path, id: &str) -> Result<ReferenceGroup, GroupError> {
    let group = parse(&fs::read(path)?)?;
    if group.id != id {
        return Err(GroupError::invalid(
            ErrorKind::GroupFileMismatch,
            "文件名与参考组身份不符",
        ));
    }
    Ok(group)
}

fn collect(group: &ReferenceGroup, reference: &CollectedCapture, out: &mut Vec<GroupMemberRef>) {
    for m in &group.members {
        if is(&m.source, reference) {
            out.push(GroupMemberRef {
                group_id: group.id.clone(),
                member_id: m.id.clone(),
            });
        }
    }
}
