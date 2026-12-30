import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BackendMirror, MirrorSnapshot } from "./backendMirror";

const EMPTY: MirrorSnapshot<never> = Object.freeze({
  value: null,
  error: null,
  loading: false,
  refreshing: false,
});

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
 * 同一个镜像的一组键（例如订阅墙的每一页作品各是一个键）。键随时增减：新来的键订阅、走掉的键退订，留下的键
 * 一直订阅着，不因为键表换了新数组而重读。返回的快照与 `keys` 一一对应；没有一个快照变化时是同一个数组。
 */
export function useBackendMirrors<Key extends string, Value>(
  mirror: BackendMirror<Key, Value>,
  keys: readonly Key[],
): readonly MirrorSnapshot<Value>[] {
  const [hub] = useState(() => {
    const listeners = new Set<() => void>();
    return {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      notify: () => {
        for (const listener of [...listeners]) listener();
      },
    };
  });
  const held = useRef(new Map<Key, () => void>());
  useEffect(() => {
    const want = new Set(keys);
    for (const key of want) if (!held.current.has(key)) held.current.set(key, mirror.subscribe(key, hub.notify));
    for (const [key, stop] of held.current) {
      if (want.has(key)) continue;
      held.current.delete(key);
      stop();
    }
  }, [mirror, keys, hub]);
  // 换了镜像（或卸载）时退订全部：持有的退订函数属于旧镜像，上面的 effect 随后在新镜像上重新订阅。
  // biome-ignore lint/correctness/useExhaustiveDependencies(mirror): 镜像一换，旧镜像上的订阅都要退
  useEffect(
    () => () => {
      for (const stop of held.current.values()) stop();
      held.current.clear();
    },
    [mirror],
  );
  const cache = useRef<readonly MirrorSnapshot<Value>[]>([]);
  const snapshot = useCallback(() => {
    const last = cache.current;
    // Copy only on the first changed slot. Repeated keys retain their positions.
    let next = keys.length === last.length ? null : new Array<MirrorSnapshot<Value>>(keys.length);
    for (let i = 0; i < keys.length; i++) {
      const value = mirror.snapshot(keys[i]);
      if (!next && value !== last[i]) next = last.slice(0, i);
      if (next) next[i] = value;
    }
    if (next) cache.current = next;
    return cache.current;
  }, [mirror, keys]);
  return useSyncExternalStore(hub.subscribe, snapshot);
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
