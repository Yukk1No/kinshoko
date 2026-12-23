import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Move, Scan } from "kubai-icons-react/line";
import { useTranslation } from "react-i18next";
import { type KeymapAction, keymapRegistry } from "../keymap/registry";
import type { DockItem } from "../ui/Dock";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { useDebouncedStatus } from "../ui/useDebouncedStatus";
import { ViewerBar } from "./ViewerBar";
import { ViewerDock } from "./ViewerDock";
import { useViewerTransition } from "./viewerTransition";
import type { ViewerStage } from "./useViewerStage";

/** 键盘或平移托盘单次平移的 CSS 像素步长。 */
const PAN_STEP = 64;

/**
 * 查看器的外壳（#735）：图片页与订阅页共用同一套顶栏（返回、标题、序号、上一张 / 下一张、缩放）、舞台、底部 Dock、
 * 右键菜单与按键。图从哪里读（图像来源）、Dock 与菜单里有哪些动作由各自的 Adapter 给出：图片页是资料库参考图
 * （钉住、复制、回收站……），订阅页是 pixiv 作品（收藏、在 pixiv 打开）。
 *
 * 开合（飞出、飞回、淡入淡出）由外面的 `ViewerLayer` 经 `useViewerTransition` 给出，Adapter 不传。
 *
 * 外壳自己处理的按键：返回、适合窗口、100%、翻转、放大缩小、详情、上一张 / 下一张、菜单键。`onKey` 先看，
 * 返回 true 表示 Adapter 已处理；`onBackKey` 返回 true 表示这一下返回已被 Adapter 用掉（例如先取消框选）。
 */
export function ViewerShell({
  stage: viewerStage,
  loaded,
  grayscale = false,
  name,
  position,
  onBack,
  onStep,
  onToggleInspector,
  onKey,
  onBackKey,
  className,
  dock,
  menu,
  barEnd,
  dragRegion,
  children,
}: {
  /** 舞台（`useViewerStage`）：图怎么摆、手势、背景。 */
  stage: ViewerStage;
  /**
   * 位图读到了哪一步：`src` 是已读完、可以拿来飞回的位图，`settled` 为真表示不会再变（读完或失败）。
   * 还不知道原始像素时给 null，外壳不报告图的位置。不在查看器层里时不用给。
   */
  loaded?: { src: string | null; settled: boolean } | null;
  /** 黑白预览开着（图片页）：随图的位置一起告诉查看器层，飞行元素跟着黑白。 */
  grayscale?: boolean;
  name: string | null;
  position?: { index: number; total: number };
  onBack: () => void;
  onStep?: (delta: -1 | 1) => void;
  onToggleInspector?: () => void;
  /** `back` 同顶栏的返回（先告诉查看器层再调 `onBack`）：Adapter 自己的返回键（截图大图的 Space）用它。 */
  onKey?: (action: KeymapAction | undefined, e: KeyboardEvent<HTMLElement>, back: () => void) => boolean;
  onBackKey?: () => boolean;
  className?: string;
  dock: { label: string; items: DockItem[]; value: string | null; onSelect: (id: string, member?: string) => void };
  /** 右键菜单（`MenuPopup`）。 */
  menu: ReactNode;
  /** 顶栏右端追加的控件（订阅页放窗口按钮）；图片页不传，行为不变。 */
  barEnd?: ReactNode;
  /** 真值时顶栏空白处拖动窗口（订阅页）；图片页不传。 */
  dragRegion?: boolean;
  /** 舞台上的位图与叠在上面的东西（框选框……）。 */
  children: ReactNode;
}) {
  const { t } = useTranslation(["viewer", "common"]);
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => root.current?.focus(), []);
  const { ref: stage, geometry, stageProps, background } = viewerStage;
  const { reset, panBy, zoomAt, toggleFlip, canPan } = geometry;
  const { status: panStatus, announce: announcePan } = useDebouncedStatus();
  const pan = (dx: number, dy: number, immediate = false) => {
    panBy(dx, dy);
    announcePan(
      t("pan.status", { x: Math.round(geometry.offset.x + dx), y: Math.round(geometry.offset.y + dy) }),
      immediate,
    );
  };
  const resetFit = (immediate = false) => {
    reset("fit");
    announcePan(t("pan.resetStatus"), immediate);
  };
  // 开合由查看器层给出；不在查看器层里时直接显示。画师按返回先告诉查看器层，它才飞回格子。
  const transition = useViewerTransition();
  const flight = transition?.attr;
  const leaving = flight === "land" || flight === "fade-out";
  // 关上后查看器还要淡出或飞回一会儿，这期间它是 inert 的：焦点若还在里面就放掉，宿主才能把焦点接回格子。
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (leaving && active instanceof HTMLElement && root.current?.contains(active)) active.blur();
  }, [leaving]);
  const back = () => {
    transition?.back();
    onBack();
  };
  // 告诉查看器层图此刻在哪、位图读到了哪一步，飞行元素据此起落。
  const onPlaced = transition?.onPlaced;
  const { viewport, left, top, width, height, manual } = geometry;
  const src = loaded?.src ?? null;
  const settled = loaded?.settled ?? false;
  const known = !!loaded;
  useLayoutEffect(() => {
    if (known && viewport.width > 0)
      onPlaced?.({
        rect: { x: viewport.left + left, y: viewport.top + top, width, height },
        src,
        settled,
        manual,
        grayscale,
      });
  }, [
    known,
    viewport.width,
    viewport.left,
    viewport.top,
    left,
    top,
    width,
    height,
    src,
    settled,
    manual,
    grayscale,
    onPlaced,
  ]);
  const keyDown = (e: KeyboardEvent<HTMLElement>) => {
    // 右键菜单渲染在 portal 里，按键仍沿 React 树冒泡到这里：菜单里的按键归菜单处理。
    if (e.target instanceof Element && e.target.closest("[role='menu']")) return;
    if (isMenuKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      if (stage.current) openMenuAt(stage.current);
      return;
    }
    const action = keymapRegistry.match(e.nativeEvent, "viewer")?.action;
    if (action === "viewer.back") {
      e.preventDefault();
      e.stopPropagation();
      if (!onBackKey?.()) back();
      return;
    }
    if (onKey?.(action, e, back)) return;
    // dock 的快捷键与点按 dock 走同一处理；方向键在 dock 内只移动焦点。
    const inDock = e.target instanceof Element && !!e.target.closest(".k-dock");
    const shortcut: Partial<Record<KeymapAction, () => void>> = {
      "viewer.fit": () => resetFit(true),
      "viewer.actual": () => reset("pixels"),
      "viewer.flip": toggleFlip,
      "viewer.zoomIn": () => zoomAt(1.25),
      "viewer.zoomOut": () => zoomAt(0.8),
      "viewer.panUp": () => pan(0, PAN_STEP),
      "viewer.panDown": () => pan(0, -PAN_STEP),
      "viewer.panLeft": () => pan(PAN_STEP, 0),
      "viewer.panRight": () => pan(-PAN_STEP, 0),
      "viewer.details": () => onToggleInspector?.(),
    };
    const run = action ? shortcut[action] : undefined;
    if (run) {
      e.preventDefault();
      run();
      return;
    }
    if ((action === "viewer.previous" || action === "viewer.next") && !inDock && position && onStep) {
      e.preventDefault();
      const delta = action === "viewer.previous" ? -1 : 1;
      const next = position.index + delta;
      if (next >= 0 && next < position.total) onStep(delta);
    }
  };
  const panItem: DockItem = {
    id: "pan",
    label: t("pan.label"),
    icon: <Move size={19} strokeWidth={1.75} trigger="parent" />,
    trayKeepOpen: true,
    tray: [
      { id: "left", label: t("pan.left"), icon: <ArrowLeft size={16} strokeWidth={1.75} trigger="parent" /> },
      { id: "up", label: t("pan.up"), icon: <ArrowUp size={16} strokeWidth={1.75} trigger="parent" /> },
      { id: "down", label: t("pan.down"), icon: <ArrowDown size={16} strokeWidth={1.75} trigger="parent" /> },
      { id: "right", label: t("pan.right"), icon: <ArrowRight size={16} strokeWidth={1.75} trigger="parent" /> },
      { id: "fit", label: t("tools.fit"), icon: <Scan size={16} strokeWidth={1.75} trigger="parent" /> },
    ],
  };
  const dockItems: DockItem[] = (() => {
    if (!canPan) return dock.items;
    const sepIndex = dock.items.indexOf("sep");
    if (sepIndex < 0) return [panItem, ...dock.items];
    return [...dock.items.slice(0, sepIndex), panItem, ...dock.items.slice(sepIndex)];
  })();
  const onDockSelect = (id: string, member?: string) => {
    if (id === "pan" && member) {
      if (member === "left") pan(PAN_STEP, 0, true);
      else if (member === "right") pan(-PAN_STEP, 0, true);
      else if (member === "up") pan(0, PAN_STEP, true);
      else if (member === "down") pan(0, -PAN_STEP, true);
      else if (member === "fit") resetFit(true);
      return;
    }
    dock.onSelect(id, member);
  };
  return (
    <section
      ref={root}
      className={className ? `viewer ${className}` : "viewer"}
      role="region"
      aria-label={t("label")}
      tabIndex={-1}
      onKeyDown={keyDown}
      data-flight={flight}
      inert={flight === "land" || flight === "fade-out"}
    >
      <span className="sr-only" role="status">
        {panStatus}
      </span>
      <ViewerBar
        name={name}
        position={position}
        onBack={back}
        onStep={onStep}
        viewer={root}
        zoomAt={zoomAt}
        scale={geometry.scale}
        barEnd={barEnd}
        dragRegion={dragRegion}
      />
      <ContextMenu.Root>
        <ContextMenu.Trigger
          render={<div className="viewer-stage" ref={stage} data-background={background} {...stageProps} />}
        >
          {children}
          <ViewerDock
            viewport={geometry.viewport}
            flight={flight}
            label={dock.label}
            value={dock.value}
            items={dockItems}
            onSelect={onDockSelect}
            restoreDetailsFocus={() => {
              const viewer = root.current;
              (
                viewer?.querySelector<HTMLButtonElement>('[data-dock-id="inspector"] button:not(:disabled)') ?? viewer
              )?.focus({ preventScroll: true });
            }}
          />
        </ContextMenu.Trigger>
        {menu}
      </ContextMenu.Root>
    </section>
  );
}
