/**
 * 后端广播事件的唯一入口（#147 S12-b）。
 *
 * - `onBackendEvent`：带着内容的广播事件（如备份状态、工作区状态）。各 `onX` 包装都经过这里，别的文件不再直接用 Tauri 的 `listen`。
 * - `stateTopics`：后端状态变了的主题总线。后端每次变化发一条 `state-changed { topics }`；
 *   镜像在选项里用 `topics` 声明关心的主题，命中即失效重读，不再各自挂事件。
 */
import { listen } from "@tauri-apps/api/event";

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
  | "writable-library"
  | "organize-waiting"
  | "workspace"
  | "safe-mode"
  | "settings-restored"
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
   * 第一个订阅者到来时挂上后端事件，最后一个离开时退订。挂不上时自动重试；其间的变化收不到，
   * 重试成功后调用一次 `onMissed`，订阅者据此重读。
   */
  subscribe: (listener: StateTopicListener, onMissed?: () => void) => Unlisten;
};

function topicsOf(payload: unknown): readonly StateTopic[] {
  const topics = (payload as { topics?: unknown } | null)?.topics;
  return Array.isArray(topics) ? topics.filter((topic): topic is StateTopic => typeof topic === "string") : [];
}

function stopQuietly(stop: Unlisten) {
  try {
    stop();
  } catch {
    // 忽略失败：测试撤掉 Tauri 模拟后退订会抛错，这时监听本来就不在了。
  }
}

/** 挂不上时隔多久重试：从 250ms 起每次加倍，最长 5 秒。 */
const RETRY_MS = 250;
const RETRY_MAX_MS = 5_000;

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

  function attach(round: number, failures: number) {
    const failed = () => {
      if (round !== generation) return;
      retry = setTimeout(() => attach(round, failures + 1), Math.min(RETRY_MS * 2 ** failures, RETRY_MAX_MS));
    };
    let started: Promise<Unlisten> | Unlisten;
    try {
      started = source(STATE_CHANGED_EVENT, (payload) => deliver(topicsOf(payload)));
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
      if (failures > 0) for (const missed of [...listeners.values()]) missed?.();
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
      const wrapped: StateTopicListener = (topics) => listener(topics);
      listeners.set(wrapped, onMissed);
      if (listeners.size === 1) attach(++generation, 0);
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
