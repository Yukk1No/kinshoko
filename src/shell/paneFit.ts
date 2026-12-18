import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { escapeKey } from "../keymap/escape";
import { INSPECTOR_WIDTH } from "./InspectorResizer";

/** 侧栏宽度：平时 256，窗口窄时最窄让到 200。 */
export const SIDEBAR_WIDTH = { initial: 256, min: 200 } as const;
/**
 * 侧栏不并排（没固定，或窗口太窄）时留在左边的把手占的宽度：把手 `--sidebar-handle`（两个 `--r`，24）
 * 加右边 8 px 桌面。侧栏在把手上面抽出、盖在图片墙上，墙宽不随开合变化。
 */
export const SIDEBAR_HANDLE = 32;
/** 主区（顶栏与图片墙）至少留这么宽；最小窗口 640 − 栏 56 − 详情最窄 280 之后还剩 304。 */
export const MAIN_MIN = 300;

/**
 * 侧栏和详情面板都缩到最窄，主区仍不够 MAIN_MIN：侧栏这时不再并排，收起，点开时浮在图片墙上。
 * `body` 是栏右边的工作区宽度，`inspector` 是详情面板的宽度（关着为 0）。
 */
export function isNarrow(body: number, inspector: number): boolean {
  return body > 0 && body < SIDEBAR_WIDTH.min + (inspector ? INSPECTOR_WIDTH.min : 0) + MAIN_MIN;
}

/** 查看器至少留这么宽：最窄的窗口（640）在最大缩放（200%）下，查看器原本就是这么宽，上一张 / 下一张都点得到。 */
export const VIEWER_MIN = 96;

/**
 * 浮在主区上的详情面板画多宽。尽量不窄于 280，标题行才放得下标题与窗口按钮；
 * 但右边让给面板之后，主区左边至少还给查看器留 VIEWER_MIN，也不比原来的宽度更窄。
 */
export function floatingInspectorWidth(body: number, inspector: number): number {
  return Math.min(Math.max(inspector, Math.min(INSPECTOR_WIDTH.min, body - VIEWER_MIN)), body);
}

/** 工作区连最窄的详情面板与主区都并排放不下时，详情面板浮在主区上面，不再扣主区的宽度。 */
export function inspectorFloats(body: number): boolean {
  return body > 0 && body < INSPECTOR_WIDTH.min + MAIN_MIN;
}

/**
 * 窄窗口里侧栏与详情面板实际画多宽。主区不够 MAIN_MIN 时，两边按各自还能让出的宽度
 * （侧栏 256 − 200，详情 保存的宽度 − 280）配比一起变窄；侧栏不并排时，详情自己让到 280 为止。
 * 只改画出来的宽度，保存的详情宽度不变，窗口变宽后回到原样。
 */
export function fitPanes(body: number, inspector: number, sidebar: boolean): { sidebar: number; inspector: number } {
  if (body <= 0) return { sidebar: sidebar ? SIDEBAR_WIDTH.initial : 0, inspector };
  if (!sidebar)
    return { sidebar: 0, inspector: inspector && Math.max(INSPECTOR_WIDTH.min, Math.min(inspector, body - MAIN_MIN)) };
  const short = SIDEBAR_WIDTH.initial + inspector + MAIN_MIN - body;
  if (short <= 0) return { sidebar: SIDEBAR_WIDTH.initial, inspector };
  const sidebarSlack = SIDEBAR_WIDTH.initial - SIDEBAR_WIDTH.min;
  const inspectorSlack = Math.max(inspector - INSPECTOR_WIDTH.min, 0);
  const sidebarCut = Math.min(sidebarSlack, Math.round((short * sidebarSlack) / (sidebarSlack + inspectorSlack)));
  const inspectorCut = Math.min(inspectorSlack, short - sidebarCut);
  return { sidebar: SIDEBAR_WIDTH.initial - sidebarCut, inspector: inspector - inspectorCut };
}

/** 图片页的详情面板是否浮起：窄到这一步时侧栏一定是抽屉，左边留着把手，主区按扣掉把手的宽度算。 */
export function workspaceInspectorFloats(body: number): boolean {
  return inspectorFloats(body - SIDEBAR_HANDLE);
}

/**
 * 图片页的详情面板画多宽。浮起时盖在主区上；侧栏固定、开着且放得下时排在并排的侧栏旁；
 * 否则侧栏是抽屉，左边只留着把手。`sidebarPinnedOpen`：侧栏固定且开着。
 */
export function fitInspector(body: number, inspector: number, sidebarPinnedOpen: boolean): number {
  const beside = body - SIDEBAR_HANDLE;
  if (inspectorFloats(beside)) return floatingInspectorWidth(beside, inspector);
  return sidebarPinnedOpen && !isNarrow(body, inspector)
    ? fitPanes(body, inspector, true).inspector
    : fitPanes(beside, inspector, false).inspector;
}

/** 元素的内容宽度，跟着窗口变化；还没挂上时为 0。 */
export function useWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/**
 * 工作区侧栏并排还是抽屉（design/ui-system/window-frame-and-sidebar.md“侧栏的固定与抽屉”）。
 * 固定且放得下时并排（`docked`），占墙的宽度；其余时候侧栏收成左边的把手，点开时从把手上抽出、盖在图片墙上（`floating`），
 * 墙宽不随开合变化。收起一张并排的侧栏就是取消固定；窗口变窄到并排放不下时侧栏自动收起，这不算取消固定，变宽后回到收起前的开合。
 */
export function usePaneFold({
  body,
  inspector,
  inspectorTemporarilyHidden = false,
  paneOpen,
  onPaneOpen,
  pinned = true,
  onPinned,
  hidden = false,
}: {
  body: number;
  /** 详情面板的宽度，关着为 0。 */
  inspector: number;
  inspectorTemporarilyHidden?: boolean;
  paneOpen: boolean;
  onPaneOpen: (open: boolean) => void;
  /** 侧栏固定在墙边（并排）；没固定时是抽屉。 */
  pinned?: boolean;
  onPinned?: (pinned: boolean) => void;
  /** 工作区藏着（还没有图库、订阅页盖着）：这时的收起是那一页的事，不算取消固定。 */
  hidden?: boolean;
}): { sidebar: number; floating: boolean; docked: boolean; pinnable: boolean } {
  const narrow = isNarrow(body, inspector);
  /** 变窄前侧栏开着没有；不窄时为 null。 */
  const before = useRef<boolean | null>(null);
  // 画出来之前就收起，免得侧栏先浮起来闪一下。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在变窄、变宽的那一刻处理；开合本身变了不能再触发，否则窄时点开会立刻被收起
  useLayoutEffect(() => {
    if (narrow && before.current === null) {
      before.current = paneOpen;
      if (paneOpen) onPaneOpen(false);
    } else if (!narrow && before.current !== null) {
      if (before.current !== paneOpen) onPaneOpen(before.current);
      before.current = null;
    }
  }, [narrow]);
  // 临时让出详情面板时只调整排版，不能把恢复详情面板当成窗口变窄而收起焦点所在的侧栏。
  const visibleWidth = inspectorTemporarilyHidden ? 0 : inspector;
  const fits = !isNarrow(body, visibleWidth);
  const floating = paneOpen && (!pinned || !fits);
  const docked = paneOpen && !floating;
  // 并排的侧栏被收起（收起按钮、Ctrl B、点当前的图标）：以后从把手上抽出来。窗口变窄时的自动收起不算。
  const wasDocked = useRef(docked);
  useLayoutEffect(() => {
    if (wasDocked.current && !paneOpen && !narrow && !hidden) onPinned?.(false);
    wasDocked.current = docked;
  });
  return { sidebar: docked ? fitPanes(body, visibleWidth, true).sidebar : 0, floating, docked, pinnable: fits };
}

type FloatEscapePane = "sidebar" | "inspector";

type FloatEscapeRegistration = {
  pane: FloatEscapePane;
  order: number;
  close: () => void;
  focusInside: () => boolean;
  restoreFocus: () => void;
};

const floatEscapes = new Map<object, FloatEscapeRegistration>();
let floatEscapeOrder = 0;
/** 详情面板压在主区内容上面，侧栏压在另一边上：同时浮起时先收详情面板，再收侧栏。 */
const FLOAT_ESCAPE_PRIORITY: Record<FloatEscapePane, number> = { sidebar: 0, inspector: 1 };

function floatEscapeKey(event: KeyboardEvent) {
  if (!escapeKey(event)) return;
  const top = [...floatEscapes.values()].sort(
    (a, b) => FLOAT_ESCAPE_PRIORITY[b.pane] - FLOAT_ESCAPE_PRIORITY[a.pane] || b.order - a.order,
  )[0];
  if (!top) return;
  // 面板马上变成 inert：焦点原来在里面时先交出去，不掉到 body。
  if (top.focusInside()) top.restoreFocus();
  top.close();
}

function listenFloatEscape() {
  if (floatEscapes.size === 1) document.addEventListener("keydown", floatEscapeKey);
}

function unlistenFloatEscape() {
  if (floatEscapes.size === 0) document.removeEventListener("keydown", floatEscapeKey);
}

/**
 * 浮起的面板按 Esc 收回。点开侧栏的按钮、栏或 Ctrl B 都不把焦点移进侧栏，所以在文档上听；
 * 里面的弹出层已经用掉的 Esc（defaultPrevented）与输入法选字中的 Esc 都不算（escapeKey）。
 * 多个面板同时浮起时由一个文档监听按上面的优先顺序收，一轮只收一层。
 */
export function useFloatEscape(
  floating: boolean,
  onClose: () => void,
  {
    disabled = false,
    pane = "sidebar",
    focusWithin = null,
    restoreFocus,
  }: {
    /** 更高的一层（例如查看器）要先接 Esc 时暂停这个浮层。 */
    disabled?: boolean;
    /** 同时浮起时详情面板先于侧栏收起。 */
    pane?: FloatEscapePane;
    /** 收起前焦点在这个元素里时，先调用 restoreFocus。 */
    focusWithin?: HTMLElement | null;
    restoreFocus?: () => void;
  } = {},
) {
  const closeFloat = useEffectEvent(onClose);
  const restoreFloatFocus = useEffectEvent(() => restoreFocus?.());
  const active = floating && !disabled;
  useEffect(() => {
    if (!active) return;
    const token = {};
    floatEscapeOrder += 1;
    floatEscapes.set(token, {
      pane,
      order: floatEscapeOrder,
      close: closeFloat,
      focusInside: () => {
        const focused = document.activeElement;
        return focusWithin !== null && focused instanceof HTMLElement && focusWithin.contains(focused);
      },
      restoreFocus: restoreFloatFocus,
    });
    listenFloatEscape();
    return () => {
      floatEscapes.delete(token);
      unlistenFloatEscape();
    };
  }, [active, pane, focusWithin]);
}
