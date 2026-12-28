import { createContext, useContext, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import type { usePaneFold } from "./paneFit";
import type { PanelSlide } from "./usePanelSlide";

/** 开合只更新纸的外框和图片墙。静态页面不提供布局，左栏由页面自己控制。 */
type Layout = ReturnType<typeof usePaneFold> & {
  open: boolean;
  /** 侧栏只在拖着文件时临时滑开，主区整块平移，不重新排版。 */
  borrowed?: boolean;
  panelSlide: PanelSlide | null;
};
export const PaneLayout = createContext<Layout | undefined>(undefined);

/**
 * 窗口外壳的桌面与纸（design/ui-system/main-window-material.md“桌面与纸”）。
 * 图片页、订阅页与还没有图库时的整页都铺在同一块桌面上：`.app-workspace > .app-body`，四周露出 8 px 桌面。
 * 桌面上是三张纸：左边的 `SideSheet`、主区的 `main.app-main`、详情面板 `.inspector`；纸的外观只写在 `frame.css`。
 * 页面里面的骨架（顶栏、次栏、工作面）是 `PageFrame`，它在主区那张纸里面。
 */
export function SheetDesk({
  frame,
  children,
  ...body
}: Omit<HTMLAttributes<HTMLDivElement>, "className"> & {
  ref?: Ref<HTMLDivElement>;
  /** 外层 `.app-workspace` 的属性：藏起而不卸载（`hidden`）、换页（`data-swap`）、离开中不接收操作（`inert`）。 */
  frame?: Omit<HTMLAttributes<HTMLDivElement>, "className" | "children"> & {
    [data: `data-${string}`]: string | undefined;
  };
  [data: `data-${string}`]: string | boolean | undefined;
}) {
  return (
    <div {...frame} className="app-workspace">
      <div {...body} className="app-body">
        {children}
      </div>
    </div>
  );
}

/**
 * 左边那张纸：宽度、纸间缝、纵向排列，里面的面板（`.capture-history`、`.reference-groups`）占满余下的高度，底部操作沉到底。
 *
 * 有 `PaneLayout` 时挂上 `.sidebar-slot`：随 Ctrl+B 收起（`data-collapsed`，收起的那一刻起不可聚焦）、
 * 窄窗口里侧栏浮在主区上（`data-float`）、文件夹树拖动排顺序时以它为边界（`src/library/folderDrag.ts`）。
 */
export function SideSheet({
  children,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, "className" | "aria-hidden" | "inert"> & {
  ref?: Ref<HTMLElement>;
}) {
  const layout = useContext(PaneLayout);
  const collapsed = layout && !layout.open;
  return (
    <aside
      {...props}
      className={layout ? "side-sheet sidebar-slot pane" : "side-sheet pane"}
      data-collapsed={collapsed}
      data-float={layout?.floating || undefined}
      aria-hidden={collapsed}
      inert={collapsed}
    >
      {children}
    </aside>
  );
}

export function SlidingMain({ children }: { children: ReactNode }) {
  const { sidebar, borrowed } = useContext(PaneLayout)!;
  return (
    <div className="main-shadow" style={{ "--sidebar-offset": `${sidebar}px` } as CSSProperties}>
      <div className="main-clip" data-borrowed={borrowed || undefined}>
        <main className="app-main main">{children}</main>
      </div>
    </div>
  );
}
