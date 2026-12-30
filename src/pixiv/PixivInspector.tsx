import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import type { Artist } from "../bindings/Artist";
import type { PixivWork } from "../bindings/PixivWork";
import { InspectorFrame, useInspectorDrag } from "../shell/InspectorFrame";
import { fitPanes, inspectorFloats, useFloatEscape, useWidth } from "../shell/paneFit";
import { type PanelSlide, usePanelSlide } from "../shell/usePanelSlide";
import { focusWallCard } from "../wall/wallFocus";
import { InspectorEmpty } from "../workspace/InspectorEmpty";
import { useInspectorShortcut } from "../workspace/useInspectorShortcut";
import { ManyDetails, PageDetails, WorkDetails } from "./PixivInspectorDetails";
import type { Collecting } from "./useCollect";

/** 详情面板的开合与宽度：与图片页共用同一份设置（只由画师亲手开合，选中作品不会打开它）。 */
export type InspectorControl = {
  shown: boolean;
  onShown: (open: boolean) => void;
  width?: number;
  onWidth: (width: number) => void;
  /** 订阅页正在淡出：I 键交给图片页。 */
  disabled?: boolean;
};

/**
 * 眼下这面墙选中的作品，以及点画师名去哪（画师页自己的墙上没有，画师名不可点）。
 */
export type InspectorReport = {
  works: PixivWork[];
  /** 选中的是托盘里同一件作品的这几页（#734，从 0 起）；选中作品时为空。 */
  pages?: number[] | null;
  pagesByWork?: ReadonlyMap<string, number[]>;
  onArtist?: (artist: Artist) => void;
};

type InspectorContextValue = {
  open: boolean;
  toggle: () => void;
  /** 面板开合时墙按终点宽度排；拖动边缘时墙不逐帧重排。 */
  settle: PanelSlide | null;
  holdReflow: boolean;
  /** 墙报告自己的选择；`null` 表示这面墙不再提供（卸载了）。 */
  report: (owner: object, report: InspectorReport | null) => void;
  /** 直达作品报告自己（它不在墙上，也不改墙上的选择）：报着时面板显示它，交还后就是墙这时的选择。 */
  reportDirect: (owner: object, report: InspectorReport | null) => void;
  /** 有一面墙开着查看器（#735）：右下角的头像圆钮让开，I 键交给查看器。 */
  viewerOpen: boolean;
  /** 墙报告自己的查看器开着没有；卸载时报 false。 */
  reportViewer: (owner: object, open: boolean) => void;
  /** 浮起的详情面板元素：右下角通知避开它的左边界。 */
  panelElement: HTMLElement | null;
  panelFloating: boolean;
};

const InspectorContext = createContext<InspectorContextValue | null>(null);

export function usePixivInspectorContext(): InspectorContextValue | null {
  return useContext(InspectorContext);
}

/**
 * 这面墙是不是画师眼下看着的那一面：新作与推荐那面墙换到别的去处时还挂着，只是藏起来，这时它的选择不进详情面板。
 */
export const WallActiveContext = createContext(true);

const NO_REPORT: InspectorReport = { works: [] };

/**
 * 订阅页的详情面板（#733）：开合、宽度、I 键与图片页同一套规则；内容是眼下这面墙选中的 pixiv 作品。
 * `frame` 把页面主区与面板并排放（面板是主区旁边的另一张纸）；不给时两者直接相邻。
 */
export function PixivInspectorProvider({
  control,
  collecting,
  frame,
  children,
}: {
  control?: InspectorControl;
  collecting: Collecting;
  frame?: (page: ReactNode, panel: ReactNode) => ReactNode;
  children: ReactNode;
}) {
  // 单独渲染订阅页（单测）时没有共用设置，开合与宽度只记在这里。
  const [localShown, setLocalShown] = useState(false);
  const [localWidth, setLocalWidth] = useState<number | undefined>(undefined);
  const shown = control ? control.shown : localShown;
  const onShown = control ? control.onShown : setLocalShown;
  const savedWidth = control ? control.width : localWidth;
  const onWidth = control ? control.onWidth : setLocalWidth;

  const [element, setElement] = useState<HTMLElement | null>(null);
  const drag = useInspectorDrag(savedWidth);
  const bodyWidth = useWidth(element?.parentElement ?? null);
  // 窄窗口里面板让位，主区不低于 300；再窄就浮在主区上面，不占主区宽度。保存的宽度不变。订阅页没有侧栏。
  const floating = inspectorFloats(bodyWidth);
  const shownWidth = floating ? Math.min(drag.width, bodyWidth) : fitPanes(bodyWidth, drag.width, false).inspector;
  const settle = usePanelSlide(floating ? null : element, shown ? shownWidth : 0);

  const [current, setCurrent] = useState<{ owner: object; report: InspectorReport } | null>(null);
  const report = useCallback((owner: object, next: InspectorReport | null) => {
    setCurrent((prev) => (next ? { owner, report: next } : prev?.owner === owner ? null : prev));
  }, []);
  // 单独一格，不占墙那一格：墙的选择没变就不会再报一次，占了便还不回来。
  const [direct, setDirect] = useState<{ owner: object; report: InspectorReport } | null>(null);
  const reportDirect = useCallback((owner: object, next: InspectorReport | null) => {
    setDirect((prev) => (next ? { owner, report: next } : prev?.owner === owner ? null : prev));
  }, []);
  const [viewerOwner, setViewerOwner] = useState<object | null>(null);
  const reportViewer = useCallback((owner: object, open: boolean) => {
    setViewerOwner((prev) => (open ? owner : prev === owner ? null : prev));
  }, []);
  const viewerOpen = viewerOwner !== null;
  const toggle = useCallback(() => onShown(!shown), [onShown, shown]);
  const restoreFocus = () => {
    const body = element?.parentElement ?? null;
    if (focusWallCard(body, { fallbackFirst: true })) return;
    window.setTimeout(() => {
      body?.querySelector<HTMLButtonElement>(".pw-corner-island .k-icon-btn")?.focus({ preventScroll: true });
    }, 0);
  };
  // 查看器开着时由它自己响应 I 与 Esc（同图片页）。
  useInspectorShortcut(toggle, (control?.disabled ?? false) || viewerOpen);
  useFloatEscape(shown && floating, () => onShown(false), {
    pane: "inspector",
    disabled: (control?.disabled ?? false) || viewerOpen,
    focusWithin: element,
    restoreFocus,
  });

  const value = useMemo<InspectorContextValue>(
    () => ({
      open: shown,
      toggle,
      settle,
      holdReflow: drag.resizing,
      report,
      reportDirect,
      viewerOpen,
      reportViewer,
      panelElement: element,
      panelFloating: floating,
    }),
    [shown, toggle, settle, drag.resizing, report, reportDirect, viewerOpen, reportViewer, element, floating],
  );
  const { works, pages, pagesByWork, onArtist } = (direct ?? current)?.report ?? NO_REPORT;

  const panel = (
    <InspectorFrame
      ref={setElement}
      className="pw-inspector"
      open={shown}
      floating={floating}
      drag={drag}
      onWidth={onWidth}
      onCollapse={() => onShown(false)}
      onRestoreFocus={restoreFocus}
      // 宽度写在面板自己身上：图片页的详情面板还挂着，把宽度写在 :root 上。
      width={shownWidth}
    >
      {shown &&
        (works.length === 0 ? (
          <InspectorEmpty />
        ) : works.length === 1 && pages?.length ? (
          <PageDetails
            key={`${works[0].id}:${pages.join(",")}`}
            work={works[0]}
            pages={pages}
            onArtist={onArtist}
            collecting={collecting}
          />
        ) : works.length === 1 ? (
          <WorkDetails key={works[0].id} work={works[0]} collecting={collecting} onArtist={onArtist} />
        ) : (
          <ManyDetails pagesByWork={pagesByWork} works={works} collecting={collecting} />
        ))}
    </InspectorFrame>
  );

  return (
    <InspectorContext value={value}>
      {frame ? (
        frame(children, panel)
      ) : (
        <>
          {children}
          {panel}
        </>
      )}
    </InspectorContext>
  );
}
