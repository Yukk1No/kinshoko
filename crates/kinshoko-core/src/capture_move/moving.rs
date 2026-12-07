//! 正在移走的原库参考图（#149）：从最后一次核对引用到原库那张图回收完，参考组不能再多一个指着它的
//! 成员。最后一次核对与立起标记在同一段桌面锁里，之后任何参考组写入（[`check`]，在
//! `ReferenceGroups` 写文件的唯一入口）和钉出资料库图都按它拒绝；核对时已有的成员照常能写。
//! 只在进程内：多实例靠应用壳的单实例。

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard};

use crate::desktop::{CollectedCapture, GroupMemberRef};
use crate::error_projection::ErrorKind;
use crate::reference_groups::{GroupError, ReferenceGroup};

#[derive(Default)]
struct Entry {
    /// 同一张图被几笔移动标着（恢复与同请求的重试可能重叠）。
    count: usize,
    /// 立标记时已经指着它的成员：它们所在的参考组照常能保存。
    allowed: Vec<GroupMemberRef>,
}

type Key = (String, String);

static MOVING: LazyLock<Mutex<HashMap<Key, Entry>>> = LazyLock::new(Default::default);

fn lock() -> MutexGuard<'static, HashMap<Key, Entry>> {
    MOVING.lock().unwrap_or_else(|e| e.into_inner())
}

fn key(library_id: &str, image_id: &str) -> Key {
    (library_id.to_owned(), image_id.to_owned())
}

/// 标记：放下时撤掉。
#[must_use]
pub struct MovingMark {
    key: Key,
}

/// `reference` 正在移走；`allowed` 是此刻已经指着它的成员。
pub(crate) fn mark(reference: &CollectedCapture, allowed: &[GroupMemberRef]) -> MovingMark {
    let key = key(&reference.library_id, &reference.image_id);
    let mut moving = lock();
    let entry = moving.entry(key.clone()).or_default();
    entry.count += 1;
    entry.allowed.extend(
        allowed
            .iter()
            .filter(|m| !entry.allowed.contains(m))
            .cloned()
            .collect::<Vec<_>>(),
    );
    MovingMark { key }
}

impl Drop for MovingMark {
    fn drop(&mut self) {
        let mut moving = lock();
        if let Some(entry) = moving.get_mut(&self.key) {
            entry.count -= 1;
            if entry.count == 0 {
                moving.remove(&self.key);
            }
        }
    }
}

fn refused() -> GroupError {
    GroupError::invalid(
        ErrorKind::CaptureMoveConflict,
        // 不上界面：界面按错误代码 captureMoveConflict 显示。
        "这张参考图正在换位置，不能再加进参考组",
    )
}

/// 钉出一张资料库图之前：它正在移走时拒绝。
pub(crate) fn check_source(library_id: &str, image_id: &str) -> Result<(), GroupError> {
    if lock().contains_key(&key(library_id, image_id)) {
        return Err(refused());
    }
    Ok(())
}

/// 保存参考组之前：有成员指着正在移走的图、又不是立标记时已有的那些，就拒绝。
pub(crate) fn check(group: &ReferenceGroup) -> Result<(), GroupError> {
    let moving = lock();
    if moving.is_empty() {
        return Ok(());
    }
    for member in &group.members {
        let Some((library_id, image_id)) = member.source.library_image() else {
            continue;
        };
        if let Some(entry) = moving.get(&key(library_id, image_id)) {
            let at = GroupMemberRef {
                group_id: group.id.clone(),
                member_id: member.id.clone(),
            };
            if !entry.allowed.contains(&at) {
                return Err(refused());
            }
        }
    }
    Ok(())
}
