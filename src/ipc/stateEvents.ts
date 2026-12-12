/**
 * 后端广播事件的唯一入口（#147 S12-b）。
 *
 * - `onBackendEvent`：带着内容的广播事件（如备份状态、工作区状态）。各 `onX` 包装都经过这里，别的文件不再直接用 Tauri 的 `listen`。
 * - `stateTopics`：后端状态变了的主题总线。后端每次变化发一条 `state-changed { topics }`；
 *   镜像在选项里用 `topics` 声明关心的主题，命中即失效重读，不再各自挂事件。
 *
 * 过渡：后端同时还发旧的逐项事件（`library-event`、`backup-status` ……），而且先发 `state-changed`。
 * 总线在收到第一条 `state-changed` 之前，按 `LEGACY_TOPICS` 从旧事件推出同样的主题（只发旧事件的测试桩
 * 也能驱动主题镜像）；收到之后旧事件只留给 `onBackendEvent` 的订阅者，同一次变化不会失效两次。
 */
import { listen } from "@tauri-apps/api/event";
import type { LibraryEvent } from "../bindings/LibraryEvent";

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

const LIBRARY_KIND_TOPIC: Record<LibraryEvent["kind"], LibraryTopic> = {
  listStale: "library-list",
  imagesChanged: "library-images",
  vocabularyChanged: "vocabulary",
  safeModeChanged: "library-safe-mode",
  taskProgress: "task-progress",
  taskFinished: "task-finished",
};
const KIND_TOPIC: ReadonlyMap<string, LibraryTopic> = new Map(Object.entries(LIBRARY_KIND_TOPIC));

/** 一个资料库事件的主题：种类、这个库里的这种变化、这个库。 */
function libraryTopics(kind: LibraryTopic, libraryId: string): StateTopic[] {
  return [kind, `${kind}:${libraryId}`, `${LIBRARY_SCOPE}:${libraryId}`];
}

function libraryEventTopics(payload: unknown): StateTopic[] {
  const event = (payload ?? {}) as { kind?: unknown; libraryId?: unknown };
  const libraryId = event.libraryId;
  const kind = typeof event.kind === "string" ? KIND_TOPIC.get(event.kind) : undefined;
  if (kind === undefined || typeof libraryId !== "string") return [];
  return libraryTopics(kind, libraryId);
}

/** 旧的逐项事件 → 同一次变化在 `state-changed` 里的主题。改这里要同步改 Rust 的 `state_topics`。 */
export const LEGACY_TOPICS: Readonly<Record<string, (payload: unknown) => readonly StateTopic[]>> = {
  "library-event": libraryEventTopics,
  "writable-library": () => ["writable-library"],
  "organize-waiting": () => ["organize-waiting"],
  "workspace-changed": () => ["workspace"],
  "safe-mode-setting": () => ["safe-mode"],
  "application-settings-restored": () => ["settings-restored"],
  "reference-groups": () => ["reference-groups"],
  "desktop://desk-changed": () => ["desk"],
  "capture-history": () => ["capture-history"],
  "interface-language": () => ["language"],
  "backup-status": () => ["backup"],
  "subscription-status": () => ["subscription"],
  "artist-directory": () => ["artist-directory"],
  "tagging-status": () => ["tagging"],
  "update-channel-changed": () => ["update-channel"],
  "update-progress": () => ["update-progress"],
};

/** 挂一个后端事件，处理函数只拿到内容；返回退订（可以是 Promise，与 Tauri 的 listen 相同）。 */
export type EventSource = (name: string, handler: (payload: unknown) => void) => Promise<Unlisten> | Unlisten;

/** 收到一次变化的全部主题。 */
export type StateTopicListener = (topics: readonly StateTopic[]) => void;

export type StateTopicBus = {
  /** 第一个订阅者到来时挂上后端事件，最后一个离开时全部退订。 */
  subscribe: (listener: StateTopicListener) => Unlisten;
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

/** 主题总线；`source` 是测试接缝，产品代码用 `stateTopics`。 */
export function createStateTopicBus(source: EventSource): StateTopicBus & { publishLocal: StateTopicListener } {
  const listeners = new Set<StateTopicListener>();
  let generation = 0;
  let stops: Unlisten[] = [];
  /** 这一轮挂上之后收到过 `state-changed`：旧事件不再推主题。 */
  let seenStateChanged = false;

  const deliver = (topics: readonly StateTopic[]) => {
    if (topics.length === 0) return;
    for (const listener of [...listeners]) listener(topics);
  };

  function add(round: number, name: string, handler: (payload: unknown) => void) {
    let started: Promise<Unlisten> | Unlisten;
    try {
      started = source(name, handler);
    } catch {
      return;
    }
    void Promise.resolve(started).then(
      (stop) => {
        if (round === generation) stops.push(stop);
        else stopQuietly(stop);
      },
      () => {},
    );
  }

  function attach() {
    const round = ++generation;
    seenStateChanged = false;
    add(round, STATE_CHANGED_EVENT, (payload) => {
      seenStateChanged = true;
      deliver(topicsOf(payload));
    });
    for (const [name, topicsFor] of Object.entries(LEGACY_TOPICS)) {
      add(round, name, (payload) => {
        if (!seenStateChanged) deliver(topicsFor(payload));
      });
    }
  }

  function detach() {
    generation++;
    const stopping = stops;
    stops = [];
    for (const stop of stopping) stopQuietly(stop);
  }

  return {
    publishLocal: deliver,
    subscribe(listener) {
      const wrapped: StateTopicListener = (topics) => listener(topics);
      listeners.add(wrapped);
      if (listeners.size === 1) attach();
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
