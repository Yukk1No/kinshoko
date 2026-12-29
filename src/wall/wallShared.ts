import { isTrashScope } from "../library/trashScope";
// 图片墙各部分共用的常量、类型与位置记忆。
import type { ReactNode, Ref } from "react";
import type { WallMenuTarget } from "./WallMenu";
import type { BrowseScope } from "../bindings/BrowseScope";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { ImageCard } from "../bindings/ImageCard";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspaceStatus } from "../bindings/WorkspaceStatus";
import {
  DEFAULT_CAP_RATIO,
  DEFAULT_GAP,
  DEFAULT_OVERSCAN,
  DEFAULT_PAD,
  DEFAULT_TARGET,
  SAVE_ANCHOR_MS,
  SCROLLING_MS,
  findWallItem,
  type LayoutSnapshot,
  type ScheduledReflowInput,
  type WallSuspension,
} from "./core";
import type { PanelSlide } from "../shell/usePanelSlide";
import type { WallResults } from "./wallResults";

export const GAP = DEFAULT_GAP;
export const PAD = DEFAULT_PAD;
export const OVERSCAN = DEFAULT_OVERSCAN;
export const TARGET = DEFAULT_TARGET;
export const CAP_RATIO = DEFAULT_CAP_RATIO;
export const PAGE = 500;
export const PREFETCH_PX = 1600;
export const PREFETCH_MAX = 48;
export const RELEASE_WAIT = 1500;
export { SAVE_ANCHOR_MS, SCROLLING_MS };
export type { LayoutSnapshot };

/** 图片墙上拖出参考图时放进 dataTransfer 的类型，值为 JSON 数组的参考图 id。 */
export const DRAG_IMAGES = "application/x-kinshoko-images";
/**
 * 同一次拖动里每张图按图库列出的来源：JSON 对象 `{ 图库 id: 参考图 id[] }`。任何一个图库的文件夹都能
 * 接住拖来的图（ADR-0008），放进哪个库就取这张图在那个库里的来源。
 */
export const DRAG_IMAGE_SOURCES = "application/x-kinshoko-image-sources";

export function imageDragMode(scope: WorkspaceScope | undefined): "disabled" | "library" | "connected" {
  if (isTrashScope(scope)) return "disabled";
  return scope?.kind === "all" ? "connected" : "library";
}

export type WallHandle = {
  previewDensity: (value: number | null) => void;
  /** 已知工作区变了：立刻作废在途响应，不等下一次 React 渲染。 */
  invalidate: () => void;
  /** 读下一页（查看器走过已读到的卡片时）；已在读或没有下一页时什么也不做。 */
  loadMore: () => void;
  /** 选中当前浏览结果的全部图（Ctrl+A，空白处菜单的“全选”）。 */
  selectAll: () => void;
  canActOnSelection: () => boolean;
  /** 图片墙滚动容器节点（供离场演出层采集视口内卡片快照与同步滚动）。 */
  scroller: () => HTMLDivElement | null;
  /** 左上角第一格的宽度（只有一列时不超过平时的一格）；还没排过版时为空。 */
  cellWidth: () => number | null;
  /** 预约下一次重排曲线（供离场演出层在 Peel 揭离后延迟启动空位弹簧收拢）。 */
  scheduleReflow: (timing: ScheduledReflowInput | null) => void;
  /**
   * 先把这些卡片从墙上移走，其余卡片照常滑过去补位，不等后端（#290）。后端做完前不翻下一页，
   * 重新浏览回来的页也不带回它们。返回结束函数：后端做完后调用，带上没做成的那些 id（全部做成时为空），
   * 它们按原位放回；已放回或已不在的不重复放。intent 说明为什么离开（见 `RemovalIntent`）。
   * 正拿着键盘焦点的卡片被移走时，焦点交给同一阅读顺序里的下一张，没有下一张时交给前一张。
   */
  remove: (ids: string[], intent: RemovalIntent) => (failedIds: string[]) => void;
};

/**
 * 卡片为什么离开墙（#181）：移到回收站（trash）、在回收站里彻底删除（purge）、从回收站恢复（restore）。
 * 离场演出只给删除，恢复不放，所以移走卡片的每一处都要说明是哪一种。
 */
export type RemovalIntent = "trash" | "purge" | "restore";

/** 一次移走：哪些卡片（页的 id）、为什么。在卡片离开 DOM 之前同步给出。 */
export type WallRemoval = { ids: readonly string[]; intent: RemovalIntent };

/** 卡片上的快捷键（与右键菜单同一选择规则）：P 钉住、F1 进入查看器框选、Del 移到回收站、Ctrl+C 复制图片。 */
export type CardCommand = "pin" | "crop" | "trash" | "copy";

/**
 * 图片墙上的卡片：工作区的卡片，不带缩略图地址，按来源与档位拼（见 `cardThumbnail`）。
 * 叠成一摞时（#418）带上 `set`，卡片本身是封面。
 */
export type BrowserCard = Omit<ImageCard, "thumbnail"> &
  Pick<WorkspaceCard, "libraryId" | "imageId"> &
  Partial<Pick<WorkspaceCard, "sources" | "set">>;

/** 一次完整接受或整页丢弃的浏览结果；分页游标与滚动位置仍归图片墙，不进这里。 */
export type BrowsePageDelivery = {
  /** 发出这次浏览时拿到的当代令牌；失效后令牌过期，整页不得交付。 */
  token: number;
  status: WorkspaceStatus;
  cards: BrowserCard[];
};

/** 浏览结果模块交给图片墙的最小接缝：图片墙只发请求、交完整页，不再知道修订与卡片的交付顺序。 */
export type BrowsePager = {
  /** 开始一次从头浏览，返回这次浏览各请求共用的令牌。 */
  begin: () => number;
  /** 当前令牌；翻下一页沿用从头浏览那次的令牌。 */
  token: () => number;
  current: (token: number) => boolean;
  /** 视图自身作废旧响应（换视角、卸载、先移走卡片）。 */
  invalidate: () => void;
  /** 原子交付一页；false 表示它是迟到响应，整页已丢弃。 */
  deliver: (page: BrowsePageDelivery) => boolean;
};

export type WallProps = {
  ref?: Ref<WallHandle>;
  /** 要让画师看到的那张图（卡片 id）：收在一摞里时打开那一摞，它上了墙后报 `onRevealed(true)`；读完这个范围也没有它时报 `false`，这次读取失败时报 `null`。 */
  reveal?: string | null;
  onRevealed?: (found: boolean | null) => void;
  workspaceScope: WorkspaceScope;
  onInspectSources?: (card: WorkspaceCard) => void;
  /** 工作区持有的浏览结果；standalone 图片墙用自己的一份。 */
  results?: WallResults;
  /** 工作区给的浏览结果接缝； standalone 图片墙用本地令牌 adapter。 */
  browsePager?: BrowsePager;
  /** Artist-selected target card width; preview stays local until the slider commits. */
  density?: number;
  /** Ctrl+滚轮缩放中的本地预览（#111），让图片大小滑条跟着走；null 为撤掉预览。 */
  onDensityPreview?: (value: number | null) => void;
  /** Ctrl+滚轮最后一格后 220 ms 提交的图片大小，与滑条提交同一个值。 */
  onDensityCommit?: (value: number) => void;
  onError?: (error: unknown) => void;
  scope: BrowseScope;
  /** Search 给出的条件树；没有条件时是范围内的全部。条件变化时由调用方换 key 重建，从顶部看起。 */
  conditions?: ConditionTree;
  /** 临时的颜色条件，和查找条件一起决定墙上有哪些图；条件变化时同样换 key 重建。 */
  colors?: ColorFilter;
  /** 只用到这一批为止的色卡；null 时用最新的一批。换它不重读，只在下一次读取时带上。 */
  paletteVersion?: number | null;
  /** 资料库报告列表过期时递增：重新浏览，保持正在看的位置。 */
  reloadKey: number;
  safeMode?: boolean;
  holdReflow?: boolean;
  inset?: number;
  /** 让出左上角第一格，值是这一格的高宽比（从窗口外拖着文件时，见 DropGuide）。 */
  lead?: number | null;
  settle?: PanelSlide | null;
  selected: ReadonlySet<string>;
  onSelectionChange: (selected: Set<string>) => void;
  /** Revoke actions for the previous choice while the pending selection is still off-screen. */
  onSelectAllStart?: () => void;
  frozenSelection?: import("../workspace/frozenSelection").FrozenSelection;
  onOpenImage: (card: BrowserCard) => void;
  /** 从墙外打开的大图也暂停图片墙，返回焦点由打开它的地方负责。 */
  viewerOpen: WallSuspension;
  menu?: (target: WallMenuTarget) => ReactNode;
  onCardCommand?: (command: CardCommand, cards: BrowserCard[], point: { x: number; y: number }) => void;
  stackSets?: boolean;
  onPaste?: () => void;
  emptyOverride?: ReactNode;
  emptyAction?: (searching: boolean) => ReactNode;
  /** 卡片要被 `remove` 移走、还在 DOM 里的那一刻（#181 离场演出从这里接）。 */
  onRemoving?: (removal: WallRemoval) => void;
  /** 后端写入失败将移走卡片按原位放回的那一刻（供离场演出层立即中止对应副本）。 */
  onPutBack?: (ids: readonly string[]) => void;
};

/** standalone 图片墙的本地浏览令牌 adapter；工作区挂载时由浏览结果模块替换它。 */
export function createLocalBrowsePager(): BrowsePager {
  let generation = 0;
  return {
    begin: () => ++generation,
    token: () => generation,
    current: (token) => token === generation,
    invalidate: () => {
      generation += 1;
    },
    deliver: (page) => page.token === generation,
  };
}

/** 每个范围各自记住位置。“全部”沿用 #44 的键。 */
export const scopeKey = (scope: BrowseScope) =>
  scope.kind === "folder" || scope.kind === "folderTree" ? `${scope.kind}.${scope.id}` : scope.kind;

export const NO_CONDITIONS: ConditionTree = { conditions: [] };

/** 按 `data-id` 查找墙上卡片节点：不拼属性选择器，避免 id 含特殊字符时 `querySelector` 抛错（#716）。 */
export function findCardElement(root: ParentNode | null | undefined, id: string): HTMLElement | null {
  const byAttr = findWallItem(root, id);
  if (byAttr) return byAttr;
  if (!root) return null;
  for (const node of root.querySelectorAll<HTMLElement>(".card")) {
    if (node.dataset.id === id) return node;
  }
  return null;
}

/** 记住滚动位置用的键（不在查找时）。跳到某个范围前先往这里写一张图，墙读到它为止并停在那里（#519）。 */
export const wallAnchorKey = (scope: WorkspaceScope) => `kinshoko.wall.workspace.${JSON.stringify(scope)}`;
