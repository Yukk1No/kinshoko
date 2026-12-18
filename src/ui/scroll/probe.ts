/**
 * 系统怎样显示滚动条（design/ui-system/scroll-area.md）。网页读不到系统设置本身，只能量浏览器怎样画：
 * 一个 overflow: scroll 的隐藏探针，量到宽度就是“始终显示”（经典条），量到 0 就是“滚动时显示”（悬浮条）。
 *
 * 探针放在影子树里：base.css 的全局 `::-webkit-scrollbar` 管不到那里，否则永远量到它的 12 px。
 * 全局规则拆掉后（滚动条迁移的最后一步），探针可以直接放进文档。
 */
export type BarMode = "always" | "overlay";

export const classifyBars = (offsetWidth: number, clientWidth: number): BarMode =>
  offsetWidth - clientWidth > 0 ? "always" : "overlay";

function measure(): BarMode {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;overflow:hidden;visibility:hidden";
  const probe = document.createElement("div");
  probe.style.cssText = "width:100px;height:100px";
  probe.style.overflow = "scroll";
  host.attachShadow({ mode: "open" }).append(probe);
  document.body.append(host);
  const mode = classifyBars(probe.offsetWidth, probe.clientWidth);
  host.remove();
  return mode;
}

let known: BarMode | null = null;
const listeners = new Set<() => void>();

function remeasure() {
  const next = measure();
  if (next === known) return;
  known = next;
  for (const listener of [...listeners]) listener();
}

/** 现在的显示方式。有订阅者时用记下的结果，否则当场量。 */
export function barMode(): BarMode {
  return known ?? measure();
}

/** 显示方式变化时通知；窗口改尺寸、重获焦点时重量。返回退订函数。 */
export function subscribeBarMode(listener: () => void): () => void {
  if (listeners.size === 0) {
    known = measure();
    window.addEventListener("resize", remeasure);
    window.addEventListener("focus", remeasure);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    known = null;
    window.removeEventListener("resize", remeasure);
    window.removeEventListener("focus", remeasure);
  };
}
