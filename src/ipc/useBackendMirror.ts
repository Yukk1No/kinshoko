import { useCallback, useEffect, useLayoutEffect, useRef, useMemo, useSyncExternalStore } from "react";
import { type BackendMirror, EMPTY, type MirrorSnapshot } from "./backendMirror";

const NO_SIGNAL: readonly unknown[] = [];

const moved = (before: readonly unknown[], now: readonly unknown[]) =>
  before.length !== now.length || before.some((value, i) => !Object.is(value, now[i]));

/**
 * React 接到后端镜像上；`enabled` 为 false 时不订阅、读取为空。
 *
 * `refetch` 是重读信号（上层的词表代次、reloadKey、视角之类），像 effect 的依赖一样逐项比较。上一次提交与这一次
 * 是同一个镜像、同一个键、都启用着，而信号有一项变了，就重读这一键；换了键由新键的订阅自己读，不另外重读。
 * 重读在提交之后、绘制之前发出：上层在渲染里推进的信号（安全模式视角，#183）不会先画出一帧旧内容。
 */
export function useBackendMirror<Key extends string, Value>(
  mirror: BackendMirror<Key, Value>,
  key: Key,
  enabled = true,
  refetch: readonly unknown[] = NO_SIGNAL,
): MirrorSnapshot<Value> {
  const subscribe = useCallback(
    (listener: () => void) => (enabled ? mirror.subscribe(key, listener) : () => {}),
    [mirror, key, enabled],
  );
  const snapshot = useCallback(
    () => (enabled ? mirror.snapshot(key) : (EMPTY as MirrorSnapshot<Value>)),
    [mirror, key, enabled],
  );
  const last = useRef({ mirror, key, enabled, refetch });
  // 每次提交都比较：信号是每次渲染新建的数组，逐项比才知道变没变。
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { mirror, key, enabled, refetch };
    if (before.mirror === mirror && before.key === key && before.enabled && enabled && moved(before.refetch, refetch))
      mirror.invalidate(key);
  });
  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * 同一镜像只订阅新增的键，移除时退订。结果与 keys 一一对应，重复的键共用订阅。
 * select 必须是纯函数，各项结果按 Object.is 比较，全部相等时复用数组。
 */
export function useBackendMirrors<K extends string, V>(
  mirror: BackendMirror<K, V>,
  keys: readonly K[],
): readonly MirrorSnapshot<V>[];
export function useBackendMirrors<K extends string, V, S>(
  mirror: BackendMirror<K, V>,
  keys: readonly K[],
  select: (snapshot: MirrorSnapshot<V>) => S,
): readonly S[];
export function useBackendMirrors<Key extends string, Value, S>(
  mirror: BackendMirror<Key, Value>,
  keys: readonly Key[],
  select?: (snapshot: MirrorSnapshot<Value>) => S,
) {
  type Selected = S | MirrorSnapshot<Value>;
  const store = useMemo(() => {
    const held = new Map<Key, () => void>();
    let notify = () => {};
    return {
      subscribe(listener: () => void) {
        notify = listener;
        return () => {
          for (const stop of held.values()) stop();
          held.clear();
        };
      },
      sync(keys: readonly Key[]) {
        const want = new Set(keys);
        for (const key of want) if (!held.has(key)) held.set(key, mirror.subscribe(key, notify));
        for (const [key, stop] of held) {
          if (want.has(key)) continue;
          held.delete(key);
          stop();
        }
      },
    };
  }, [mirror]);
  // Keep speculative renders separate from the committed subscription.
  const committed = useRef<readonly Selected[]>([]);
  const snapshot = useMemo(() => {
    let last = committed.current;
    return () => {
      let next = keys.length === last.length ? null : new Array<Selected>(keys.length);
      for (let i = 0; i < keys.length; i++) {
        const slot = mirror.snapshot(keys[i]);
        const value = select ? select(slot) : slot;
        if (!next && !Object.is(value, last[i])) next = last.slice(0, i);
        if (next) next[i] = value;
      }
      if (next) last = next;
      return last;
    };
  }, [mirror, keys, select]);
  const values = useSyncExternalStore(store.subscribe, snapshot);
  useLayoutEffect(() => {
    committed.current = values;
  }, [values]);
  useEffect(() => store.sync(keys), [store, keys]);
  return values;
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
