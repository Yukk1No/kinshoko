import type { CSSProperties, HTMLAttributes, ReactNode, Ref } from "react";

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
 * `collapse` 打开工作区侧栏的行为，挂上 `.sidebar-slot`：随 Ctrl+B 收起（`data-collapsed`，收起的那一刻起不可聚焦）、
 * 窄窗口里侧栏浮在主区上（`data-float`）、文件夹树拖动排顺序时以它为边界（`src/library/folderDrag.ts`）。
 * 不给 `collapse` 的是一张静态的纸（还没有图库时）：由调用方控制显隐。
 */
export function SideSheet({
  collapse,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, "className" | "aria-hidden" | "inert"> & {
  ref?: Ref<HTMLElement>;
  collapse?: { open: boolean; floating?: boolean };
}) {
  const collapsed = collapse && !collapse.open;
  return (
    <aside
      {...props}
      className={collapse ? "side-sheet sidebar-slot pane" : "side-sheet pane"}
      data-collapsed={collapsed}
      data-float={collapse?.floating || undefined}
      aria-hidden={collapsed}
      inert={collapsed}
    >
      {children}
    </aside>
  );
}

export function SlidingMain({ inset, children }: { inset: number; children: ReactNode }) {
  return (
    <div className="main-shadow" style={{ "--sidebar-offset": `${inset}px` } as CSSProperties}>
      <div className="main-clip">
        <main className="app-main main">{children}</main>
      </div>
    </div>
  );
}
