import { MenuItem } from "../ui/Menu";
import { WinCtrls } from "../ui/WinCtrls";
import { Maximize, Minimize, ArrowLeft, ChevronLeft, ChevronRight, Minus, Plus } from "kubai-icons-react/line";
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef } from "react";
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
  windowControls: boolean;
  observing: boolean;
  hidden: boolean;
  focus: boolean;
  onFocusToggle: () => void;
  tools: (available: number, extra: ReactNode) => ReactNode;
  width: number;
};

export function ViewerBar({
  name,
  position,
  onBack,
  onStep,
  viewer,
  zoomAt,
  scale,
  windowControls,
  observing,
  hidden,
  focus,
  onFocusToggle,
  tools,
  width,
}: Props) {
  const { t } = useTranslation(["viewer", "common"]);
  // Transfer focus before a responsive slot is removed. After removal the browser only reports body.
  const slotRef = useCallback(
    (slot: HTMLElement | null) => {
      if (!slot) return;
      return () => {
        if (slot.contains(slot.ownerDocument.activeElement)) viewer.current?.focus({ preventScroll: true });
      };
    },
    [viewer],
  );
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const previousDisabled = !!position && position.index <= 0;
  const nextDisabled = !!position && position.index >= position.total - 1;
  const FocusIcon = focus ? Minimize : Maximize;
  const focusLabel = t(focus ? "tools.exitFocus" : "tools.focus");
  // Budget fixed slots before distributing the remainder. Neither filename nor zoom digits change the layout.
  const room = (width || 1024) - (windowControls ? 118 : 0);
  // Beside floating Details even the 96px minimum fits both arrows and More.
  // Active transformations take priority over arrows when they must share those slots.
  const navigation = position && (room >= 278 || (!windowControls && !observing && room >= 96));
  const showFocus = room >= 200;
  const showBack = room >= 164;
  const showIndex = position && room >= 414;
  const zoom = room >= 560;
  const showLabel = room >= 740;
  const available =
    room -
    28 -
    (showFocus ? 36 : 0) -
    (showBack ? 36 : 0) -
    (navigation ? 70 : 0) -
    (showIndex ? 116 : 0) -
    (zoom ? 124 : 0) -
    (showLabel ? 52 : 0);

  const counter = position ? `${formatNumber(position.index + 1)} / ${formatNumber(position.total)}` : null;

  useLayoutEffect(() => {
    const root = viewer.current;
    if (!root) return;
    const focused = root.ownerDocument.activeElement;
    if ((previousDisabled && focused === previous.current) || (nextDisabled && focused === next.current)) {
      root.focus();
    }
  }, [previousDisabled, nextDisabled, viewer]);

  return (
    <header className="viewer-bar" inert={hidden} data-tauri-drag-region="">
      {showBack && (
        <button
          type="button"
          ref={slotRef}
          className="k-btn is-quiet viewer-back"
          aria-label={t("backLabel")}
          onClick={onBack}
          data-kubai-trigger
        >
          <ArrowLeft size={16} trigger="parent" strokeWidth={1.75} />
          {showLabel && <span className="k-label">{t("back")}</span>}
        </button>
      )}
      <Tip label={name}>
        <span className="viewer-title" data-tauri-drag-region="">
          {name}
        </span>
      </Tip>
      {position && (
        <span data-viewer-index="" className={showIndex ? "viewer-index" : "sr-only"}>
          {counter}
        </span>
      )}
      {navigation && (
        <div ref={slotRef} className="viewer-navigation">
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
      )}
      {zoom && (
        <div ref={slotRef} className="viewer-zoom" data-viewer-zoom>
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
      )}
      {tools(
        available,
        <>
          {!showBack && <MenuItem onClick={onBack}>{t("backLabel")}</MenuItem>}
          {position && !navigation && (
            <>
              <MenuItem disabled={previousDisabled} onClick={() => onStep?.(-1)} kbd="←">
                {t("previous")}
              </MenuItem>
              <MenuItem disabled={nextDisabled} onClick={() => onStep?.(1)} kbd="→">
                {t("next")}
              </MenuItem>
            </>
          )}
          {!showFocus && (
            <MenuItem onClick={onFocusToggle} kbd="F">
              {focusLabel}
            </MenuItem>
          )}
        </>,
      )}
      {showFocus && (
        <Tip label={focusLabel} keys="F">
          <button
            type="button"
            ref={slotRef}
            className="k-icon-btn viewer-focus"
            aria-label={focusLabel}
            onClick={onFocusToggle}
            data-kubai-trigger
          >
            <FocusIcon size={18} strokeWidth={1.75} trigger="parent" />
          </button>
        </Tip>
      )}
      {windowControls && <WinCtrls />}
    </header>
  );
}
