import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 供 `role="status"` 礼貌朗读区使用的防抖钩子：连续按方向键微调时合并播报，
 * 避免屏幕阅读器语音队列积压；单次点击可传 `immediate = true` 立即播报。
 */
export function useDebouncedStatus(delayMs = 220) {
  const [status, setStatus] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    setStatus("");
  }, []);

  const announce = useCallback(
    (message: string, immediate = false) => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      if (immediate) {
        setStatus(message);
        return;
      }
      timer.current = setTimeout(() => {
        timer.current = null;
        setStatus(message);
      }, delayMs);
    },
    [delayMs],
  );

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  return { status, announce, clear };
}
