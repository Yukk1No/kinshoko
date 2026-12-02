import { act, fireEvent } from "@testing-library/react";
import { createRoot } from "react-dom/client";

/**
 * 执行已经提交、还没执行的 passive effect（useEffect）。React 开始任何一次新的渲染之前，都会先执行它们，
 * 所以在 act 里渲染一个空的临时根。findBy* 返回时界面已经提交，但 CI 负载高时这些 effect 可能还排在
 * 调度器里（#926）。
 */
export function flushEffects() {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(null));
  act(() => root.unmount());
}

/**
 * 模拟鼠标移到元素上。Base UI 的悬停（Popover、Tooltip 的 openOnHover）在 effect 里给元素挂原生 mouseenter
 * 监听；事件早于监听到达时，悬停打开的浮层永远不出来（#926），所以先 flushEffects。
 */
export function hover(el: Element) {
  flushEffects();
  fireEvent.pointerEnter(el, { pointerType: "mouse" });
  fireEvent.mouseEnter(el);
  fireEvent.mouseMove(el);
}
