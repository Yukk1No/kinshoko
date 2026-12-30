import { useCallback, useEffect, useRef, useState } from "react";
import type { ColorSearch } from "./colorSearch";

/** 拖着颜料时，墙最多这么久换一次结果；尺子和托盘每一下都跟着手走。 */
const COMMIT = 140;

/**
 * 拖动中的颜色。`change(next, false)` 只改眼前的尺子，隔一会儿才交给墙；`change(next, true)` 当场交过去。
 * 松手或点一下都算定下来，墙上留着的就是最后那一种。
 */
export function useDraft(search: ColorSearch, commit: (next: ColorSearch) => void) {
  const [draft, setDraft] = useState<ColorSearch | null>(null);
  const waiting = useRef({ timer: 0, next: null as ColorSearch | null });
  const latest = useRef(commit);
  latest.current = commit;

  const flush = useCallback(() => {
    const { timer, next } = waiting.current;
    window.clearTimeout(timer);
    waiting.current = { timer: 0, next: null };
    if (next) latest.current(next);
  }, []);
  // 拖到一半选色区收起了：已经挪到的地方照样算。
  useEffect(() => flush, [flush]);

  const change = useCallback(
    (next: ColorSearch, settled: boolean) => {
      waiting.current.next = next;
      if (settled) {
        setDraft(null);
        return flush();
      }
      setDraft(next);
      if (!waiting.current.timer) waiting.current.timer = window.setTimeout(flush, COMMIT);
    },
    [flush],
  );
  return { shown: draft ?? search, change };
}
