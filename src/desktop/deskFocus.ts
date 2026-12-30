import { useCallback, useEffect, useRef, type RefObject } from "react";

/** 在面板里找下一个落点；找不到时返回 `null`，接着等下一次重绘。 */
export type FocusPick = (root: HTMLElement) => HTMLElement | null;

/** 等多久还没把焦点放回去就放弃：操作没让按钮消失（什么都没做）时不该很久以后再抢焦点。 */
const PATIENCE_MS = 2000;

/** 按顺序取第一个找得到的元素。 */
export const firstOf =
  (...choices: (string | FocusPick)[]): FocusPick =>
  (root) => {
    for (const choice of choices) {
      const found = typeof choice === "string" ? root.querySelector<HTMLElement>(choice) : choice(root);
      if (found) return found;
    }
    return null;
  };

/**
 * 操作后把焦点放回面板里（参考组侧栏）：按下的按钮随操作卸载（全部钉上、移出不在桌面上的、移出一张、改名、按天分开、移到新参考组、换组）
 * 时焦点会掉到 `body`，键盘用户得从头 Tab。`after(pick)` 记下落点；之后每次重绘时，只要焦点已经掉到 `body`，
 * 就按 `pick` 找落点放过去。焦点还在别处（按钮还在、或画师已经去了别的地方）时不动它。
 */
export function useFocusAfter(root: RefObject<HTMLElement | null>) {
  const pending = useRef<{ pick: FocusPick; until: number } | null>(null);

  const settle = useCallback(() => {
    const want = pending.current;
    const pane = root.current;
    if (!want || !pane) return;
    if (performance.now() > want.until) {
      pending.current = null;
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const target = want.pick(pane);
    if (!target) return;
    pending.current = null;
    target.focus();
  }, [root]);

  // 镜像重读回来、按钮卸载后的那次重绘。
  useEffect(() => {
    settle();
  });

  return useCallback(
    (pick: FocusPick) => {
      pending.current = { pick, until: performance.now() + PATIENCE_MS };
      requestAnimationFrame(settle);
    },
    [settle],
  );
}
