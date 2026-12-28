import type { CaptureEntry } from "../bindings/CaptureEntry";
import type { DeskLayoutPreview } from "../bindings/DeskLayoutPreview";
import type { DeskLists } from "../bindings/DeskLists";
import type { GroupSummary } from "../bindings/GroupSummary";
import type { PinMenuOpen } from "../bindings/PinMenuOpen";
import type { ReferenceGroupView } from "../bindings/ReferenceGroupView";
import {
  captureHistory,
  deskReferenceGroups,
  desktopMenu,
  onDesktopMenu,
  previewDeskLayout,
  referenceGroup,
  referenceGroups,
} from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import type { StateTopic } from "../ipc/stateEvents";

// 桌面参考组、截图历史与钉图菜单的后端镜像（#147 S12-b 从 desktop/ 集中到这里）。

export const DESK_KEY = "desk-reference-groups";

/**
 * 桌面参考组名单的后端镜像（#761）。多个挂载点（列表与新建按钮）共享同一份读取与事件订阅；
 * 参考组变化事件不携带名单，失效后由镜像重读，代次防乱序交给 #741 的原语。
 */
export const deskMirror = createBackendMirror<typeof DESK_KEY, DeskLists>({
  read: () => deskReferenceGroups(),
  topics: ["reference-groups"],
});

export const CAPTURE_HISTORY_KEY = "capture-history";

/**
 * 截图历史的共享后端镜像（#778）：图标轨角标与截图面板共用同一份读取与事件订阅。
 * 收藏状态按图库事实读时对账，事件只让它失效重读：截图历史本身、图库内容（回收、还原、永久删除）、
 * 登记与离线（工作区）、安全模式与设置恢复都会改变它。
 */
export const captureHistoryMirror = createBackendMirror<typeof CAPTURE_HISTORY_KEY, CaptureEntry[]>({
  read: () => captureHistory(),
  topics: [
    "capture-history",
    "library-list",
    "library-images",
    "library-safe-mode",
    "workspace",
    "safe-mode",
    "settings-restored",
  ],
});

export const REFERENCE_GROUPS_KEY = "reference-groups";

/** 参考组名单的共享后端镜像（#778）：图标轨角标继续用 `referenceGroups()` 的全部名单计数。 */
export const referenceGroupsMirror = createBackendMirror<typeof REFERENCE_GROUPS_KEY, GroupSummary[]>({
  read: () => referenceGroups(),
  topics: ["reference-groups"],
});

/** 成员能不能显示要看的后端状态：图片、分级、登记与离线、安全模式。 */
const MEMBER_TOPICS: readonly StateTopic[] = [
  "reference-groups",
  "library-list",
  "library-images",
  "library-safe-mode",
  "workspace",
  "safe-mode",
  "settings-restored",
];

/**
 * 一个参考组的成员视图，按安全模式确认代次和参考组 id 建键；事件不带成员真相，失效后重读。侧栏里桌面上那组的成员与名单里各组的封面
 * 共用它：封印与否由后端核对，所以安全模式、分级一变就要重读，不然开了安全模式，封面还是原来那张。
 */
export const deskGroupViewKey = (generation: number, groupId: string) => JSON.stringify([generation, groupId]);

export const deskGroupViewMirror = createBackendMirror<string, ReferenceGroupView>({
  read: (key) => referenceGroup((JSON.parse(key) as [number, string])[1]),
  clearOnTopics: ["safe-mode", "library-safe-mode", "settings-restored"],
  topics: MEMBER_TOPICS,
});

/** 只在展开排布时订阅。位置、成员、可见性任一改变都要重新取得预览凭据。 */
export const deskLayoutMirror = createBackendMirror<string, DeskLayoutPreview | null>({
  read: (groupId) => previewDeskLayout(groupId),
  topics: MEMBER_TOPICS,
});

export const DESKTOP_MENU_KEY = "desktop-menu";

export type DesktopMenuMirrorValue = { open: PinMenuOpen | null };

/** 钉图菜单窗口当前该显示哪次菜单（#846）：事件带着完整真相，直接接受；启动读取晚到不能盖掉它。 */
export const desktopMenuMirror = createBackendMirror<typeof DESKTOP_MENU_KEY, DesktopMenuMirrorValue>({
  read: async () => ({ open: await desktopMenu() }),
  listen: (_invalidate, accept) => onDesktopMenu((open) => accept(DESKTOP_MENU_KEY, { open })),
});
