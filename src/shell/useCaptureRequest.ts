import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { CaptureRequest } from "../desktop/captureRequest";
import { onCollectionRequest, takeCollectionRequest } from "../ipc";
import { logFailure } from "../runLog";

/**
 * 主窗口收到的截图请求（#149）：钉图菜单“在 Kinshoko 中打开”找出那一张（`reveal`），钉图上的收藏打开收藏对话框
 * （`collect`，经 `takeCollectionRequest` 取走，最新的优先）。每次请求带窗口内单调递增的 `seq`，处理完只清掉仍对得上的那一次。
 * `show` 切到截图侧栏并展开它。
 */
export function useCaptureRequest(show: () => void) {
  const [request, setRequest] = useState<CaptureRequest | null>(null);
  const seq = useRef(0);
  const showPane = useEffectEvent(show);
  const requestCapture = useCallback((kind: CaptureRequest["kind"], id: string) => {
    setRequest({ kind, id, seq: ++seq.current });
    showPane();
  }, []);
  const handled = useCallback((done: number) => setRequest((current) => (current?.seq === done ? null : current)), []);

  useEffect(() => {
    let alive = true,
      sequence = 0;
    const accept = () => {
      const request = ++sequence;
      void takeCollectionRequest().then(
        (id) => {
          if (alive && request === sequence && id) requestCapture("collect", id);
        },
        (e) => logFailure("takeCollectionRequest", e),
      );
    };
    const stop = onCollectionRequest(accept).then((fn) => {
      if (alive) accept();
      return fn;
    });
    return () => {
      alive = false;
      void stop.then((fn) => fn());
    };
  }, [requestCapture]);

  return { request, handled, requestCapture };
}
