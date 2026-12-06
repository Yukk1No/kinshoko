import { emit } from "@tauri-apps/api/event";
import { describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { createBackendMirror } from "./backendMirror";
import {
  createStateTopicBus,
  type EventSource,
  LEGACY_TOPICS,
  STATE_CHANGED_EVENT,
  type StateTopic,
} from "./stateEvents";

/** 假的后端事件源：记下挂着的处理函数，`send` 按事件名派发；`hold` 让 listen 先不 resolve。 */
function fakeSource() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const held: (() => void)[] = [];
  let holding = false;
  const source: EventSource = (name, handler) => {
    const attach = () => {
      const set = handlers.get(name) ?? new Set();
      set.add(handler);
      handlers.set(name, set);
      return () => {
        set.delete(handler);
      };
    };
    if (!holding) return Promise.resolve(attach());
    return new Promise((resolve) => held.push(() => resolve(attach())));
  };
  return {
    source,
    send: (name: string, payload?: unknown) => {
      for (const handler of [...(handlers.get(name) ?? [])]) handler(payload);
    },
    attached: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
    hold: () => {
      holding = true;
    },
    release: () => {
      for (const resolve of held.splice(0)) resolve();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("状态主题总线", () => {
  it("state-changed 的主题原样交给每个订阅者", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const first: (readonly StateTopic[])[] = [];
    const second: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => first.push(topics));
    bus.subscribe((topics) => second.push(topics));
    await flush();
    events.send(STATE_CHANGED_EVENT, { topics: ["workspace", "safe-mode"] });
    expect(first).toEqual([["workspace", "safe-mode"]]);
    expect(second).toEqual([["workspace", "safe-mode"]]);
  });

  it("还没收到 state-changed 时，从旧事件推出同样的主题", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    events.send("backup-status", { running: false });
    events.send("library-event", { kind: "vocabularyChanged", libraryId: "L", revision: 3 });
    expect(seen).toEqual([["backup"], ["vocabulary", "vocabulary:L", "library:L"]]);
  });

  it("收到 state-changed 之后旧事件不再推主题，同一次变化只失效一次", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    // 后端先发 state-changed，再发同一次变化的旧事件。
    events.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
    events.send("workspace-changed", { revision: "r2", libraries: [] });
    expect(seen).toEqual([["workspace"]]);
  });

  it("最后一个订阅者离开时全部退订；重新挂上后旧事件又能推主题", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const stop = bus.subscribe(() => {});
    await flush();
    expect(events.attached()).toBe(Object.keys(LEGACY_TOPICS).length + 1);
    events.send(STATE_CHANGED_EVENT, { topics: ["desk"] });
    stop();
    expect(events.attached()).toBe(0);

    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    events.send("reference-groups");
    expect(seen).toEqual([["reference-groups"]]);
  });

  it("listen 还没 resolve 时最后一个订阅者离开，resolve 后立刻退订不泄漏", async () => {
    const events = fakeSource();
    events.hold();
    const bus = createStateTopicBus(events.source);
    const stop = bus.subscribe(() => {});
    stop();
    events.release();
    await flush();
    expect(events.attached()).toBe(0);
  });

  it("挂事件失败（没有 Tauri）时不抛错，订阅照常可以退订", async () => {
    const bus = createStateTopicBus(() => Promise.reject(new Error("no tauri")));
    const stop = bus.subscribe(() => {});
    await flush();
    expect(() => stop()).not.toThrow();
    const throwing = createStateTopicBus(() => {
      throw new Error("no tauri");
    });
    expect(() => throwing.subscribe(() => {})()).not.toThrow();
  });

  it("看不懂的内容不推主题", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    events.send("library-event", { kind: "unknownKind", libraryId: "L" });
    events.send("library-event", null);
    events.send(STATE_CHANGED_EVENT, { topics: [] });
    events.send(STATE_CHANGED_EVENT, null);
    expect(seen).toEqual([]);
  });

  it("每种资料库事件都有自己的种类主题", () => {
    const kinds = [
      "listStale",
      "imagesChanged",
      "vocabularyChanged",
      "safeModeChanged",
      "taskProgress",
      "taskFinished",
    ];
    const topics = kinds.map((kind) => LEGACY_TOPICS["library-event"]({ kind, libraryId: "L" })[0]);
    expect(topics).toEqual([
      "library-list",
      "library-images",
      "vocabulary",
      "library-safe-mode",
      "task-progress",
      "task-finished",
    ]);
  });
});

describe("全应用的主题总线", () => {
  it("后端先发 state-changed 再发旧事件：主题镜像只重读一次", async () => {
    fakeBackend.typed({});
    let reads = 0;
    const mirror = createBackendMirror({
      read: async () => ++reads,
      topics: ["update-channel"],
    });
    const stop = mirror.subscribe("k", () => {});
    await vi.waitFor(() => expect(mirror.snapshot("k").value).toBe(1));
    // 等总线把 state-changed 与旧事件都挂上。
    await new Promise((resolve) => setTimeout(resolve, 20));

    await emit(STATE_CHANGED_EVENT, { topics: ["update-channel"] });
    await emit("update-channel-changed");
    await vi.waitFor(() => expect(mirror.snapshot("k").value).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads).toBe(2);
    stop();
  });
});
