import { useEffect, useEffectEvent } from "react";
import { logFailure } from "../runLog";

/**
 * 后端单槽只留最新请求，take 会取走它。先挂监听再补取，覆盖窗口启动前的请求。
 * 取走期间的通知只需再查一次，不能让后来的空结果作废已经取到的请求。
 */
export function usePendingRequest<T>(
  listen: (notify: () => void) => Promise<() => void>,
  take: () => Promise<T | null>,
  deliver: (request: T) => void,
) {
  const accept = useEffectEvent(deliver);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let taking = false;
    let pending = false;

    async function drain() {
      taking = true;
      do {
        pending = false;
        try {
          const request = await take();
          if (!signal.aborted && request !== null) accept(request);
        } catch (error) {
          logFailure("usePendingRequest.take", error);
        }
      } while (pending && !signal.aborted);
      taking = false;
    }

    function notify() {
      if (signal.aborted) return;
      if (taking) pending = true;
      else void drain();
    }

    async function attach() {
      try {
        const stop = await listen(notify);
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        notify();
      } catch (error) {
        logFailure("usePendingRequest.listen", error);
      }
    }

    void attach();
    return () => controller.abort();
  }, [listen, take]);
}
