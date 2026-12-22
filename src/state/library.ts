import type { TagLabel } from "../bindings/TagLabel";
import type { CatalogImageTags } from "../bindings/CatalogImageTags";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { LibraryRegistration } from "../bindings/LibraryRegistration";
import type { SaveMemory } from "../bindings/SaveMemory";
import type { SelectionOverview } from "../bindings/SelectionOverview";
import type { Sidebar } from "../bindings/Sidebar";
import type { TagTally } from "../bindings/TagTally";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceDirectories } from "../bindings/WorkspaceDirectories";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import {
  catalogImageTags,
  isCursorExpired,
  onWorkspaceChanged,
  registeredLibraries,
  saveMemory,
  workspaceDirectories,
  workspaceImage,
  workspaceSidebar,
} from "../ipc";
import { type BackendMirror, createBackendMirror } from "../ipc/backendMirror";
import { isLensChanged } from "../ipc/tagsAndSearch";
import {
  imageSetTags,
  onWorkspaceChanged as onWorkspaceStatus,
  selectionOverview,
  workspaceBrowse,
  workspaceStatus,
  workspaceTopTags,
} from "../ipc/workspace";

// 资料库与工作区的后端镜像（#147 S12-b 从 library/、workspace/ 集中到这里）：组件与 hook 只用镜像。

/** 单图详情的后端镜像（#780）：同一资料库与图共用读取、过期重试与代次防乱序；写入成功后用 `accept` 交回最新详情。 */
export const imageDetailMirror = createBackendMirror<string, ImageDetail>({
  read: (key) => {
    const [libraryId, imageId] = JSON.parse(key) as [string, string];
    return workspaceImage(libraryId, imageId);
  },
  stale: isLensChanged,
});
export const imageDetailKey = (libraryId: string, imageId: string) => JSON.stringify([libraryId, imageId]);

export const imageSetTagsMirror = createBackendMirror<string, TagLabel[]>({
  topics: ["workspace", "library-list", "library-images", "vocabulary", "safe-mode", "library-safe-mode"],
  read: (key) => {
    const [libraryId, setKey, lang] = JSON.parse(key) as [string, string, string];
    return imageSetTags(libraryId, setKey, lang);
  },
  stale: (error) => isLensChanged(error) || isCursorExpired(error),
});

const IMAGE_TOPICS = [
  "workspace",
  "library-list",
  "library-images",
  "vocabulary",
  "safe-mode",
  "library-safe-mode",
] as const;

/** 选中几张图时共有与部分有的标签、文件夹和分级。键里的图按 id 排好：换了选中的先后不重读。 */
export const selectionOverviewMirror = createBackendMirror<string, SelectionOverview>({
  topics: [...IMAGE_TOPICS],
  read: (key) => {
    const [libraryId, imageIds, lang] = JSON.parse(key) as [string, string[], string];
    return selectionOverview(libraryId, imageIds, lang);
  },
  stale: (error) => isLensChanged(error) || isCursorExpired(error),
});
export const selectionOverviewKey = (libraryId: string, imageIds: readonly string[], lang: string) =>
  JSON.stringify([libraryId, [...imageIds].sort(), lang]);

const TOP_TAGS = 10;
const RECENT_CARDS = 6;

/** 没有选中图片时详情面板列的常用标签。 */
export const topTagsMirror = createBackendMirror<string, TagTally[]>({
  topics: [...IMAGE_TOPICS],
  read: (key) => {
    const [lang, safeMode] = JSON.parse(key) as [string, boolean];
    return workspaceTopTags(lang, TOP_TAGS, safeMode);
  },
  stale: (error) => isLensChanged(error) || isCursorExpired(error),
});
export const topTagsKey = (lang: string, safeMode: boolean) => JSON.stringify([lang, safeMode]);

/** 没有选中图片时详情面板列的最近收进的图。 */
export type RecentCardsKey = "recent:safe" | "recent:full";
export const recentCardsKey = (safeMode: boolean): RecentCardsKey => (safeMode ? "recent:safe" : "recent:full");
export const recentCardsMirror = createBackendMirror<RecentCardsKey, WorkspaceCard[]>({
  topics: [...IMAGE_TOPICS],
  read: async (key) => {
    const page = await workspaceBrowse(
      {
        scope: { kind: "all" },
        conditions: { conditions: [] },
        cursor: null,
        limit: RECENT_CARDS,
        knownPlaceholders: [],
        stackSets: false,
      },
      key === "recent:safe",
    );
    return page.cards;
  },
  stale: (error) => isLensChanged(error) || isCursorExpired(error),
});

/** 单图标签与统一标签身份的后端镜像（#780）：同一资料库、图与语言共用读取、过期重试与代次防乱序。 */
export const imageTagsMirror = createBackendMirror<string, CatalogImageTags>({
  read: (key) => {
    const [libraryId, imageId, lang] = JSON.parse(key) as [string, string, string];
    return catalogImageTags(libraryId, imageId, lang);
  },
  stale: isLensChanged,
});
export const imageTagsKey = (libraryId: string, imageId: string, lang: string) =>
  JSON.stringify([libraryId, imageId, lang]);

export const workspaceSidebarKey = (libraryId: string | null, safeMode: boolean) =>
  JSON.stringify([libraryId, safeMode]);

/** 悬浮栏文件夹菜单的工作区目录镜像：同一资料库与视角共用读取、`workspace` 主题失效、过期重试与防乱序。 */
export const workspaceSidebarMirror = createBackendMirror<string, Sidebar>({
  read: (key) => {
    const [libraryId, safeMode] = JSON.parse(key) as [string, boolean];
    return workspaceSidebar(libraryId, safeMode);
  },
  stale: (error) => isCursorExpired(error) || isLensChanged(error),
  topics: ["workspace"],
});

/**
 * 工作区目录的后端镜像（#760）：保存入口与侧栏共用同一份读取；`workspace` 主题失效、过期重试、
 * 代次防乱序与退订都在镜像原语里。`safe` 是浏览透镜的一部分，两个视角不共用快照。
 */
export type WorkspaceDirectoriesKey = "workspace-directories:safe" | "workspace-directories:full";

export const workspaceDirectoriesKey = (safe: boolean): WorkspaceDirectoriesKey =>
  safe ? "workspace-directories:safe" : "workspace-directories:full";

export const workspaceDirectoriesMirror = createBackendMirror<WorkspaceDirectoriesKey, WorkspaceDirectories>({
  read: (key) => workspaceDirectories(key === "workspace-directories:safe"),
  stale: (error) => isCursorExpired(error),
  topics: ["workspace"],
});

export const REGISTERED_LIBRARIES_KEY = "registered-libraries";

/** 资料库登记只读镜像；工作区事件本身带着完整登记列表，直接接受，不为同一件事再读一遍。 */
export const registeredLibrariesMirror = createBackendMirror<typeof REGISTERED_LIBRARIES_KEY, LibraryRegistration[]>({
  read: () => registeredLibraries(),
  listen: (_invalidate, accept) => onWorkspaceChanged((status) => accept(REGISTERED_LIBRARIES_KEY, status.libraries)),
});

export const SAVE_MEMORY_KEY = "save-memory";

/** 保存入口各自“上次亲手选的”记忆；真相仍在后端 device.json（ADR-0016）。取消登记会清掉记住的目标，登记变化时重读。 */
export const saveMemoryMirror = createBackendMirror<typeof SAVE_MEMORY_KEY, SaveMemory>({
  read: () => saveMemory(),
  topics: ["workspace"],
});

// 工作区修订/登记状态的后端镜像（#742）：读取、事件订阅、退订、代次防乱序与过期重试都交给
// #741 的单一镜像原语。安全模式视角是查询键的一部分；事件携带完整状态时同步接受，迟到的旧读取不能盖掉它。

export type WorkspaceStatusKey = "workspace-status:safe" | "workspace-status:full";

export const workspaceStatusKey = (safe: boolean): WorkspaceStatusKey =>
  safe ? "workspace-status:safe" : "workspace-status:full";

const noticeListeners = new Set<(key: WorkspaceStatusKey, status: WorkspaceStatus) => void>();

/** 后端通知先于镜像接受同步交给浏览结果模块：通知本身就说明内容变了，哪怕它是这个视角的第一份快照。 */
export function onWorkspaceStatusNotice(listener: (key: WorkspaceStatusKey, status: WorkspaceStatus) => void) {
  noticeListeners.add(listener);
  return () => {
    noticeListeners.delete(listener);
  };
}

/** 工作区状态镜像。不要直接新建第二份：订阅生命周期与事件退订只在它里面。 */
export const workspaceStatusMirror: BackendMirror<WorkspaceStatusKey, WorkspaceStatus> = createBackendMirror({
  read: (key) => workspaceStatus(key === "workspace-status:safe"),
  stale: isLensChanged,
  listen: (invalidate, accept, activeKeys) =>
    onWorkspaceStatus((status) => {
      const keys = activeKeys();
      // 工作区同一时刻只订阅一个安全模式视角。视角确认切换的短暂重叠里不能判断事件属于哪边，
      // 退回去重读；平时事件本身就是完整真相，同步接受才能立刻作废旧浏览响应。
      if (keys.length === 1) {
        for (const listener of [...noticeListeners]) listener(keys[0], status);
        accept(keys[0], status);
      } else invalidate();
    }),
});
