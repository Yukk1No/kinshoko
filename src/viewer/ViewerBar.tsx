import { MenuItem, MenuLabel } from "../ui/Menu";
import { WinCtrls } from "../ui/WinCtrls";
import {
  Maximize,
  Minimize,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronLast,
  LoaderCircle,
  RotateCw,
  Minus,
  Plus,
} from "kubai-icons-react/line";
import { type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import { Tip } from "../ui/Tip";

/** 已读到的最后一张。重试和手动续读只由按钮触发，长按方向键不会执行。 */
export type ViewerBoundary =
  | { kind: "loading" | "end"; label: string }
  | { kind: "more"; label: string; run: () => void }
  | { kind: "retry"; label: string; detail: string; action: string; run?: () => void };

type Props = {
  name: string | null;
  position?: { index: number; total: number };
  boundary?: ViewerBoundary;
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
  boundary,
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
  const atEnd = !!position && position.index >= position.total - 1;
  const end = atEnd ? boundary : undefined;
  const advance = end?.kind === "retry" || end?.kind === "more" ? end.run : undefined;
  const nextDisabled = atEnd && !advance;
  const nextLabel = end?.kind === "retry" ? end.action : end?.kind === "more" ? end.label : t("next");
  const hint = end?.kind === "retry" ? end.detail : end?.label;
  const NextIcon = end?.kind === "retry" ? RotateCw : end?.kind === "end" ? ChevronLast : ChevronRight;
  const nextClick = advance ?? (() => onStep?.(1));
  const FocusIcon = focus ? Minimize : Maximize;
  const focusLabel = t(focus ? "tools.exitFocus" : "tools.focus");
  // Budget fixed slots before distributing the remainder. Neither filename nor zoom digits change the layout.
  const room = (width || 1024) - (windowControls ? 118 : 0);
  // Beside floating Details even the 96px minimum fits both arrows and More.
  // Active transformations take priority over arrows when they must share those slots.
  const navigation = position && (room >= 278 || (!windowControls && !observing && room >= 96));
  const showFocus = room >= 200;
  const showBack = room >= 164;
  // Leave 100px for both active transformations and More beside the percentage.
  const showIndex = position && room >= 448;
  const zoomButtons = room >= 560;
  const zoom = room >= 340;
  const percentage = scale < 0.01 ? "<1%" : `${Math.round(scale * 100)}%`;
  const readout = <output aria-label={t("zoomLevel")}>{percentage}</output>;
  const showLabel = room >= 740;
  const available =
    room -
    28 -
    (showFocus ? 36 : 0) -
    (showBack ? 36 : 0) -
    (navigation ? 70 : 0) -
    (showIndex ? 116 : 0) -
    (zoomButtons ? 124 : zoom ? 56 : 0) -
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
      <div className="viewer-caption" data-tauri-drag-region="">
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
        {end && (
          <Tip label={hint}>
            <span className={showIndex ? "viewer-boundary k-description" : "sr-only"} role="status">
              {end.label}
            </span>
          </Tip>
        )}
      </div>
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
          <Tip label={end?.kind === "retry" && advance ? end.action : (hint ?? nextLabel)} keys={end ? undefined : "→"}>
            <button
              type="button"
              className="k-icon-btn"
              aria-label={nextLabel}
              aria-description={hint}
              ref={next}
              disabled={nextDisabled}
              onClick={nextClick}
              data-kubai-trigger
            >
              {end?.kind === "loading" ? (
                <LoaderCircle className="k-spinner" size={14} trigger="none" strokeWidth={1.75} />
              ) : (
                <NextIcon size={end?.kind === "retry" ? 16 : 13} trigger="parent" strokeWidth={2} />
              )}
            </button>
          </Tip>
        </div>
      )}
      {zoom && (
        <div className="viewer-zoom" data-viewer-zoom>
          {zoomButtons && (
            <Tip label={t("zoomOut")} keys="-">
              <button
                type="button"
                className="k-icon-btn"
                ref={slotRef}
                aria-label={t("zoomOut")}
                onClick={() => zoomAt(0.8)}
                data-kubai-trigger
              >
                <Minus size={15} trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          )}
          {readout}
          {zoomButtons && (
            <Tip label={t("zoomIn")} keys="+">
              <button
                type="button"
                className="k-icon-btn"
                ref={slotRef}
                aria-label={t("zoomIn")}
                onClick={() => zoomAt(1.25)}
                data-kubai-trigger
              >
                <Plus size={15} trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          )}
        </div>
      )}
      {tools(
        available,
        <>
          {!zoom && (
            <MenuLabel>
              {t("zoomLevel")} {readout}
            </MenuLabel>
          )}
          {!showBack && <MenuItem onClick={onBack}>{t("backLabel")}</MenuItem>}
          {position && !navigation && (
            <>
              <MenuItem disabled={previousDisabled} onClick={() => onStep?.(-1)} kbd="←">
                {t("previous")}
              </MenuItem>
              <MenuItem disabled={nextDisabled} onClick={nextClick} kbd={end ? undefined : "→"}>
                {end && !advance ? end.label : nextLabel}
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
