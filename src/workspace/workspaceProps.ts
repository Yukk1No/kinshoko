import type { ReactNode, RefObject } from "react";
import type { SafeModeScope } from "../bindings/SafeModeScope";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { Section } from "../shell/Rail";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import type { CaptureRequest, CaptureRequestHandled, OpenReference } from "../desktop/captureRequest";

/** 工作区（LibraryWorkspace）的属性。 */
export type WorkspaceProps = {
  captureRequest?: CaptureRequest | null;
  onCaptureRequestHandled?: CaptureRequestHandled;
  /** 截图侧栏“在图库里查看”：在查看器里打开收藏成的参考图。 */
  onOpenReference?: OpenReference;
  referenceRequest?: ReferenceRequest | null;
  /** 订阅页“在图库里查看”（#956）：后端已按当前安全模式核验过的参考图，直接在查看器里打开，不再读一次。 */
  cardRequest?: { card: WorkspaceCard; stamp: number } | null;
  section: Section;
  /** 图库是不是当前正在去的页面。订阅翻上来时，图库仍挂着但不能用旧返回。 */
  returnActive: boolean;
  /** 窄窗口里自动收起、恢复侧栏，以及点开浮起的侧栏后收回。 */
  onPaneOpen: (open: boolean) => void;
  onOpenBrowse: () => void;
  libraryControls: ReactNode;
  /** 新建资料库表单打开时只隐藏工作区，继续接收导入事件。 */
  hidden: boolean;
  /** 与订阅页换页时图片页怎么动（usePageSwap）：往上让开，或从上面落回原位。 */
  swapUnder?: "leave" | "return" | null;
  /** 查询资料库用的安全模式视角：开启当即生效，关闭等后端确认（#183）。 */
  safe: boolean;
  /** 安全模式作用的分级起点（#223 / #711）；读到设置前默认 `questionable`。 */
  safeModeScope?: SafeModeScope;
  /** 资料库确认安全模式已切换（`safeModeChanged`）。 */
  onSafeChanged: (on: boolean) => void;
  showApproxSource: boolean;
  /** 设置“切换安全模式时保留选择”；关闭时切换即清空选择和来源面板。 */
  keepSelectionOnSafe: boolean;
  /** 本设备保存的详情面板宽度（#157）；没拖过时为 undefined。 */
  inspectorWidth?: number;
  density: number;
  onDensity: (density: number) => void;
  /** 拖动松手、双击或方向键定下的详情面板宽度。 */
  onInspectorWidth: (width: number) => void;
  /** 详情面板是否打开：本设备记住，只由画师亲手开合。 */
  inspectorShown: boolean;
  onInspectorShown: (open: boolean) => void;
  /** 顶栏下方的提示（运行时、旧名称、更新、备份提醒）。 */
  /** 侧栏图库标题菜单“从列表移除”之后（#114）。 */
  onLibraryRemoved?: (libraryId: string) => void;
  /** 侧栏移除图库后点“撤销”：按原位置重新登记。 */
  onLibraryRestore?: (root: string) => Promise<void>;
  /** 设置里或打标圆钮右键“查看”没有完成自动标签的图（#475）：变了就回到全部图库，筛出这些图。 */
  unfinishedTaggingRequest?: number;
};

/** 已经做过的一次性请求。放在图片页的错误边界外面：重试后做过的不再做一次，出错期间新来的不漏掉。 */
export type ServedRequests = {
  reference: RefObject<WorkspaceProps["referenceRequest"]>;
  card: RefObject<WorkspaceProps["cardRequest"]>;
  unfinishedTagging: RefObject<number>;
};
