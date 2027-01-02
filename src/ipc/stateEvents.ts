/**
 * 后端广播事件的唯一入口（#147 S12-b）。
 *
 * - `onBackendEvent`：带着内容的广播事件（如备份状态、工作区状态）。各 `onX` 包装都经过这里，别的文件不再直接用 Tauri 的 `listen`。
 * - `stateTopics`：后端状态变了的主题总线。后端每次变化发一条 `state-changed { topics }`；
 *   镜像在选项里用 `topics` 声明关心的主题，命中即失效重读，不再各自挂事件。
 */
import { listen } from "@tauri-apps/api/event";
import { logFailure } from "../runLog";

export type Unlisten = () => void;

/**
 * 资料库事件的种类主题；同一事件还带“种类:资料库 id”与“library:资料库 id”两个限定主题。
 * （主题前缀不直接写在引号后面：namespaces.guard 会把引号后的 `词:` 当成文案模块。）
 */
const LIBRARY_SCOPE = "library";
type LibraryScope = typeof LIBRARY_SCOPE;

type LibraryTopic =
  | "library-list"
  | "library-images"
  | "vocabulary"
  | "library-safe-mode"
  | "task-progress"
  | "task-finished";

/** 与 `src-tauri/src/window_events.rs` 的 `state_topics` 一一对应。 */
export type StateTopic =
  | "guide-activity"
  | "guide"
  | "writable-library"
  | "organize-waiting"
  | "workspace"
  | "safe-mode"
  | "settings-restored"
  | "shortcuts"
  | "reference-groups"
  | "desk"
  | "capture-history"
  | "language"
  | "backup"
  | "subscription"
  | "artist-directory"
  | "tagging"
  | "update-channel"
  | "update-progress"
  | "palette-fill"
  | LibraryTopic
  | `${LibraryTopic}:${string}`
  | `${LibraryScope}:${string}`;

export const STATE_CHANGED_EVENT = "state-changed";

/** 挂一个后端事件，处理函数只拿到内容；返回退订（可以是 Promise，与 Tauri 的 listen 相同）。 */
export type EventSource = (name: string, handler: (payload: unknown) => void) => Promise<Unlisten> | Unlisten;

/** 收到一次变化的全部主题。 */
export type StateTopicListener = (topics: readonly StateTopic[]) => void;

export type StateTopicBus = {
  /**
   * 第一个订阅者到来时挂上后端事件，最后一个离开时退订。挂不上时自动重试（次数有上限）；其间的变化收不到，
   * 恢复后调用一次 `onMissed`，订阅者据此重读。恢复后的第一批主题先到时由这次 `onMissed` 代替，不再另外交付；
   * 没给 `onMissed` 的订阅者照常收到主题。
   */
  subscribe: (listener: StateTopicListener, onMissed?: () => void) => Unlisten;
};

function topicsOf(payload: unknown): readonly StateTopic[] {
  const topics = (payload as { topics?: unknown } | null)?.topics;
  return Array.isArray(topics) ? topics.filter((topic): topic is StateTopic => typeof topic === "string") : [];
}

function stopQuietly(stop: Unlisten) {
  try {
    // Tauri 声明退订返回 void，实际返回 Promise。
    // 忽略失败：旧回调已被屏蔽，退订失败也要继续清理其余监听。
    void Promise.resolve(stop()).catch(() => {});
  } catch {
    // 忽略失败：测试撤掉 Tauri 模拟后退订会抛错，这时监听本来就不在了。
  }
}

type AddListener = <Payload>(
  listen: (handler: (payload: Payload) => void) => Promise<Unlisten> | Unlisten,
  handler: (payload: Payload) => void,
) => void;

/**
 * 同步登记一组监听，立即返回释放函数。任一挂接失败时整组失效，按调用方的策略补读一次。
 * 后端可能在返回退订之前就开始派发，甚至退订本身也能触发回调，所以先关闭交付，再逐个退订。
 */
export function listenGroup(setup: (add: AddListener) => void, onMissed: () => void): Unlisten {
  let stops: Unlisten[] | null = [];

  function release() {
    const attached = stops;
    stops = null;
    if (attached) for (const stop of attached) stopQuietly(stop);
  }

  function failed(error: unknown) {
    if (!stops) return;
    release();
    logFailure("listenGroup", error);
    onMissed();
  }

  function register(stop: Unlisten) {
    if (stops) stops.push(stop);
    else stopQuietly(stop);
  }

  try {
    setup((source, handler) => {
      const started = source((payload) => {
        if (stops) handler(payload);
      });
      if (typeof started === "function") register(started);
      else void started.then(register, failed);
    });
  } catch (error) {
    failed(error);
  }
  return release;
}

/**
 * 挂不上时隔 250ms 重试，每次加倍，最多 10 次（约 4 分钟）。每次被拒绝，Tauri 的 `listen` 都会留下一个
 * 没法注销的回调，所以不能一直试下去；全部订阅者离开后再有人订阅，会重新开始。
 */
const RETRY_MS = 250;
const MAX_RETRIES = 10;

/** 主题总线；`source` 是测试接缝，产品代码用 `stateTopics`。 */
export function createStateTopicBus(source: EventSource): StateTopicBus & { publishLocal: StateTopicListener } {
  const listeners = new Map<StateTopicListener, (() => void) | undefined>();
  let generation = 0;
  let attached: Unlisten | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const deliver = (topics: readonly StateTopic[]) => {
    if (topics.length === 0) return;
    for (const listener of [...listeners.keys()]) listener(topics);
  };

  /** 每次尝试各占一代：只有最新一次挂上的处理函数能交付，旧的还没退订也不算。 */
  function attach(failures: number) {
    const round = ++generation;
    let missed = failures > 0;
    const catchUp = () => {
      missed = false;
      for (const listener of [...listeners.keys()]) listeners.get(listener)?.();
    };
    const failed = () => {
      if (round !== generation) return;
      generation++;
      if (failures >= MAX_RETRIES) return;
      retry = setTimeout(() => attach(failures + 1), RETRY_MS * 2 ** failures);
    };
    let started: Promise<Unlisten> | Unlisten;
    try {
      started = source(STATE_CHANGED_EVENT, (payload) => {
        if (round !== generation) return;
        const topics = topicsOf(payload);
        if (!missed || topics.length === 0) {
          deliver(topics);
          return;
        }
        // 监听已经生效，只是 `listen` 的 Promise 还没回来：现在就补读，已经补读的不再收这批主题。
        const uncovered = [...listeners].filter(([, onMissed]) => !onMissed);
        catchUp();
        for (const [listener] of uncovered) listener(topics);
      });
    } catch {
      failed();
      return;
    }
    void Promise.resolve(started).then((stop) => {
      if (round !== generation) {
        stopQuietly(stop);
        return;
      }
      attached = stop;
      if (missed) catchUp();
    }, failed);
  }

  function detach() {
    generation++;
    clearTimeout(retry);
    const stop = attached;
    attached = null;
    if (stop) stopQuietly(stop);
  }

  return {
    publishLocal: deliver,
    subscribe(listener, onMissed) {
      const wrapped: StateTopicListener = (topics) => {
        if (listeners.has(wrapped)) listener(topics);
      };
      listeners.set(wrapped, onMissed);
      if (listeners.size === 1) attach(0);
      return () => {
        if (!listeners.delete(wrapped)) return;
        if (listeners.size === 0) detach();
      };
    },
  };
}

/** 挂一个后端广播事件；处理函数拿到事件内容。 */
export function onBackendEvent<Payload = void>(name: string, handler: (payload: Payload) => void): Promise<Unlisten> {
  return listen<Payload>(name, (event) => handler(event.payload));
}

/** 全应用唯一的状态主题总线。 */
export const stateTopics = createStateTopicBus((name, handler) => onBackendEvent(name, handler));
