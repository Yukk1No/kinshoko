import { type CSSProperties, type ReactNode, type Ref, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelRight } from "kubai-icons-react/line";
import { PageFrame } from "../ui/PageFrame";
import type { TopFit } from "./compass/CompassTop";
import { WinCtrls } from "../ui/WinCtrls";
import { usePixivInspectorContext } from "./PixivInspector";

/** 各去处里滚动的那一层；藏起来的去处（`data-away`）不算。 */
const SCROLLERS = ".pw-view:not([data-away]) :is(.pw-wall, .pw-artist-directory, .pw-results)";
/** 滚过这么多才算内容穿进了顶行。 */
const SCROLLED = 4;
/** 角岛离主区右边 8 px；左边的岛与它之间再留 8 px（样式表里的 24 = 左 16 + 8）。 */
const CORNER_GAP = 8;

/**
 * 订阅页的画布外框（订阅页补充件 §4）：顶部是透明的 56 px（`--pw-top`），上 48 px 是拖窗带；左上的岛放当前去处的选项
 * 或搜索结果，右上的角岛放详情面板开关，查看器没开时它也是窗口控件的宿主（全窗口同一时刻只有一个宿主）；详情面板开着时
 * 开关与窗口控件都在面板里，角岛卸下。
 * 防撞雾带取中性的墙色，页面停在顶上时完全透明，内容滚进顶行（滚过 4 px）才淡入。
 * 角岛的实际宽度写进 `--pw-corner-w`，左边的岛最多用到它左边 8 px 处；查看器开着时两个岛都淡出、不能聚焦。
 */
export function SubscriptionCanvasFrame({
  top,
  viewerOpen,
  viewKey,
  children,
}: {
  /** 左上岛的内容，按主区宽度分档（见 `fitFor`）。没有内容时给 null。 */
  top: (fit: TopFit) => ReactNode;
  viewerOpen: boolean;
  /** 换了去处或搜索结果：重新看新的那一层滚到了哪里。 */
  viewKey: string;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const corner = useRef<HTMLDivElement>(null);
  const inspectorOpen = usePixivInspectorContext()?.open ?? false;
  const [box, setBox] = useState({ width: 0, corner: 0 });
  const [scrolled, setScrolled] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies(inspectorOpen): 角岛随详情面板卸下又装上，重新量、重新观察
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const measure = () => {
      const island = corner.current;
      const next = { width: el.clientWidth, corner: island ? island.offsetWidth + CORNER_GAP : 0 };
      setBox((old) => (old.width === next.width && old.corner === next.corner ? old : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (corner.current) observer.observe(corner.current);
    return () => observer.disconnect();
  }, [inspectorOpen]);

  const readScroll = useCallback(() => {
    const el = page.current;
    if (!el) return;
    setScrolled([...el.querySelectorAll<HTMLElement>(SCROLLERS)].some((view) => view.scrollTop > SCROLLED));
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies(viewKey): 换了去处，按新的那一层重新看
  useLayoutEffect(readScroll, [readScroll, viewKey]);

  const left = top(fitFor(box.width));
  const style = box.corner > 0 ? ({ "--pw-corner-w": `${box.corner}px` } as CSSProperties) : undefined;
  return (
    <PageFrame
      ref={page}
      className="pw-page"
      style={style}
      data-scrolled={scrolled || undefined}
      onScrollCapture={readScroll}
    >
      <div className="pw-dragband" data-tauri-drag-region />
      <div className="pw-topscrim" aria-hidden="true" />
      {left && (
        <div
          className="pw-top-left"
          data-away={viewerOpen || undefined}
          aria-hidden={viewerOpen || undefined}
          inert={viewerOpen}
        >
          {left}
        </div>
      )}
      {!inspectorOpen && <WindowIsland ref={corner} viewerOpen={viewerOpen} />}
      {children}
    </PageFrame>
  );
}

/** 主区宽度对应的左上岛档位：窄于 400 px 用短文字，窄于 360 px 收成一颗按钮（订阅页补充件 §4.4）；还没量出来时按宽档。 */
export function fitFor(width: number): TopFit {
  if (width <= 0 || width >= 400) return "wide";
  return width < 360 ? "narrow" : "compact";
}

/** 右上的角岛：详情开关；查看器没开时兼作窗口按钮宿主。查看器开着时让开。 */
function WindowIsland({ viewerOpen, ref }: { viewerOpen: boolean; ref: Ref<HTMLDivElement> }) {
  const { t } = useTranslation(["workspace", "subscriptions"]);
  const inspector = usePixivInspectorContext();
  return (
    <div
      ref={ref}
      className="pw-top-island pw-corner-island"
      data-away={viewerOpen || undefined}
      aria-hidden={viewerOpen || undefined}
      inert={viewerOpen}
    >
      <button
        type="button"
        className="k-icon-btn"
        aria-label={t("workspace:inspector.title")}
        aria-pressed={false}
        onClick={inspector?.toggle}
      >
        <PanelRight size={18} strokeWidth={1.75} trigger="parent" />
      </button>
      {!viewerOpen && <WinCtrls />}
    </div>
  );
}
