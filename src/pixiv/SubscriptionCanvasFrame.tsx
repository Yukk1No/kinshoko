import {
  createContext,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { PanelRight } from "kubai-icons-react/line";
import { PageFrame } from "../ui/PageFrame";
import type { TopFit } from "./compass/CompassTop";
import { WindowIsland } from "../subscriptions/WindowIsland";
import { ViewReleasedContext } from "./HeldViews";
import { usePixivInspectorContext } from "./PixivInspector";

/** 只读当前去处，跳过藏起来的、盖在上面等待或正在淡出的旧面。 */
const SCROLLERS = ".pw-view:not([data-away], [data-held]) :is(.pw-wall, .pw-dir-index, .pw-results)";
/** 滚过这么多才算内容穿进了顶行。 */
const SCROLLED = 4;
/** 样式表已扣除左边距和岛间距，另外给拖窗留出 64 px。 */
const CORNER_GAP = 8;
const DRAG_SPACE = 64;

/** 名录与左岛共用预算，避免量到内容收窄后的宽度，或角岛重新挂载后沿用旧值。 */
export const TopIslandWidth = createContext<number | null>(null);

/**
 * 订阅页的画布外框（订阅页补充件 §4）：顶部是透明的 56 px（`--pw-top`），上 48 px 是拖窗带；左上的岛放当前去处的选项
 * 或搜索结果，右上的角岛放详情面板开关，查看器没开时它也是窗口控件的宿主（全窗口同一时刻只有一个宿主）；详情面板开着时
 * 开关与窗口控件都在面板里，角岛卸下。
 * 防撞雾带取中性的墙色，页面停在顶上时完全透明，内容滚进顶行（滚过 4 px）才淡入。
 * 左岛的 `--pw-corner-w` 计入角岛、右边距与拖窗空白；查看器开着时两个岛都淡出、不能聚焦。
 */
export function SubscriptionCanvasFrame({
  top,
  viewerOpen,
  viewKey,
  children,
}: {
  /** 左上岛的内容，按左岛可用宽度分档（见 `fitFor`）。没有内容时给 null。 */
  top: (fit: TopFit) => ReactNode;
  viewerOpen: boolean;
  /** 换了去处或搜索结果：重新看新的那一层滚到了哪里。 */
  viewKey: string;
  children: ReactNode;
}) {
  const page = useRef<HTMLDivElement>(null);
  const corner = useRef<HTMLDivElement>(null);
  const { t } = useTranslation("workspace");
  const inspector = usePixivInspectorContext();
  const inspectorOpen = inspector?.open ?? false;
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

  const reserved = box.corner + DRAG_SPACE;
  // 与 pixiv.css 的 .pw-top-left 对齐：左边距 16（窄时 8），岛间距 8。
  const inset = box.width < 360 ? 16 : 24;
  const room = box.width > 0 ? Math.max(0, box.width - reserved - inset) : null;
  const left = top(fitFor(room));
  return (
    <PageFrame ref={page} className="pw-page" data-scrolled={scrolled || undefined} onScrollCapture={readScroll}>
      <div className="pw-dragband" data-tauri-drag-region />
      <div className="pw-topscrim" aria-hidden="true" />
      {left && (
        <div
          className="pw-top-left"
          style={{ "--pw-corner-w": `${reserved}px` } as CSSProperties}
          data-away={viewerOpen || undefined}
          aria-hidden={viewerOpen || undefined}
          inert={viewerOpen}
        >
          <TopIslandWidth value={room}>{left}</TopIslandWidth>
        </div>
      )}
      {!inspectorOpen && (
        <WindowIsland ref={corner} viewerOpen={viewerOpen}>
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("inspector.title")}
            aria-pressed={false}
            onClick={inspector?.toggle}
          >
            <PanelRight size={18} strokeWidth={1.75} trigger="parent" />
          </button>
        </WindowIsland>
      )}
      <ViewReleasedContext value={readScroll}>{children}</ViewReleasedContext>
    </PageFrame>
  );
}

/** 原来主区 400 / 360 px 换档，扣掉常规角岛与间距 184 px 后，左岛分别有 216 / 176 px。 */
export function fitFor(room: number | null): TopFit {
  if (room === null || room >= 216) return "wide";
  return room < 176 ? "narrow" : "compact";
}
