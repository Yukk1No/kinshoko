import { useEffect, useRef } from "react";

const quiet = matchMedia("(prefers-reduced-motion: reduce)");
const still = new URLSearchParams(location.search).has("still");
/** 系统关了动画，或截图时加了 `still`：全部直接到终态。 */
export const instant = () => quiet.matches || still;
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, instant() ? 0 : ms));

/** 卸载后不再改状态的计时器。 */
export function useTimers() {
  const pending = useRef(new Set<number>());
  useEffect(() => {
    const timers = pending.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);
  return (run: () => void, ms: number) => {
    const timer = window.setTimeout(run, instant() ? 0 : ms);
    pending.current.add(timer);
  };
}
