import { useCallback, useEffect, useRef, useState } from "react";

/** 按下多久算“按住”：短于它松开只删按着的那一条。 */
export const HOLD_DELAY = 400;
/** 按住后从按着的那条扩展到所有条目一共要多久；条数多少都一样长。减弱动效时也照样计时，只是不放过渡。 */
export const SWEEP = 900;

type Hold =
  | { phase: "idle" }
  | { phase: "press"; from: number }
  | { phase: "sweep"; from: number; radius: number }
  | { phase: "full"; from: number };

const IDLE: Hold = { phase: "idle" };

/**
 * 最近搜索里按住 × 清空全部：按下后短按删一条；按住超过 `HOLD_DELAY`，选中范围从按着的那条往上下逐条扩展，
 * `SWEEP` 后扩到所有条目（按满）。按满后松手清空全部，没按满就松手什么都不删。取消（指针移开、Esc、窗口失焦、
 * 条数变了）时回到原样。指针与键盘（Delete）共用这一份状态。
 */
export function useHoldSweep(count: number, actions: { onTap: (from: number) => void; onClearAll: () => void }) {
  const [hold, setHoldState] = useState<Hold>(IDLE);
  const latest = useRef(actions);
  latest.current = actions;
  const holdRef = useRef(hold);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const setHold = useCallback((next: Hold) => {
    holdRef.current = next;
    setHoldState(next);
  }, []);
  const stopTimers = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
  }, []);
  const cancel = useCallback(() => {
    stopTimers();
    if (holdRef.current.phase !== "idle") setHold(IDLE);
  }, [stopTimers, setHold]);

  const countRef = useRef(count);
  const start = useCallback(
    (from: number) => {
      stopTimers();
      setHold({ phase: "press", from });
      // 从按着的那条往上下扩：最远的一条离它 `reach` 条，分 `reach` 步走完 SWEEP；第 0 步只有按着的那条。
      const reach = Math.max(from, countRef.current - 1 - from);
      const step = SWEEP / Math.max(1, reach);
      for (let radius = 0; radius <= reach; radius++) {
        const at = HOLD_DELAY + radius * step;
        const next: Hold = radius === reach ? { phase: "full", from } : { phase: "sweep", from, radius };
        timers.current.push(setTimeout(() => setHold(next), at));
      }
    },
    [stopTimers, setHold],
  );
  const release = useCallback(() => {
    const now = holdRef.current;
    stopTimers();
    if (now.phase === "idle") return;
    setHold(IDLE);
    if (now.phase === "press") latest.current.onTap(now.from);
    else if (now.phase === "full") latest.current.onClearAll();
  }, [stopTimers, setHold]);

  // 条数变了（别处删了、清了或又记了一条），按着的那一下就不算了。
  if (countRef.current !== count) {
    countRef.current = count;
    if (holdRef.current.phase !== "idle") {
      stopTimers();
      setHold(IDLE);
    }
  }

  useEffect(() => {
    if (hold.phase === "idle") return;
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [hold.phase, cancel]);
  useEffect(() => stopTimers, [stopTimers]);

  const lit = (i: number) =>
    hold.phase === "full" || (hold.phase === "sweep" && Math.abs(i - hold.from) <= hold.radius);

  return {
    phase: hold.phase,
    /** 按着的是哪一条；没在按时为空。 */
    from: hold.phase === "idle" ? null : hold.from,
    /** 扩展到离按着的那条多远；没在扩展时为空。 */
    radius: hold.phase === "sweep" ? hold.radius : null,
    size: count,
    lit,
    start,
    release,
    cancel,
  };
}
