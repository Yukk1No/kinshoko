import { useEffect, useState } from "react";
import { reducedNow, useReducedMotion } from "./reducedMotion";

/** 手动折起的内容先 inert，等 CSS 退场再卸载。反向展开和减弱动效都清掉等待。 */
export function useFoldPresence<T>(empty: T) {
  const reduced = useReducedMotion();
  const [closing, setClosing] = useState(empty);
  useEffect(() => {
    if (closing === empty) return;
    if (reduced) return setClosing(empty);
    const timer = setTimeout(() => setClosing(empty), 300);
    return () => clearTimeout(timer);
  }, [closing, empty, reduced]);
  return [reduced ? empty : closing, setClosing] as const;
}

/** 只听所在折叠区自身的完成事件，忽略图标、悬停等子元素。 */
export function onFoldEnd(root: HTMLElement, done: (fold: Element) => void) {
  const end = (e: TransitionEvent) => {
    const target = e.target;
    if (e.propertyName === "height" && target instanceof Element && target.matches(".lib-fold,.sidebar-tree"))
      done(target);
  };
  root.addEventListener("transitionend", end);
  return () => root.removeEventListener("transitionend", end);
}

/** 新建行先就近滚动，手动展开中的每一层长完再校正，窗口过后不抢回滚动位置。 */
export function revealFoldRow(row: HTMLElement, current = () => true) {
  const align = () => row.scrollIntoView({ block: "nearest" });
  align();
  if (reducedNow()) return;
  const root = row.closest<HTMLElement>(".lib-fold") ?? row.closest<HTMLElement>("nav.sidebar");
  if (!root) return;
  const stop = onFoldEnd(root, (fold) => {
    if (fold.contains(row) && current() && !row.closest("[inert]")) align();
  });
  setTimeout(stop, 1000);
}
