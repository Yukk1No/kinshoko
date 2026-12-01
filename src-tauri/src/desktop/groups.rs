//! 参考组（#66）的命令：列表、成员此刻能否显示、重命名、移出成员；参考组包（#68）的导出与导入。
//! 桌面上至多摆着一个参考组（#588），切换、新建、钉回、常用、加进上一组、移到新参考组见
//! [`super::desk_commands`]。
//! 规则与存储在 `kinshoko_core::reference_groups`；参考组是应用数据目录 `reference-groups/` 下
//! 独立于资料库的 JSON（ADR-0002）。
//!
//! 截图钉图是参考组自带的截图（#270）：截图文件复制进参考组，摆到桌面上时放回截图历史再钉出；
//! 收藏进资料库后改连收藏成的参考图（[`capture_collected`]）。
//!
//! 成员按“资料库＋参考图”引用，可跨资料库：活动资料库经参考视角，其他已登记的资料库只读打开
//! （[`crate::library::with_references`]）。资料库不可用、图已删除的成员照样按原布局钉出来，钉图上
//! 写出原因；安全模式下被封印的成员原位遮蔽，画师在钉图菜单里逐张确认显示。
//!
//! 参考组变化后向所有窗口推送 `reference-groups`（无载荷），主窗口据此重新读取列表。
//! 命令的失败投影一次，成为应用壳的命令拒绝（#836）。

use crate::blocking;
use crate::command_error::CommandError;
use kinshoko_core::desktop::CollectedCapture;

use kinshoko_core::reference_groups::{
    GroupSummary, ReferenceGroup, ReferenceGroupView, ReferenceGroups,
};
use tauri::AppHandle;

use super::{AppNotice, lock, pins, publish, state};

mod package;
pub use package::*;

pub(super) fn changed(app: &AppHandle) {
    publish(app, AppNotice::ReferenceGroupsChanged);
}

/// 截图收藏进了资料库（钉图菜单或截图历史的“收藏”）：截图历史记得由它而来的组内截图成员，
/// 都改为引用收藏成的参考图（局部与摆放不变，组内那份截图删除）；桌面上来自这些成员的截图钉图
/// 也改连，不论它显示的是哪条截图历史条目。
/// 钉图早已关掉、截图在几个参考组里都一样。只转换这次改连成功的成员的钉图；没改连的写进运行日志。
pub fn capture_collected(app: &AppHandle, capture_id: &str, collected: &CollectedCapture) {
    let done = super::desk_commands::with_desk(app, |desk, history| {
        desk.collected(history, capture_id, collected)
    });
    let done = match done {
        Ok(done) => done,
        Err(e) => {
            crate::run_log::warn("桌面上的参考组未改连到收藏的参考图", e);
            return;
        }
    };
    for failed in &done.report.failed {
        crate::run_log::warn(
            "参考组成员未改连到收藏的参考图",
            format!(
                "参考组 {} 成员 {}：{}",
                failed.member.group_id, failed.member.member_id, failed.reason
            ),
        );
    }
    let converted: Vec<String> = done.converted.iter().map(|p| p.id.clone()).collect();
    pins::converted_to_references(app, &converted);
    changed(app);
}

/// 本设备的参考组，最近保存的在前；读不懂的文件也列出并说明原因。
#[tauri::command]
pub async fn reference_groups(app: AppHandle) -> Result<Vec<GroupSummary>, CommandError> {
    blocking::command(move || listed(&lock(&state(&app).groups))).await
}

fn listed(groups: &ReferenceGroups) -> Result<Vec<GroupSummary>, CommandError> {
    Ok(groups.list()?)
}

/// 一个参考组及每个成员此刻能否显示（不可用时的原因、安全模式下是否遮蔽）。
#[tauri::command]
pub async fn reference_group(
    app: AppHandle,
    group_id: String,
) -> Result<ReferenceGroupView, CommandError> {
    blocking::command(move || {
        let groups = lock(&state(&app).groups).clone();
        let on_desk = lock(&state(&app).store)
            .desk()
            .group()
            .filter(|g| g.id == group_id)
            .cloned();
        let group = stored(&groups, on_desk, &group_id)?;
        Ok(crate::library::with_references(&app, |refs| {
            groups.view(group, refs)
        }))
    })
    .await
}

/// 桌面上那组以内存为准：钉住、关掉之后侧栏马上重读，这时可能还没落盘。其余的读文件。
fn stored(
    groups: &ReferenceGroups,
    on_desk: Option<ReferenceGroup>,
    group_id: &str,
) -> Result<ReferenceGroup, CommandError> {
    match on_desk {
        Some(group) => Ok(group),
        None => Ok(groups.get(group_id)?),
    }
}

#[tauri::command]
pub async fn rename_reference_group(
    app: AppHandle,
    group_id: String,
    name: String,
) -> Result<ReferenceGroup, CommandError> {
    blocking::command(move || {
        // 桌面上的参考组以内存里的为准，经桌面模块改名。名称可以为空：回到写日期（#588）。
        // 桌面模块仍交出 core 的包装（E13 #877），经过渡桥转过来。
        let group = super::desk_commands::with_desk(&app, |desk, _| desk.rename(&group_id, &name))?;
        changed(&app);
        Ok(group)
    })
    .await
}

/// 从参考组中去掉一个成员。开关关着时桌面上的钉图留着；打开时是桌面上那组的，钉着它的钉图一起关掉，
/// 能用 `undo_prune_unpinned` 撤销。参考组自带的截图没有成员再用时删除。
#[tauri::command]
pub async fn remove_group_member(
    app: AppHandle,
    group_id: String,
    member_id: String,
) -> Result<Option<ReferenceGroup>, CommandError> {
    blocking::command(move || {
        // 桌面上那个参考组的成员由桌面模块移出（仍交出 core 的包装，经过渡桥），钉着它的钉图一起关掉。
        // 空的且没有名称的参考组随之消失，这时返回 `None`。
        if super::desk_commands::remove_desk_member(&app, &group_id, &member_id)? {
            return Ok(lock(&state(&app).groups).get(&group_id).ok());
        }
        let group = remove_stored_member(&lock(&state(&app).groups), &group_id, &member_id)?;
        changed(&app);
        Ok(Some(group))
    })
    .await
}

fn remove_stored_member(
    groups: &ReferenceGroups,
    group_id: &str,
    member_id: &str,
) -> Result<ReferenceGroup, CommandError> {
    Ok(groups.remove_member(group_id, member_id)?)
}

#[cfg(test)]
mod tests {
    //! 参考组命令失败时交给界面的错误代码与写进运行日志的原文（#861）。

    use kinshoko_core::reference_groups::GroupError;
    use serde_json::json;

    use super::*;

    fn wire<E: serde::Serialize + std::fmt::Display>(error: E) -> (serde_json::Value, String) {
        (serde_json::to_value(&error).unwrap(), error.to_string())
    }

    fn rejected<T: std::fmt::Debug>(
        result: Result<T, crate::command_error::CommandError>,
    ) -> (serde_json::Value, String) {
        wire(result.unwrap_err())
    }

    /// 一个参考组文件：成员的局部超出原图。
    fn bad_crop(dir: &std::path::Path, id: &str) {
        let file = json!({
            "format": "kinshoko.reference-group",
            "formatVersion": 1,
            "id": id,
            "name": "组",
            "createdAt": 1,
            "updatedAt": 1,
            "members": [{
                "id": "m1",
                "libraryId": "lib",
                "imageId": "img",
                "sourceWidth": 8,
                "sourceHeight": 6,
                "crop": { "x": 7, "y": 0, "width": 4, "height": 1 },
                "placement": {},
            }],
        });
        std::fs::write(
            dir.join(format!("{id}.json")),
            serde_json::to_vec(&file).unwrap(),
        )
        .unwrap();
    }

    fn unknown_group() -> (serde_json::Value, String) {
        (
            json!({ "code": "unknownGroup" }),
            GroupError::UnknownGroup.to_string(),
        )
    }

    /// 读不懂的参考组带着成员的嵌套原因交给界面。
    fn bad_crop_rejection() -> (serde_json::Value, String) {
        (
            json!({
                "code": "groupInvalid",
                "cause": {
                    "code": "groupMemberPin",
                    "member": "m1",
                    "cause": { "code": "cropOutsideImage" },
                },
            }),
            "参考组文件已损坏：成员 m1：框选的局部是空的，或超出了原图".to_owned(),
        )
    }

    #[test]
    fn listing_an_unreadable_folder_is_a_group_io_rejection() {
        let dir = tempfile::tempdir().unwrap();
        let groups = ReferenceGroups::open(&dir.path().join("groups")).unwrap();
        std::fs::remove_dir(dir.path().join("groups")).unwrap();
        let (code, text) = rejected(listed(&groups));
        let detail = code["detail"].as_str().unwrap().to_owned();
        assert_eq!(code, json!({ "code": "groupIo", "detail": detail }));
        assert_eq!(text, format!("无法读写参考组：{detail}"));
    }

    #[test]
    fn group_details_keep_their_codes_and_nested_reasons() {
        let dir = tempfile::tempdir().unwrap();
        let groups = ReferenceGroups::open(dir.path()).unwrap();
        bad_crop(dir.path(), "badcrop");
        assert_eq!(rejected(stored(&groups, None, "missing")), unknown_group());
        assert_eq!(rejected(stored(&groups, None, "../x")), unknown_group());
        assert_eq!(
            rejected(stored(&groups, None, "badcrop")),
            bad_crop_rejection()
        );
        // 桌面上那组以内存为准，不读文件。
        let on_desk = ReferenceGroup {
            id: "badcrop".into(),
            name: "桌面".into(),
            created_at: 1,
            updated_at: 1,
            members: Vec::new(),
            imported_from_package: None,
            restored_from: None,
        };
        assert_eq!(
            stored(&groups, Some(on_desk.clone()), "badcrop").unwrap(),
            on_desk
        );
    }

    #[test]
    fn removing_a_stored_member_keeps_its_codes_and_nested_reasons() {
        let dir = tempfile::tempdir().unwrap();
        let groups = ReferenceGroups::open(dir.path()).unwrap();
        bad_crop(dir.path(), "badcrop");
        assert_eq!(
            rejected(remove_stored_member(&groups, "missing", "m1")),
            unknown_group()
        );
        assert_eq!(
            rejected(remove_stored_member(&groups, "badcrop", "m1")),
            bad_crop_rejection()
        );
    }

    /// 改名与移出桌面上的成员经桌面模块，那里仍交出 core 的包装（E13 #877）；经过渡桥后
    /// 代码、参数与原文和直接转换的一样。
    #[test]
    fn desk_rejections_cross_the_bridge_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let groups = ReferenceGroups::open(dir.path()).unwrap();
        bad_crop(dir.path(), "badcrop");
        let errors = [
            GroupError::UnknownGroup,
            GroupError::InvalidName,
            GroupError::NoMembers,
            GroupError::Io("拒绝访问。 (os error 5)".into()),
            groups.get("badcrop").unwrap_err(),
        ];
        for error in errors {
            let shell = wire(crate::command_error::CommandError::from(error.clone()));
            let core = kinshoko_core::CommandError::from(error);
            assert_eq!(shell, wire(core.clone()));
            assert_eq!(wire(crate::command_error::CommandError::from(core)), shell);
        }
    }
}
