/**
 * 后端状态的单一镜像（#741）：按查询键缓存同一份后端状态，订阅者共用读取、失效重读、代次防乱序、
 * 过期重试与事件退订。这里只管镜像机制，不认识任何领域状态；写入方在写成功后用 `accept` 交回新的真相，
 * 让还在路上的旧读取不能把它盖掉。
 *
 * 后端变化按主题失效（#147 S12-b）：声明 `topics`，有订阅者时由 `stateEvents` 的主题总线触发精确的 `invalidate`；
 * 只有事件内容本身就是完整真相、要同步 `accept` 的镜像才自己写 `listen`。
 */
import { stateTopics, type StateTopic, type StateTopicBus, type Unlisten } from "./stateEvents";

export type MirrorSnapshot<Value> = {
  /** 已接受的镜像；还没读到时为 null。 */
  readonly value: Value | null;
  /** 最近一次读取最终失败的原因；有旧镜像时旧镜像仍留在 `value`。 */
  readonly error: unknown;
  /** 还没有镜像、正在读第一份。 */
  readonly loading: boolean;
  /** 任意一代读取还在路上（含第一份与后台重读）。 */
  readonly refreshing: boolean;
};

export type { Unlisten };

export type BackendMirror<Key extends string, Value> = {
  /** 订阅一个查询键；第一个订阅者触发读取，最后一个离开时这一代的交付资格作废。 */
  subscribe: (key: Key, listener: () => void) => Unlisten;
  snapshot: (key: Key) => MirrorSnapshot<Value>;
  /** 重新读取一个键；不给键时重读全部仍在被订阅的键。 */
  invalidate: (key?: Key) => void;
  /** 写入已成功后的最新真相：作废在途旧读取，直接成为镜像。 */
  accept: (key: Key, value: Value) => void;
};

type BackendMirrorOptions<Key extends string, Value> = {
  read: (key: Key) => Promise<Value>;
  /**
   * 有订阅者时挂后端事件；返回退订函数（可以是 Promise，与 Tauri 的 listen 相同）。
   * 事件处理里调 `invalidate`；不给键表示全部键失效。事件本身带着完整后端真相时，
   * 也可以用 `accept` 同步交付，让还在路上的旧读取不能盖掉它。`activeKeys` 在事件发生时调用，
   * 给出此刻仍有订阅者的键（按开始订阅的先后），供事件判断该交给哪个键。
   */
  listen?: (
    invalidate: (key?: Key) => void,
    accept: (key: Key, value: Value) => void,
    activeKeys: () => readonly Key[],
  ) => Promise<Unlisten> | Unlisten;
  /**
   * 关心的后端状态主题。给数组：任一主题变化时全部键失效；给函数：按键给出主题，只有命中的键失效
   * （例如按资料库建键的镜像给“vocabulary:资料库 id”，别的资料库变化时不重读）。
   */
  topics?: readonly StateTopic[] | ((key: Key) => readonly StateTopic[]);
  /** 这些主题会改变可见范围，命中时立即清空旧值再读，不能等节流或在失败时回退。 */
  clearOnTopics?: readonly StateTopic[];
  /** 每个查询键的主题重读最小间隔。间隔内的事件合成一次重读。 */
  topicThrottleMs?: number;
  /** 测试用的主题总线接缝；产品代码不传，用全应用唯一的 `stateTopics`。 */
  topicBus?: StateTopicBus;
  /** 这种失败表示读取途中后端状态已变，按统一策略重试。 */
  stale?: (error: unknown) => boolean;
  /** 测试用的计时接缝；产品代码不传，统一是 150ms。 */
  wait?: (ms: number) => Promise<void>;
};

type Entry<Value> = {
  generation: number;
  listeners: Set<() => void>;
  reads: number;
  lastRead: number;
  topicTimer?: ReturnType<typeof setTimeout>;
  snapshot: MirrorSnapshot<Value>;
};

type ReadResult<Value> = { kind: "value"; value: Value } | { kind: "error"; error: unknown } | { kind: "cancelled" };

const EMPTY: MirrorSnapshot<never> = Object.freeze({
  value: null,
  error: null,
  loading: false,
  refreshing: false,
});

/** 与 SaveDestination 原来手写的一致：过期后最多重试 3 次，每次隔 150ms（共发 4 次读取）。 */
const STALE_RETRIES = 3;
const STALE_RETRY_MS = 150;
const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createBackendMirror<Key extends string, Value>(
  options: BackendMirrorOptions<Key, Value>,
): BackendMirror<Key, Value> {
  const entries = new Map<Key, Entry<Value>>();
  const throttleMs = options.topicThrottleMs ?? 0;
  const wait = options.wait ?? defaultWait;
  type Attachment = { stop?: Unlisten; stopTopics?: Unlisten };
  let attachment: Attachment | null = null;

  const publish = (key: Key, entry: Entry<Value>, snapshot: MirrorSnapshot<Value>) => {
    if (entries.get(key) !== entry) return;
    entry.snapshot = snapshot;
    for (const listener of [...entry.listeners]) listener();
  };

  const current = (key: Key, entry: Entry<Value>, generation: number) =>
    entries.get(key) === entry && entry.generation === generation;

  async function readOnce(key: Key, entry: Entry<Value>, generation: number): Promise<ReadResult<Value>> {
    for (let retry = 0; ; retry++) {
      try {
        return { kind: "value", value: await options.read(key) };
      } catch (error) {
        if (!current(key, entry, generation)) return { kind: "cancelled" };
        if (!options.stale?.(error) || retry >= STALE_RETRIES) return { kind: "error", error };
        await wait(STALE_RETRY_MS);
        if (!current(key, entry, generation)) return { kind: "cancelled" };
      }
    }
  }

  function startRead(key: Key, entry: Entry<Value>, clear = false) {
    if (entries.get(key) !== entry) return;
    clearTimeout(entry.topicTimer);
    entry.topicTimer = undefined;
    if (throttleMs > 0) entry.lastRead = performance.now();
    const generation = ++entry.generation;
    entry.reads++;
    publish(key, entry, {
      ...(clear ? EMPTY : entry.snapshot),
      loading: clear || entry.snapshot.value === null,
      refreshing: true,
    });
    void readOnce(key, entry, generation).then((result) => {
      entry.reads--;
      if (entries.get(key) !== entry) return;
      const refreshing = entry.reads > 0;
      if (generation !== entry.generation || result.kind === "cancelled") {
        publish(key, entry, {
          ...entry.snapshot,
          loading: entry.snapshot.value === null && refreshing,
          refreshing,
        });
        return;
      }
      if (result.kind === "error") {
        publish(key, entry, {
          ...entry.snapshot,
          error: result.error,
          loading: false,
          refreshing,
        });
        return;
      }
      publish(key, entry, {
        value: result.value,
        error: null,
        loading: false,
        refreshing,
      });
    });
  }

  function invalidate(key?: Key) {
    if (key !== undefined) {
      const entry = entries.get(key);
      if (entry) startRead(key, entry);
      return;
    }
    invalidateAll(false);
  }

  function invalidateAll(clear: boolean) {
    // 通知中可能退订又重挂，不能把本轮失效交给新建的条目。
    for (const [name, entry] of [...entries]) startRead(name, entry, clear);
  }

  function acceptValue(key: Key, value: Value) {
    const entry = entries.get(key);
    if (!entry) return;
    entry.generation++;
    publish(key, entry, {
      value,
      error: null,
      loading: false,
      refreshing: entry.reads > 0,
    });
  }

  function onTopics(changed: readonly StateTopic[]) {
    const topics = options.topics;
    if (topics === undefined) return;
    const hit = (wanted: readonly StateTopic[]) => wanted.some((topic) => changed.includes(topic));
    for (const [key, entry] of [...entries]) {
      if (!hit(typeof topics === "function" ? topics(key) : topics)) continue;
      const clear = options.clearOnTopics !== undefined && hit(options.clearOnTopics);
      if (clear || throttleMs <= 0) {
        startRead(key, entry, clear);
        continue;
      }
      // 休眠后系统时间可能回拨，节流只用单调时钟，至多再等一个间隔。
      const elapsed = performance.now() - entry.lastRead;
      const delay = Math.max(0, Math.min(throttleMs, throttleMs - elapsed));
      if (delay === 0) startRead(key, entry);
      else entry.topicTimer ??= setTimeout(() => startRead(key, entry), delay);
    }
  }

  function attachEvents() {
    const session: Attachment = {};
    attachment = session;
    const isCurrent = () => attachment === session;
    const invalidateCurrent = (key?: Key) => {
      if (isCurrent()) invalidate(key);
    };
    if (options.topics !== undefined) {
      session.stopTopics = (options.topicBus ?? stateTopics).subscribe(
        (changed) => {
          if (isCurrent()) onTopics(changed);
        },
        () => {
          // 漏收期间的主题未知，有可见范围限制的镜像按最严情况补读。
          if (isCurrent()) invalidateAll(Boolean(options.clearOnTopics?.length));
        },
      );
    }
    if (!options.listen) return;
    let started: Promise<Unlisten> | Unlisten;
    try {
      started = options.listen(
        invalidateCurrent,
        (key, value) => {
          if (isCurrent()) acceptValue(key, value);
        },
        () => (isCurrent() ? [...entries.keys()] : []),
      );
    } catch {
      return;
    }
    const register = (stop: Unlisten) => {
      if (isCurrent()) session.stop = stop;
      else stop();
    };
    if (typeof started === "function") register(started);
    else void started.then(register, () => {});
  }

  function detachEvents() {
    // 释放函数可能同步重入订阅；先撤销旧回调，只释放这一期的监听。
    const session = attachment;
    attachment = null;
    session?.stopTopics?.();
    session?.stop?.();
  }

  return {
    subscribe(key, listener) {
      let entry = entries.get(key);
      if (!entry) {
        entry = {
          generation: 0,
          listeners: new Set(),
          reads: 0,
          lastRead: Number.NEGATIVE_INFINITY,
          snapshot: EMPTY as MirrorSnapshot<Value>,
        };
        entries.set(key, entry);
      }
      const wrapped = () => listener();
      entry.listeners.add(wrapped);
      if (entry.listeners.size === 1) {
        if (entries.size === 1) attachEvents();
        startRead(key, entry);
      }
      return () => {
        if (!entry.listeners.delete(wrapped)) return;
        if (entry.listeners.size === 0) {
          // 取消令牌：这之后回来的读取、等待中的重试都不再交付；下次订阅重新读。
          entry.generation++;
          clearTimeout(entry.topicTimer);
          entries.delete(key);
          if (entries.size === 0) detachEvents();
        }
      };
    },
    snapshot(key) {
      return entries.get(key)?.snapshot ?? (EMPTY as MirrorSnapshot<Value>);
    },
    invalidate,
    accept: acceptValue,
  };
}
