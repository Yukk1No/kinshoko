//! 一次恢复要的输入：恢复哪个快照、放在哪、拿哪份统一标签目录核对，以及只恢复一部分、避开的名字、
//! 取消与进度。恢复只有一个入口 [`BackupSource::restore`]，生产与测试都经这里。

use super::*;
use crate::tag_catalog::CatalogInspection;

/// 一次恢复要的全部输入。[`RestoreRequest::new`] 填好每次都要的几项，其余取默认：恢复整个快照、
/// 不避开本机已有的图库名、不能取消、不报进度。
pub struct RestoreRequest<'a> {
    /// 要恢复的快照。
    pub snapshot_id: &'a str,
    /// 恢复出的资料库放在这个文件夹下。
    pub into: &'a Path,
    /// 恢复出的参考组放进这里，连接恢复出的库。
    pub groups: &'a ReferenceGroups,
    /// 恢复的时间，记进恢复来源。
    pub at: Stamp,
    /// 本机的统一标签目录：写入前核对快照里的标签定义与它不冲突。
    pub catalog: &'a CatalogInspection,
    /// 只恢复一部分（见 [`RestoreSelection`]）；`None` 恢复整个快照。
    pub selection: Option<&'a RestoreSelection>,
    /// 本机已登记的图库名，恢复出的图库不与它们重名。
    pub existing: &'a [String],
    /// 怎样问画师取消了没有、怎样报告进度。
    pub control: RestoreControl<'a>,
}

impl<'a> RestoreRequest<'a> {
    /// 恢复整个快照 `snapshot_id`，不避开本机图库名，不能取消、不报进度。
    pub fn new(
        snapshot_id: &'a str,
        into: &'a Path,
        groups: &'a ReferenceGroups,
        at: Stamp,
        catalog: &'a CatalogInspection,
    ) -> Self {
        RestoreRequest {
            snapshot_id,
            into,
            groups,
            at,
            catalog,
            selection: None,
            existing: &[],
            control: RestoreControl::unattended(),
        }
    }
}

/// 恢复时怎样问画师取消了没有、怎样报告进度。进度按原图字节：恢复的大头是搬原图，
/// 数据库快照与参考组不计。
pub struct RestoreControl<'a> {
    /// 画师取消了。只在原图写完、开始发布之前看：发布开始后一次做完，不留半发布的状态。
    pub cancelled: &'a dyn Fn() -> bool,
    /// 写完一张原图后报告；开始写之前先报一次 0。
    pub progress: &'a dyn Fn(PackageProgress),
    /// 最后一次取消检查通过后、发布之前通知一次。
    pub committing: &'a dyn Fn(),
}

impl RestoreControl<'static> {
    /// 不能取消、不报进度。
    pub fn unattended() -> Self {
        RestoreControl {
            cancelled: &|| false,
            committing: &|| {},
            progress: &|_| {},
        }
    }
}

/// 只恢复快照里的一部分：选中的图库与参考组（原身份），以及画师给恢复出的图库改的名字
/// （原身份 → 名字；没给的按默认名）。参考组依赖的、包里也有的图库必须一起选上，否则整次
/// 恢复不做（[`BackupError::GroupNeedsLibrary`]）：不把组静默连回别处。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct RestoreSelection {
    pub libraries: Vec<String>,
    pub groups: Vec<String>,
    #[serde(default)]
    pub names: HashMap<String, String>,
}

impl RestoreSelection {
    pub(super) fn apply(&self, manifest: &mut Manifest) {
        manifest
            .libraries
            .retain(|l| self.libraries.contains(&l.id));
        manifest.groups.retain(|g| self.groups.contains(&g.id));
    }
}
