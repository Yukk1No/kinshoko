import { MenuItem } from "../ui/Menu";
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
  PanelRight,
  Plus,
  Scan,
} from "kubai-icons-react/line";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../i18n/format";
import type { DockItem } from "../ui/Dock";
import { Tip } from "../ui/Tip";
import type { ViewerMode } from "./useViewerGeometry";
import { isMark, ViewerDock } from "./ViewerDock";
import { OneToOne } from "./ViewerParts";

/** 已读到的最后一张。重试和手动续读只由按钮触发，长按方向键不会执行。 */
export type ViewerBoundary =
  | { kind: "loading" | "end"; label: string }
  | { kind: "more"; label: string; run: () => void }
  | { kind: "retry"; label: string; detail: string; action: string; run?: () => void };

/** 与 viewer.css 里 `@container viewer (max-width: 131px)` 同一条线：再窄就不留内距和组距。 */
const TIGHT = 131;
/** 窗口按钮三颗 36 px，加左边 8 px。 */
const WINDOW_CONTROLS = 116;

/**
 * 顶行放什么（宽度都是 px）。先给“更多”和开着的观察标记留位，再依次放翻页、返回、倍率；够宽时加序号、只看画、
 * 详情和加减号。文件名与拖窗口的空白先占好一段（`lead`），剩下的 `tools` 才分给其他工具。
 */
function plan({
  width,
  windowControls,
  marks,
  digits,
  details,
}: {
  width: number;
  windowControls: boolean;
  marks: number;
  /** 序号最长时的字数；没有序号时为 0。 */
  digits: number;
  details: boolean;
}) {
  const tight = width > 0 && width <= TIGHT;
  const room = (width || 1024) - (tight ? 0 : 16) - (windowControls ? WINDOW_CONTROLS : 0);
  const roomy = room >= 500;
  let spare = room - (tight ? 32 + 32 * marks : 42 + (marks && 8 + 34 * marks));
  const take = (wanted: boolean, cost: number, keep = cost) => {
    if (!wanted || spare < keep) return false;
    spare -= cost;
    return true;
  };
  const navigation = take(digits > 0, 56);
  // 返回旁边至少留 16 px 能拖窗口。
  const back = take(true, 32, 48);
  // 倍率比其他工具先放；除非标记也开着，旁边留 48 px 能拖窗口。
  const zoom = take(true, 82, marks ? 94 : 130);
  const indexWidth = Math.round(digits * 6.2);
  const index = take(roomy && navigation, indexWidth);
  const focus = take(roomy, 34);
  const detailsButton = take(roomy && windowControls && details, 34);
  const steps = take(room >= 1000, 64);
  const lead = room >= 300 ? Math.min(320, Math.max(116, room * 0.272)) : room >= 150 ? 48 : 0;
  return {
    roomy,
    navigation,
    back,
    zoom,
    index,
    indexWidth,
    focus,
    details: detailsButton,
    steps,
    name: room >= 300 && spare >= 100,
    tools: Math.max(0, spare - lead),
  };
}

/** 文件名放不下时从中间省略：末尾的页码和扩展名单独一段，只截前一段。 */
const NAME_TAIL = /^(.{6,}?)((?:_p\d{1,5}|.{3})\.[A-Za-z0-9]{2,5})$/su;

/** 调用方知道要留住哪一段时直接分开传，普通文件名由顶行拆分。 */
export type ViewerName = string | { head: string; tail: string } | null;

/** 末页提示的宽度会变。按实际字宽整段取舍，不能把 1002 裁成 100。 */
function fitPage(tail: HTMLSpanElement | null) {
  if (!tail) return;
  const title = tail.parentElement!;
  const digits = tail.querySelector(".viewer-page-number")!;
  const fit = () => {
    const room = title.getBoundingClientRect().width;
    const width = tail.getBoundingClientRect().width;
    // 作品名至少要放得下一个字和省略号。
    tail.toggleAttribute("data-page-only", room - width < 2 * Number.parseFloat(getComputedStyle(title).fontSize));
    if (width <= room) delete tail.dataset.compact;
    else tail.dataset.compact = digits.getBoundingClientRect().width <= room ? digits.textContent! : "";
  };
  const observer = new ResizeObserver(fit);
  observer.observe(title);
  observer.observe(tail);
  fit();
  return () => observer.disconnect();
}

function PageTail({ label }: { label: string }) {
  const parts = /^(\P{Nd}*)(\p{Nd}+)(\P{Nd}*)$/u.exec(label);
  if (!parts) return <span className="viewer-title-tail">{label}</span>;
  const [, prefix, digits, suffix] = parts;
  return (
    <span className="viewer-title-tail" ref={fitPage}>
      <span>
        {prefix}
        <span className="viewer-page-number">{digits}</span>
        {suffix}
      </span>
    </span>
  );
}

type Props = {
  name: ViewerName;
  position?: { index: number; total: number };
  boundary?: ViewerBoundary;
  onBack: () => void;
  onStep?: (delta: -1 | 1) => void;
  viewer: RefObject<HTMLElement | null>;
  mode: ViewerMode;
  reset: (mode: "fit" | "pixels") => void;
  zoomAt: (factor: number) => void;
  /** 显示尺寸与原图像素之比。 */
  scale: number;
  windowControls: boolean;
  hidden: boolean;
  focus: boolean;
  onFocusToggle: () => void;
  dock: {
    label: string;
    items: DockItem[];
    value: string | null;
    onSelect: (id: string, member?: string) => void;
  };
  width: number;
};

export function ViewerBar({
  name,
  position,
  boundary,
  onBack,
  onStep,
  viewer,
  mode,
  reset,
  zoomAt,
  scale,
  windowControls,
  hidden,
  focus,
  onFocusToggle,
  dock,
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
  const details = dock.items.find((item) => item !== "sep" && item.id === "inspector");
  const total = position && formatNumber(position.total);
  const show = plan({
    width,
    windowControls,
    marks: dock.items.filter(isMark).length,
    digits: total ? `${total} / ${total}`.length : 0,
    details: !!details && !focus,
  });
  const percentage = scale < 0.01 ? "<1%" : `${Math.round(scale * 100)}%`;
  // 点一下换到另一种看图方式；手动缩放过就先回到适应窗口。
  const target = mode === "fit" ? "pixels" : "fit";
  const targetLabel = t(target === "fit" ? "tools.fit" : "originalPixels");
  const modeIcon = (shown: "fit" | "pixels") =>
    shown === "pixels" ? <OneToOne size={16} /> : <Scan size={16} strokeWidth={1.75} trigger="none" />;
  const [head, tail] =
    name && typeof name === "object" ? [name.head, name.tail] : (NAME_TAIL.exec(name ?? "")?.slice(1) ?? [name]);

  const counter = position ? `${formatNumber(position.index + 1)} / ${total}` : null;

  useLayoutEffect(() => {
    const root = viewer.current;
    if (!root) return;
    const focused = root.ownerDocument.activeElement;
    if ((previousDisabled && focused === previous.current) || (nextDisabled && focused === next.current)) {
      root.focus();
    }
  }, [previousDisabled, nextDisabled, viewer]);

  return (
    // 除了按钮，整行都能拖动窗口：文件名、空白、序号和组间空隙连成一片。
    <header className="viewer-bar" inert={hidden} data-tauri-drag-region="deep">
      {show.back && (
        <Tip label={t("backLabel")}>
          <button
            type="button"
            ref={slotRef}
            className="k-icon-btn viewer-back"
            aria-label={t("backLabel")}
            onClick={onBack}
            data-kubai-trigger
          >
            <ArrowLeft size={16} trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
      )}
      <div className="viewer-caption">
        <Tip label={tail ? `${head}${tail}` : head}>
          <span
            className={show.name ? "viewer-title" : "viewer-title sr-only"}
            data-file-tail={typeof name === "string" && tail ? "" : undefined}
          >
            <span className="viewer-title-head">{head}</span>
            {tail &&
              (typeof name === "string" ? (
                <span className="viewer-title-tail">{tail}</span>
              ) : (
                <PageTail key={tail} label={tail} />
              ))}
          </span>
        </Tip>
        {end && (
          <Tip label={hint}>
            <span className={show.index ? "viewer-boundary k-description" : "sr-only"} role="status">
              {end.label}
            </span>
          </Tip>
        )}
      </div>
      {position && !show.navigation && (
        <span data-viewer-index="" className="sr-only">
          {counter}
        </span>
      )}
      {show.navigation && (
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
          <span
            data-viewer-index=""
            className={show.index ? "viewer-index" : "sr-only"}
            style={show.index ? { minWidth: show.indexWidth } : undefined}
          >
            {counter}
          </span>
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
      {show.zoom && (
        <div className="viewer-zoom" data-viewer-zoom>
          {show.steps && (
            <Tip label={t("zoomOut")} keys="-">
              <button
                type="button"
                className="k-icon-btn"
                ref={slotRef}
                aria-label={t("zoomOut")}
                onClick={() => zoomAt(0.8)}
                data-kubai-trigger
              >
                <Minus size={14} trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          )}
          <Tip label={targetLabel} keys={target === "fit" ? "0" : "1"}>
            <button
              type="button"
              className="k-icon-btn viewer-zoom-toggle"
              ref={slotRef}
              aria-label={targetLabel}
              aria-description={`${t("zoomLevel")} ${percentage}`}
              onClick={() => reset(target)}
            >
              {/* 平时画现在的看图方式，悬停时换成点了以后的。 */}
              <span className="viewer-zoom-icon" aria-hidden="true">
                {modeIcon(mode === "pixels" ? "pixels" : "fit")}
                {modeIcon(target)}
              </span>
              <output aria-label={t("zoomLevel")}>{percentage}</output>
            </button>
          </Tip>
          {show.steps && (
            <Tip label={t("zoomIn")} keys="+">
              <button
                type="button"
                className="k-icon-btn"
                ref={slotRef}
                aria-label={t("zoomIn")}
                onClick={() => zoomAt(1.25)}
                data-kubai-trigger
              >
                <Plus size={14} trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          )}
        </div>
      )}
      <ViewerDock
        {...dock}
        width={show.tools}
        buttonRef={slotRef}
        detailsInBar={show.details}
        zoomFolded={!show.roomy}
        percentage={percentage}
        zoomItems={
          !show.steps && (
            // 常要连点几下，点了菜单不关。
            <>
              <MenuItem
                closeOnClick={false}
                icon={<Plus size={16} strokeWidth={1.75} trigger="parent" />}
                kbd="+"
                onClick={() => zoomAt(1.25)}
              >
                {t("zoomIn")}
              </MenuItem>
              <MenuItem
                closeOnClick={false}
                icon={<Minus size={16} strokeWidth={1.75} trigger="parent" />}
                kbd="-"
                onClick={() => zoomAt(0.8)}
              >
                {t("zoomOut")}
              </MenuItem>
            </>
          )
        }
        extra={
          (!show.navigation || !show.focus || !show.back) && (
            <>
              {position && !show.navigation && (
                <>
                  <MenuItem
                    icon={<ChevronLeft size={13} strokeWidth={2} trigger="parent" />}
                    disabled={previousDisabled}
                    onClick={() => onStep?.(-1)}
                    kbd="←"
                  >
                    {t("previous")}
                  </MenuItem>
                  <MenuItem
                    icon={<NextIcon size={13} strokeWidth={2} trigger="parent" />}
                    disabled={nextDisabled}
                    onClick={nextClick}
                    kbd={end ? undefined : "→"}
                  >
                    {end && !advance ? end.label : nextLabel}
                  </MenuItem>
                </>
              )}
              {!show.focus && (
                <MenuItem
                  icon={<FocusIcon size={16} strokeWidth={1.75} trigger="parent" />}
                  onClick={onFocusToggle}
                  kbd="F"
                >
                  {focusLabel}
                </MenuItem>
              )}
              {!show.back && (
                <MenuItem icon={<ArrowLeft size={16} strokeWidth={1.75} trigger="parent" />} onClick={onBack}>
                  {t("backLabel")}
                </MenuItem>
              )}
            </>
          )
        }
      />
      {show.focus && (
        <Tip label={focusLabel} keys="F">
          <button
            type="button"
            ref={slotRef}
            className="k-icon-btn viewer-focus"
            aria-label={focusLabel}
            onClick={onFocusToggle}
            data-kubai-trigger
          >
            <FocusIcon size={16} strokeWidth={1.75} trigger="parent" />
          </button>
        </Tip>
      )}
      {show.details && (
        <Tip label={t("tools.showInspector")} keys="I">
          <button
            type="button"
            ref={slotRef}
            className="k-icon-btn viewer-details"
            aria-label={t("tools.showInspector")}
            onClick={() => dock.onSelect("inspector")}
            data-kubai-trigger
          >
            <PanelRight size={16} strokeWidth={1.75} trigger="parent" />
          </button>
        </Tip>
      )}
      {windowControls && <WinCtrls />}
    </header>
  );
}
