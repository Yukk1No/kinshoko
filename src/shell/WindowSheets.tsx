import { useCallback, useLayoutEffect, useState, type HTMLAttributes, type Ref } from "react";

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
 * 窄窗口里浮在图片墙上（`data-float`）、文件夹树拖动排顺序时以它为边界（`src/library/folderDrag.ts`）。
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
  if (!collapse) {
    return (
      <aside {...props} className="side-sheet pane">
        {children}
      </aside>
    );
  }
  return (
    <SidebarSlot {...props} open={collapse.open} floating={!!collapse.floating}>
      {children}
    </SidebarSlot>
  );
}

/**
 * 工作区侧栏。浮起的侧栏收回时，`data-float` 留到它自己的宽度过渡播完：
 * 退场途中它仍脱离并排、压在墙上收窄，不挤回并排里把图片墙推开（`usePanelSlide` 也不把它算进墙宽）。
 * 没有这段过渡（减弱动效、整页藏着）时随即落回；退场中又点开，按这次的开合来。
 */
function SidebarSlot({
  open,
  floating,
  ref,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, "className" | "aria-hidden" | "inert"> & {
  ref?: Ref<HTMLElement>;
  open: boolean;
  floating: boolean;
}) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const attach = useCallback(
    (node: HTMLElement | null) => {
      setElement(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  // 在渲染时就定下来：放到 effect 里会先提交一帧没有 data-float 的样子，浮栏落进并排挤一下墙。
  const [wasFloating, setWasFloating] = useState(floating);
  const [leaving, setLeaving] = useState(false);
  if (wasFloating !== floating) {
    setWasFloating(floating);
    setLeaving(wasFloating && !open);
  }
  if (leaving && open) setLeaving(false);
  useLayoutEffect(() => {
    if (!leaving || !element) return;
    // getAnimations 先算样式，这次收起的宽度过渡在这时已经开始。
    const width = (animation: Animation) => (animation as CSSTransition).transitionProperty === "width";
    if (!element.getAnimations().some(width)) {
      setLeaving(false);
      return;
    }
    const done = (e: Event) => {
      if (e.target !== element || (e as TransitionEvent).propertyName !== "width") return;
      // 展开还没播完就收回时，Chromium 取消展开的过渡、同时开始收起的过渡：这次取消不是退场结束，
      // 有接替的宽度过渡在跑就继续浮着，等它结束（同 usePanelSlide）。
      if (e.type === "transitioncancel" && element.getAnimations().some(width)) return;
      setLeaving(false);
    };
    element.addEventListener("transitionend", done);
    element.addEventListener("transitioncancel", done);
    return () => {
      element.removeEventListener("transitionend", done);
      element.removeEventListener("transitioncancel", done);
    };
  }, [leaving, element]);
  return (
    <aside
      {...props}
      ref={attach}
      className="side-sheet sidebar-slot pane"
      data-collapsed={!open}
      data-float={floating || leaving || undefined}
      aria-hidden={!open}
      inert={!open}
    >
      {children}
    </aside>
  );
}
