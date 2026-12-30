//! 参考组成员的跨库核对：成员引用的资料库在不在、图还在不在、要不要原位遮蔽。
//!
//! 同一时间只有一个活动资料库（#49）。活动资料库的图经它的参考视角读取（应用壳每次现取，
//! 切换后换成新库的句柄）；其他已登记的资料库只读打开（[`DetachedLenses`]），不对账、不升级、
//! 不写数据库，所以参考组可以引用当前未激活的库。

use std::collections::HashMap;
use std::fmt;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{MemberSource, ReferenceGroup};
use crate::RegisteredLibrary;
use crate::library::{Error, ReferenceImage, ReferenceLens, SafeMode, SafeModeScope};

/// 成员暂时不能显示的原因。成员与布局都保留，原因标在成员上。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export)]
pub enum UnavailableReason {
    /// 本设备没有登记这个资料库（例如在别的电脑上建的参考组）。
    LibraryNotRegistered,
    /// 登记的位置上没有这个资料库（移动盘没插，或资料库搬了家）。
    #[serde(rename_all = "camelCase")]
    LibraryMissing { root: String },
    /// 资料库登记了但现在打不开（需要升级、读不了等），`cause` 是打不开的原因。
    #[serde(rename_all = "camelCase")]
    LibraryUnavailable {
        cause: Box<crate::error_projection::ErrorKind>,
    },
    /// 资料库里已经没有这张图（永久删除）。
    ImageMissing,
    /// 资料库里还有这张图的记录，但原文件不在了。
    OriginalMissing,
    /// 参考组自带的截图文件不在了（#270）。
    CaptureMissing,
}

// 不上界面：界面与钉图按 UnavailableReason 本身写原因（前端 unavailableReasonText、ui_text::unavailable），Display 只进日志
impl fmt::Display for UnavailableReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            UnavailableReason::LibraryNotRegistered => write!(f, "本设备没有登记这个资料库"),
            UnavailableReason::LibraryMissing { .. } => {
                write!(f, "登记的位置没有这个资料库（移动盘没插，或资料库搬了家）")
            }
            // 只写错误代码：参数里有位置与名称。
            UnavailableReason::LibraryUnavailable { cause } => {
                let cause = serde_json::to_value(cause).unwrap_or_default();
                write!(
                    f,
                    "资料库暂时不可用：{}",
                    cause["code"].as_str().unwrap_or("unknown")
                )
            }
            UnavailableReason::ImageMissing => write!(f, "参考图已从资料库中删除"),
            UnavailableReason::OriginalMissing => write!(f, "原图文件缺失"),
            UnavailableReason::CaptureMissing => write!(f, "参考组里的截图文件缺失"),
        }
    }
}

/// 成员此刻的状态。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[ts(export)]
pub enum MemberState {
    /// 能显示。`sealed`：安全模式开启且这张图被封印，原位遮蔽。
    Available { sealed: bool },
    /// 暂时不能显示；界面按 `reason` 写出原因。
    Unavailable { reason: UnavailableReason },
}

/// 一个成员的核对结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MemberStatus {
    pub member_id: String,
    #[serde(flatten)]
    pub source: MemberSource,
    pub state: MemberState,
}

/// 按“资料库＋参考图”取图的地方。
pub trait ReferenceSource {
    /// `library_id` 的参考视角。
    fn lens(&self, library_id: &str) -> Result<ReferenceLens, UnavailableReason>;

    /// 参考图及是否需要遮蔽；不能显示时给出原因。回收站里的图照常可用。
    fn image(&self, library_id: &str, image_id: &str) -> Result<ReferenceImage, UnavailableReason> {
        checked_image(&self.lens(library_id)?, image_id, None)
    }
}

fn checked_image(
    lens: &ReferenceLens,
    image_id: &str,
    safe_mode: Option<bool>,
) -> Result<ReferenceImage, UnavailableReason> {
    let image = match safe_mode {
        Some(safe) => lens.image_with_mode(image_id, safe),
        None => lens.image(image_id),
    }
    .map_err(|e| match e {
        Error::UnknownImage => UnavailableReason::ImageMissing,
        other => UnavailableReason::LibraryUnavailable {
            cause: Box::new(other.into()),
        },
    })?;
    match lens.original_path(image_id) {
        Ok(path) if path.is_file() => Ok(image),
        _ => Err(UnavailableReason::OriginalMissing),
    }
}

/// 参考组及其成员此刻的状态（主窗口的参考组面板用）。
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ReferenceGroupView {
    pub group: ReferenceGroup,
    /// 与 `group.members` 一一对应。
    pub members: Vec<MemberStatus>,
}

impl ReferenceGroupView {
    pub fn new(group: ReferenceGroup, source: &dyn ReferenceSource) -> ReferenceGroupView {
        let members = resolve(&group, source);
        ReferenceGroupView { group, members }
    }
}

/// 核对参考组的每个成员，按成员的先后。组内截图没有内容分级，总是照常显示；它的文件在不在由
/// [`super::ReferenceGroups::view`] 核对。
pub fn resolve(group: &ReferenceGroup, source: &dyn ReferenceSource) -> Vec<MemberStatus> {
    resolve_with(group, source, |_| true)
}

pub(super) fn resolve_with(
    group: &ReferenceGroup,
    source: &dyn ReferenceSource,
    capture_exists: impl Fn(&super::GroupMember) -> bool,
) -> Vec<MemberStatus> {
    group
        .members
        .iter()
        .map(|m| MemberStatus {
            member_id: m.id.clone(),
            source: m.source.clone(),
            state: match m.source.library_image() {
                None if !capture_exists(m) => MemberState::Unavailable {
                    reason: UnavailableReason::CaptureMissing,
                },
                None => MemberState::Available { sealed: false },
                Some((library_id, image_id)) => match source.image(library_id, image_id) {
                    Ok(image) => MemberState::Available {
                        sealed: image.sealed,
                    },
                    Err(reason) => MemberState::Unavailable { reason },
                },
            },
        })
        .collect()
}

/// 未激活资料库的只读参考视角，按资料库缓存（拖动钉图时每帧都要核对遮蔽，不能每次重开数据库）。
/// 打不开的不缓存：移动盘接回后下次核对就能用。资料库切换、登记变化时应用壳调用 [`Self::clear`]。
/// 只读视角按本设备的安全模式范围（#223）标记遮蔽，应用壳在启动与调整范围时调用
/// [`Self::set_safe_mode_scope`]；活动资料库的参考视角用它自己句柄上的范围（由
/// `DeviceLibraries` 设好）。
#[derive(Default)]
pub struct DetachedLenses {
    open: Mutex<HashMap<String, (std::path::PathBuf, ReferenceLens)>>,
    scope: Mutex<SafeModeScope>,
}

impl DetachedLenses {
    fn get(
        &self,
        library: &RegisteredLibrary,
        safe_mode: bool,
    ) -> Result<ReferenceLens, UnavailableReason> {
        let mut open = self.open.lock().unwrap_or_else(|e| e.into_inner());
        let lens = match open.get(&library.id) {
            Some((root, lens)) if *root == library.root => lens.clone(),
            _ => {
                let lens = ReferenceLens::open_detached(&library.root, &library.id).map_err(
                    |e| match e {
                        Error::NotALibrary(_) => UnavailableReason::LibraryMissing {
                            root: library.root.display().to_string(),
                        },
                        other => UnavailableReason::LibraryUnavailable {
                            cause: Box::new(other.into()),
                        },
                    },
                )?;
                open.insert(library.id.clone(), (library.root.clone(), lens.clone()));
                lens
            }
        };
        let scope = *self.scope.lock().unwrap_or_else(|e| e.into_inner());
        lens.set_detached_safe_mode(SafeMode::new(safe_mode, scope));
        Ok(lens)
    }

    /// 本设备的安全模式范围变了（#223）：之后取得的只读视角按它标记遮蔽。
    pub fn set_safe_mode_scope(&self, scope: SafeModeScope) {
        *self.scope.lock().unwrap_or_else(|e| e.into_inner()) = scope;
    }

    /// 关掉全部只读视角（释放数据库文件，例如资料库要搬家、移动盘要拔出）。
    pub fn clear(&self) {
        self.open.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

/// 本设备上取图的地方：活动资料库经它的参考视角，其他已登记的资料库只读打开。
pub struct References<'a> {
    /// 活动资料库的参考视角（应用壳现取，不缓存）；没有打开资料库时为 `None`。
    pub current: Option<ReferenceLens>,
    /// 本设备登记的资料库。
    pub registry: &'a [RegisteredLibrary],
    pub detached: &'a DetachedLenses,
    /// Current application mode for this operation, including active and detached references.
    pub safe_mode: bool,
}

impl ReferenceSource for References<'_> {
    fn image(&self, library_id: &str, image_id: &str) -> Result<ReferenceImage, UnavailableReason> {
        checked_image(&self.lens(library_id)?, image_id, Some(self.safe_mode))
    }

    fn lens(&self, library_id: &str) -> Result<ReferenceLens, UnavailableReason> {
        // A retained active Arc is not registration authority. Unregister commits the
        // registry first; asynchronous reference cleanup may not have run yet.
        let library = self
            .registry
            .iter()
            .find(|l| l.id == library_id)
            .ok_or(UnavailableReason::LibraryNotRegistered)?;
        if let Some(lens) = self
            .current
            .as_ref()
            .filter(|l| l.library_id() == library_id)
        {
            return Ok(lens.clone());
        }
        self.detached.get(library, self.safe_mode)
    }
}
