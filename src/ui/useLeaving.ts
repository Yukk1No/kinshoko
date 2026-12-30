import { useLayoutEffect, useState } from "react";
import { tokenMs } from "./motion";
import { reducedNow } from "./reducedMotion";

/**
 * 一块内容该收起时先留在原处演完退场，再卸下。`leaving` 为真时调用方把它设成 `inert`，画面交给样式。
 * 中途又要显示时接着用原来那一块，过渡从停下的地方往回走。`time` 是退场的时长令牌。减弱动效时当场卸下。
 */
export function useLeaving(present: boolean, time = "--t-slow"): { mounted: boolean; leaving: boolean } {
  const [held, setHeld] = useState(present);
  if (present && !held) setHeld(true);
  const leaving = held && !present;
  useLayoutEffect(() => {
    if (!leaving) return;
    const ms = reducedNow() ? 0 : tokenMs(time);
    if (ms === 0) return setHeld(false);
    const timer = window.setTimeout(() => setHeld(false), ms);
    return () => window.clearTimeout(timer);
  }, [leaving, time]);
  return { mounted: present || held, leaving };
}
