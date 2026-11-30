import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { BackendMirror, MirrorSnapshot } from "./backendMirror";

const EMPTY: MirrorSnapshot<never> = Object.freeze({
  value: null,
  error: null,
  loading: false,
  refreshing: false,
});

/** React 接到后端镜像上；`enabled` 为 false 时不订阅、读取为空。 */
export function useBackendMirror<Key extends string, Value>(
  mirror: BackendMirror<Key, Value>,
  key: Key,
  enabled = true,
): MirrorSnapshot<Value> {
  const subscribe = useCallback(
    (listener: () => void) => (enabled ? mirror.subscribe(key, listener) : () => {}),
    [mirror, key, enabled],
  );
  const snapshot = useCallback(
    () => (enabled ? mirror.snapshot(key) : (EMPTY as MirrorSnapshot<Value>)),
    [mirror, key, enabled],
  );
  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * 镜像读取失败只报一次：同一份失败（同一个错误对象）不重复上报，失败消失后复位。`ignore` 认出的失败不报，
 * 也不算失败消失。这里只决定报不报，不改写错误；每次失败都要做的事（如清空已读结果）留在调用方自己的 effect 里。
 */
export function useMirrorErrorReport(
  error: unknown,
  report: (error: unknown) => void,
  ignore?: (error: unknown) => boolean,
): void {
  const reported = useRef<unknown>(null);
  useEffect(() => {
    if (error === null) {
      reported.current = null;
      return;
    }
    if (reported.current === error || ignore?.(error)) return;
    reported.current = error;
    report(error);
  }, [error, report, ignore]);
}
