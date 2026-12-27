import { ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus } from "kubai-icons-react/line";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { Tip } from "../ui/Tip";

// 查看器顶栏（返回、标题、序号、缩放），原样从 Viewer.tsx 移出。

type Props = {
  name: string | null;
  position?: { index: number; total: number };
  onBack: () => void;
  onStep?: (delta: -1 | 1) => void;
  viewer: RefObject<HTMLElement | null>;
  zoomAt: (factor: number) => void;
  /** 显示尺寸与原图像素之比。 */
  scale: number;
  /** 顶栏右端追加的控件（订阅页放窗口按钮）；图片页不传。 */
  barEnd?: ReactNode;
  /** 真值时顶栏空白处拖动窗口（订阅页）；图片页不传，行为不变。 */
  dragRegion?: boolean;
};

function fitViewerBar(bar: HTMLElement, title: HTMLElement, hasTitle: boolean, hasPosition: boolean) {
  if (!bar.clientWidth) return;
  bar.removeAttribute("data-nav-wrap");
  bar.removeAttribute("data-zoom-collapsed");
  bar.removeAttribute("data-index-collapsed");
  bar.removeAttribute("data-title-collapsed");
  const titleWidth = title.clientWidth;
  const minimumTitleWidth = 3 * parseFloat(getComputedStyle(title).fontSize);
  if (hasTitle && title.scrollWidth > titleWidth && titleWidth < minimumTitleWidth) {
    bar.setAttribute("data-title-collapsed", "");
  }
  const contentEnd = bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight);
  const overflows = () => {
    const last = [...bar.children].findLast((child) => getComputedStyle(child).display !== "none");
    return last && last.getBoundingClientRect().right > contentEnd + 0.5;
  };
  if (bar.closest(".pw-viewer")) {
    // 订阅页的窗口按钮不能跟导航一起换行。
    if (overflows()) bar.setAttribute("data-zoom-collapsed", "");
    if (overflows()) bar.setAttribute("data-index-collapsed", "");
  } else if (hasPosition && overflows()) {
    bar.setAttribute("data-nav-wrap", "");
  }
}

export function ViewerBar({ name, position, onBack, onStep, viewer, zoomAt, scale, barEnd, dragRegion }: Props) {
  const { t } = useTranslation(["viewer", "common"]);
  const barRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const previousDisabled = !!position && position.index <= 0;
  const nextDisabled = !!position && position.index >= position.total - 1;
  const hasBarEnd = !!barEnd;
  const counter = position ? `${formatNumber(position.index + 1)} / ${formatNumber(position.total)}` : null;

  useLayoutEffect(() => {
    const bar = barRef.current;
    const title = titleRef.current;
    if (!bar?.closest(".app-main.main, .pw-viewer") || !title) return;
    const fit = () => fitViewerBar(bar, title, !!name, counter !== null);
    fit();
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(bar);
    if (hasBarEnd && bar.lastElementChild) observer.observe(bar.lastElementChild);
    for (const child of bar.querySelectorAll(".viewer-back, .viewer-index, .viewer-zoom")) observer.observe(child);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [counter, name, hasBarEnd]);

  useLayoutEffect(() => {
    const root = viewer.current;
    if (!root) return;
    const focused = root.ownerDocument.activeElement;
    if ((previousDisabled && focused === previous.current) || (nextDisabled && focused === next.current)) {
      root.focus();
    }
  }, [previousDisabled, nextDisabled, viewer]);

  return (
    <header ref={barRef} className="viewer-bar" data-tauri-drag-region={dragRegion ? "" : undefined}>
      <button
        type="button"
        className="k-btn is-quiet viewer-back"
        aria-label={t("backLabel")}
        onClick={onBack}
        data-kubai-trigger
      >
        <ArrowLeft size={16} trigger="parent" strokeWidth={1.75} />
        <span className="k-label">{t("back")}</span>
      </button>
      <Tip label={name}>
        <span ref={titleRef} className="viewer-title">
          {name}
        </span>
      </Tip>
      {position && (
        <>
          <span className="viewer-index">{counter}</span>
          <div className="viewer-navigation">
            <Tip label={t("previous")} keys="←">
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("previous")}
                ref={previous}
                disabled={previousDisabled}
                onClick={() => onStep?.(-1)}
                data-kubai-trigger
              >
                <ChevronLeft size={13} trigger="parent" strokeWidth={2} />
              </button>
            </Tip>
            <Tip label={t("next")} keys="→">
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("next")}
                ref={next}
                disabled={nextDisabled}
                onClick={() => onStep?.(1)}
                data-kubai-trigger
              >
                <ChevronRight size={13} trigger="parent" strokeWidth={2} />
              </button>
            </Tip>
          </div>
        </>
      )}
      <span className="k-grow" />
      <div className="viewer-zoom" data-viewer-zoom>
        <Tip label={t("zoomOut")} keys="-">
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("zoomOut")}
            onClick={() => zoomAt(0.8)}
            data-kubai-trigger
          >
            <Minus size={15} trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
        <output aria-label={t("zoomLevel")}>{Math.round(scale * 100)}%</output>
        <Tip label={t("zoomIn")} keys="+">
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("zoomIn")}
            onClick={() => zoomAt(1.25)}
            data-kubai-trigger
          >
            <Plus size={15} trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      </div>
      {barEnd}
    </header>
  );
}
