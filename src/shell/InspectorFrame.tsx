import { ChevronLeft, ChevronRight, PanelRightClose, RotateCcw } from "kubai-icons-react/line";
import { type CSSProperties, type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollArea } from "../ui/ScrollArea";
import { Tip } from "../ui/Tip";
import { useDebouncedStatus } from "../ui/useDebouncedStatus";
import { WinCtrls } from "../ui/WinCtrls";
import {
  clampInspectorWidth,
  INSPECTOR_STEP,
  INSPECTOR_WIDTH,
  InspectorResizer,
  useInspectorWidth,
} from "./InspectorResizer";

/** 详情面板拖宽的状态：拖动中只预览，松手后交给调用方保存。 */
export type InspectorDrag = {
  /** 面板眼下的宽度：拖动中是预览的宽度，否则是保存的宽度，都收进当前窗口允许的范围。 */
  width: number;
  /** 正在拖面板边缘：图片墙不逐帧重排，松手后重排一次（#157）。 */
  resizing: boolean;
  /** 拖动中预览的宽度；松手时为 null。 */
  preview: (width: number | null) => void;
};

/** 详情面板的拖宽状态。挂在面板外框之上：调用方的图片墙、窄窗口让位和开合过渡都要读它。 */
export function useInspectorDrag(saved: number | undefined): InspectorDrag {
  const [dragged, setDragged] = useState<number | null>(null);
  return { width: useInspectorWidth(dragged ?? saved), resizing: dragged !== null, preview: setDragged };
}

/**
 * 详情面板的外框：图片页与订阅页共用。左边缘拖宽，顶上是收起按钮、标题与窗口按钮，内容放在 children 里。
 * 收起时外框还挂着（开合过渡要量它的宽度），只是读屏与键盘都进不去；收起时留不留内容由调用方决定。
 * `ref` 落在面板元素本身上。
 */
export function InspectorFrame({
  ref,
  open,
  floating,
  drag,
  onWidth,
  onCollapse,
  onRestoreFocus,
  width,
  className,
  children,
  ...data
}: {
  ref?: Ref<HTMLElement>;
  open: boolean;
  /** 窄窗口里面板浮在主区上面，不占主区宽度。 */
  floating: boolean;
  drag: InspectorDrag;
  /** 松手、双击或方向键定下的宽度。 */
  onWidth: (width: number) => void;
  onCollapse: () => void;
  /** 浮起时，收起按钮持有的焦点交回页面。 */
  onRestoreFocus?: () => void;
  /**
   * 给了就把 `--inspector-width` 写在面板自己身上；不给时由调用方写在别处
   * （图片页写在 :root 上，右下角的任务卡片也读它）。
   */
  width?: number;
  /** 加在 `inspector` 之后的类名。 */
  className?: string;
  children: ReactNode;
  [attribute: `data-${string}`]: string | undefined;
}) {
  const { t } = useTranslation(["workspace", "shell"]);
  const { status: widthStatus, announce: announceWidth } = useDebouncedStatus();
  const handleResize = (next: number, done: boolean, immediate = false) => {
    if (!done) {
      drag.preview(next);
      return;
    }
    drag.preview(null);
    onWidth(next);
    announceWidth(t("shell:inspectorWidthStatus", { width: next }), immediate);
  };
  const widenTo = clampInspectorWidth(drag.width + INSPECTOR_STEP);
  const narrowTo = clampInspectorWidth(drag.width - INSPECTOR_STEP);
  const resetTo = clampInspectorWidth(INSPECTOR_WIDTH.initial);
  return (
    <aside
      ref={ref}
      {...data}
      className={className ? `inspector ${className}` : "inspector"}
      aria-label={t("inspector.label")}
      data-collapsed={!open}
      data-resizing={drag.resizing}
      data-float={floating || undefined}
      aria-hidden={!open}
      inert={!open}
      style={width === undefined ? undefined : ({ "--inspector-width": `${width}px` } as CSSProperties)}
    >
      <span className="sr-only" role="status">
        {widthStatus}
      </span>
      <InspectorResizer width={drag.width} onResize={(next, done) => handleResize(next, done, false)} />
      <header className="insp-head" data-tauri-drag-region>
        <Tip label={t("inspector.collapse")}>
          <button
            type="button"
            className="k-icon-btn"
            aria-label={t("inspector.collapse")}
            onClick={(event) => {
              if (floating && document.activeElement === event.currentTarget) onRestoreFocus?.();
              onCollapse();
            }}
            data-kubai-trigger
          >
            <PanelRightClose size={16} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
          </button>
        </Tip>
        <span className="insp-title">{t("inspector.title")}</span>
        {open && (
          <div className="insp-resize-ctrls" role="group" aria-label={t("shell:resizeInspector")}>
            <Tip label={t("shell:widenInspector")}>
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("shell:widenInspector")}
                disabled={widenTo === drag.width}
                onClick={() => handleResize(widenTo, true, true)}
                data-kubai-trigger
              >
                <ChevronLeft size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
            <Tip label={t("shell:resetInspectorWidth")}>
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("shell:resetInspectorWidth")}
                disabled={resetTo === drag.width}
                onClick={() => handleResize(resetTo, true, true)}
                data-kubai-trigger
              >
                <RotateCcw size={13} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
            <Tip label={t("shell:narrowInspector")}>
              <button
                type="button"
                className="k-icon-btn"
                aria-label={t("shell:narrowInspector")}
                disabled={narrowTo === drag.width}
                onClick={() => handleResize(narrowTo, true, true)}
                data-kubai-trigger
              >
                <ChevronRight size={14} aria-hidden="true" trigger="parent" strokeWidth={1.75} />
              </button>
            </Tip>
          </div>
        )}
        {open && <WinCtrls />}
      </header>
      <ScrollArea className="insp-scroll">
        <div className="insp-body">{children}</div>
      </ScrollArea>
    </aside>
  );
}
