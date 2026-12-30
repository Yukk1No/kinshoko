import { useViewerBack } from "../shell/useNavigationHistory";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { useTranslation } from "react-i18next";
import { type KeymapAction, keymapRegistry } from "../keymap/registry";
import type { DockItem } from "../ui/Dock";
import { isMenuKey, openMenuAt } from "../ui/menuKey";
import { DarkroomMenu } from "../ui/Menu";
import { ViewerBar, type ViewerBoundary, type ViewerName } from "./ViewerBar";
import { useViewerTransition } from "./viewerTransition";
import type { ViewerStage } from "./useViewerStage";

/** 只看画时唤回顶行的那一条（px）。 */
const TOP_EDGE = 12;

/** 手指或笔直接点下去时，指针进来和按下几乎同时发生：按钮刚开始淡入，还没看清。 */
const WAKING_MS = 300;

/** 停手后会淡出的按钮：窗口按钮和开着的黑白、翻转一直看得见，不算。 */
function fades(target: EventTarget): boolean {
  const button = target instanceof Element && target.closest(".viewer-bar button");
  if (!button || button.closest(".k-win-ctrls")) return false;
  const mark = button.closest('[data-dock-id="flip"], [data-dock-id="grayscale"]');
  return !mark || button.getAttribute("aria-pressed") !== "true";
}

/**
 * 查看器的外壳（#735）：图片页与订阅页共用同一套顶栏（返回、标题、序号、上一张 / 下一张、缩放）、舞台、顶行工具、
 * 右键菜单与按键。图从哪里读（图像来源）、工具与菜单里有哪些动作由各自的 Adapter 给出：图片页是资料库参考图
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
  boundary,
  onBack,
  onStep,
  onToggleInspector,
  onKey,
  onBackKey,
  className,
  dock,
  menu,
  inspectorOpen,
  cropping = false,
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
  name: ViewerName;
  position?: { index: number; total: number };
  boundary?: ViewerBoundary;
  onBack: () => void;
  onStep?: (delta: -1 | 1) => void;
  onToggleInspector?: () => void;
  /** `back` 同顶栏的返回（先告诉查看器层再调 `onBack`）：Adapter 自己的返回键（截图大图的 Space）用它。 */
  onKey?: (action: KeymapAction | undefined, e: KeyboardEvent<HTMLElement>, back: () => void) => boolean;
  onBackKey?: () => boolean;
  className?: string;
  dock: {
    label: string;
    items: DockItem[] | ((detailsVisible: boolean) => DockItem[]);
    value: string | null;
    onSelect: (id: string, member?: string) => void;
  };
  /** 右键菜单（`MenuPopup`）。 */
  menu: ReactNode | ((details: { inspectorOpen: boolean; onToggleInspector: () => void }) => ReactNode);
  inspectorOpen?: boolean;
  cropping?: boolean;
  /** 舞台上的位图与叠在上面的东西（框选框……）。 */
  children: ReactNode;
}) {
  const { t } = useTranslation(["viewer", "common"]);
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => root.current?.focus(), []);
  const { ref: stage, geometry, stageProps, background } = viewerStage;
  const { reset, zoomAt, toggleFlip } = geometry;
  // 开合由查看器层给出；不在查看器层里时直接显示。画师按返回先告诉查看器层，它才飞回格子。
  const transition = useViewerTransition();
  const flight = transition?.attr;
  const leaving = flight === "land" || flight === "fade-out";
  // 关上后查看器还要淡出或飞回一会儿，这期间它是 inert 的：焦点若还在里面就放掉，宿主才能把焦点接回格子。
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (leaving && active instanceof HTMLElement && root.current?.contains(active)) active.blur();
  }, [leaving]);
  const [focus, setFocus] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [idle, setIdle] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const overCanvas = useRef(false);
  const wokeAt = useRef(Number.NEGATIVE_INFINITY);
  /** 这一下只用来唤回顶行：从按下到点击都不交给按钮。 */
  const swallow = useRef(false);
  const holdBack = (e: SyntheticEvent) => {
    if (!swallow.current) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const wake = () => {
    window.clearTimeout(timer.current);
    if (idle) wokeAt.current = performance.now();
    setIdle(false);
    if (overCanvas.current)
      timer.current = window.setTimeout(() => {
        if (
          !root.current?.querySelector(":focus, [aria-expanded=true], [data-popup-open]") &&
          !document.querySelector('[role="menu"]')
        )
          setIdle(true);
      }, 2000);
  };
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);
  /** 只看画时，手松着碰到最上面 12 px 就滑出顶行；平移、框选经过那里不算，免得抢走手势。 */
  const trackTopEdge = (e: PointerEvent<HTMLElement>) => {
    if (!focus || cropping || e.buttons) return;
    if (e.clientY <= TOP_EDGE) setReveal(true);
    else if (
      e.clientY > 56 &&
      (e.target as Element).closest(".viewer-stage") &&
      !root.current?.querySelector("[aria-expanded=true], [data-popup-open]")
    )
      setReveal(false);
  };
  const touchedTop = useRef(false);
  const toggleFocus = () => {
    root.current?.focus({ preventScroll: true });
    setReveal(false);
    setFocus((on) => !on);
    wake();
  };
  // F hides even a pinned inspector. Revealing it again must not toggle the saved preference off.
  const detailsVisible = !!inspectorOpen && !focus;
  const toggleDetails = () => {
    if (!onToggleInspector) return;
    if (focus) toggleFocus();
    if (!focus || !inspectorOpen) onToggleInspector();
  };
  const hidden = cropping || (focus && (!reveal || leaving));
  useLayoutEffect(() => {
    if (hidden && root.current?.querySelector(".viewer-bar :focus")) root.current.focus({ preventScroll: true });
  }, [hidden]);
  // 告诉查看器层图此刻在哪、位图读到了哪一步，飞行元素据此起落。
  const onPlaced = transition?.onPlaced;
  const { viewport, left, top, width, height, manual } = geometry;
  const src = loaded?.src ?? null;
  const settled = loaded?.settled ?? false;
  const known = !!loaded;
  useLayoutEffect(() => {
    if (!leaving && known && viewport.width > 0)
      onPlaced?.({
        rect: { x: viewport.left + left, y: viewport.top + top, width, height },
        src,
        settled,
        manual,
        grayscale,
        background,
        orientation: geometry.flipped ? "scaleX(-1)" : undefined,
      });
  }, [
    leaving,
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
    background,
    geometry.flipped,
    onPlaced,
  ]);
  const back = () => {
    // Capture the displayed bitmap before restoring the wall layout (especially in focus mode).
    // Geometry already includes the leading translate; keep the remaining centre transforms on the bitmap.
    const images = stage.current?.querySelectorAll<HTMLImageElement>(".viewer-image, .viewer-stand-in");
    const visible = images && Array.from(images).find((image) => image.style.visibility !== "hidden");
    const bitmap = visible ?? images?.[0];
    const origin = stage.current?.getBoundingClientRect() ?? viewport;
    transition?.back(
      known && viewport.width > 0
        ? {
            rect: { x: origin.left + left, y: origin.top + top, width, height },
            src: visible?.getAttribute("src") ?? src,
            settled,
            grayscale,
            background,
            focus,
            orientation: bitmap?.style.transform.replace(/^translate\([^)]+\)\s*/, ""),
          }
        : null,
    );
    onBack();
  };
  const escapeViewer = () => {
    if (!onBackKey?.()) {
      if (focus) toggleFocus();
      else back();
    }
  };
  useViewerBack(root, escapeViewer);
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
      escapeViewer();
      return;
    }
    if (onKey?.(action, e, back)) return;
    // dock 的快捷键与点按 dock 走同一处理；方向键在 dock 内只移动焦点。
    const inDock = e.target instanceof Element && !!e.target.closest(".k-dock");
    const shortcut: Partial<Record<KeymapAction, () => void>> = {
      "viewer.focus": toggleFocus,
      "viewer.fit": () => reset("fit"),
      "viewer.actual": () => reset("pixels"),
      "viewer.flip": toggleFlip,
      "viewer.zoomIn": () => zoomAt(1.25),
      "viewer.zoomOut": () => zoomAt(0.8),
      "viewer.details": toggleDetails,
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
  return (
    <DarkroomMenu value={background === "dark"}>
      <section
        ref={root}
        className={className ? `viewer ${className}` : "viewer"}
        role="region"
        aria-label={t("label")}
        tabIndex={-1}
        data-darkroom={background === "dark" || undefined}
        data-monochrome={grayscale || undefined}
        data-focus={(focus && flight !== "land") || undefined}
        data-idle={(!focus && !cropping && idle) || undefined}
        onPointerEnter={(e) => {
          overCanvas.current = !!(e.target as Element).closest(".viewer-stage");
          wake();
        }}
        onPointerMove={(e) => {
          const target = e.target as Element;
          if (!e.currentTarget.contains(target)) return;
          overCanvas.current = !!target.closest(".viewer-stage");
          wake();
          trackTopEdge(e);
        }}
        onPointerDownCapture={(e) => {
          const asleep = idle || (e.pointerType !== "mouse" && performance.now() - wokeAt.current < WAKING_MS);
          swallow.current = asleep && fades(e.target);
          touchedTop.current = e.clientY <= TOP_EDGE;
          wake();
          holdBack(e);
        }}
        onMouseDownCapture={holdBack}
        onClickCapture={(e) => {
          holdBack(e);
          swallow.current = false;
        }}
        onPointerUp={(e) => {
          // 手指没有悬停：在顶边点一下滑出，点画面收起；从画面拖到顶边不算。
          if (e.pointerType === "touch" && touchedTop.current === e.clientY <= TOP_EDGE) trackTopEdge(e);
        }}
        onPointerLeave={() => {
          overCanvas.current = false;
          wake();
        }}
        onWheelCapture={wake}
        onBlur={wake}
        onFocus={wake}
        onKeyDownCapture={() => {
          swallow.current = false;
          wake();
        }}
        onKeyDown={keyDown}
        data-flight={flight}
        inert={flight === "land" || flight === "fade-out"}
      >
        <ViewerBar
          name={name}
          position={position}
          boundary={boundary}
          onBack={back}
          onStep={onStep}
          viewer={root}
          mode={geometry.mode}
          reset={reset}
          zoomAt={zoomAt}
          scale={geometry.scale}
          hidden={hidden}
          focus={focus}
          onFocusToggle={toggleFocus}
          windowControls={inspectorOpen !== undefined && (!inspectorOpen || focus)}
          width={viewport.width}
          dock={{
            ...dock,
            items: typeof dock.items === "function" ? dock.items(detailsVisible) : dock.items,
            onSelect: (id, member) => {
              if (id === "inspector") return toggleDetails();
              if (member || id === "crop") root.current?.focus({ preventScroll: true });
              dock.onSelect(id, member);
            },
          }}
        />
        <ContextMenu.Root>
          <ContextMenu.Trigger
            render={<div className="viewer-stage" ref={stage} data-background={background} {...stageProps} />}
          >
            {children}
          </ContextMenu.Trigger>
          {typeof menu === "function"
            ? menu({ inspectorOpen: detailsVisible, onToggleInspector: toggleDetails })
            : menu}
        </ContextMenu.Root>
      </section>
    </DarkroomMenu>
  );
}
