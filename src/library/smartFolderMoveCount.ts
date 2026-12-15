// 挪动智能文件夹后张数变了（Item #176 P0-1，docs/design/smart-folders.md 第 5 节）：等新的张数读到再比。
import { useEffect, useRef } from "react";
import { smartFolderCountsMirror } from "../state/smartFolders";

/**
 * 等挪动以后读出的张数。调用前张数已经失效重读（`refreshSmartFolders` 开了新的一代，之前还在路上的读取不再交付），
 * 所以这之后镜像里换上的那一份一定是挪动以后读的；还是原来那一份就是还没到。`signal` 作废时不再等。
 */
function nextCount(key: string, id: string, signal: AbortSignal): Promise<number | undefined> {
  const stale = smartFolderCountsMirror.snapshot(key).value;
  return new Promise((resolve) => {
    if (signal.aborted) return;
    let stop = () => {};
    stop = smartFolderCountsMirror.subscribe(key, () => {
      const { value } = smartFolderCountsMirror.snapshot(key);
      if (!value || value === stale) return;
      stop();
      resolve(value.find((c) => c.id === id)?.count);
    });
    signal.addEventListener("abort", () => stop(), { once: true });
  });
}

/**
 * 一个图库里挪动后的张数比对：同一时刻只等一次。又挪了一次、删了文件夹、看的张数换了一种（安全模式、语言），
 * 或者这个图库收起了，之前的等待都作废，不会晚到一条对不上的轻提示。
 */
export function useMoveCount(countsKey: string) {
  const waiting = useRef<AbortController | null>(null);
  /** 第几次挪动：挪动发出时记下，答应回来时已经不是最新的一次就不再等（也不撤掉后一次的等待）。 */
  const turn = useRef(0);
  // 挪动还没答应时图库就收起了、或张数换了一种：答应以后才调 `watch`，那时已经不该再等。
  const keyNow = useRef(countsKey);
  keyNow.current = countsKey;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 张数换了一种（安全模式、语言）时作废之前的等待，卸下时也一样
  useEffect(() => () => waiting.current?.abort(), [countsKey]);
  const cancel = () => {
    turn.current += 1;
    waiting.current?.abort();
  };
  /** 发出一次挪动：之前的等待作废，返回这一次的记号，答应以后交给 `watch`。 */
  const start = () => {
    cancel();
    return turn.current;
  };
  /** 挪动已答应、张数已重读之后调用：新的张数和挪动前的 `before` 不同时调 `changed`。 */
  const watch = (mine: number, id: string, before: number | undefined, changed: (after: number) => void) => {
    if (mine !== turn.current || before === undefined || !mounted.current || keyNow.current !== countsKey) return;
    const stop = new AbortController();
    waiting.current = stop;
    void nextCount(countsKey, id, stop.signal).then((after) => {
      if (!stop.signal.aborted && after !== undefined && after !== before) changed(after);
    });
  };
  return { start, watch, cancel };
}
