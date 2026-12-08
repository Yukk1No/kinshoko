import { useCallback, useRef, useState } from "react";

/**
 * 图片墙所在的区域（`.wall-host`）：参考图的查看器经 ref 盖在这里，截图大图（`CapturePreviewHost`）
 * 要的是元素本身，挂上之后才画得出来。
 */
export function useWallHost() {
  const ref = useRef<HTMLDivElement>(null);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const attach = useCallback((next: HTMLDivElement | null) => {
    ref.current = next;
    setElement(next);
  }, []);
  return { ref, element, attach };
}

/**
 * 有截图请求时让开图片墙上盖着的东西（查看器与来源面板），截图侧栏才看得见。
 * 在渲染中比较：请求到的这一帧就不再画查看器。
 */
export function useClearForCaptureRequest(request: unknown, clear: () => void) {
  const [handled, setHandled] = useState(request);
  if (handled !== request) {
    setHandled(request);
    if (request) clear();
  }
}
