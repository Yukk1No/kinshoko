import { emit } from "@tauri-apps/api/event";
import { describe, expect, it, vi } from "vitest";
import { fakeBackend } from "../test/backend";
import { rejectStateListen } from "../test/rejectStateListen";
import { createBackendMirror } from "./backendMirror";
import {
  createStateTopicBus,
  type EventSource,
  listenGroup,
  onBackendEvent,
  STATE_CHANGED_EVENT,
  type StateTopic,
} from "./stateEvents";

/** 假的后端事件源：记下挂着的处理函数，`send` 按事件名派发；`hold` 让 listen 先不 resolve。 */
function fakeSource(failingStop?: () => void) {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const held: (() => void)[] = [];
  let holding = false;
  const source: EventSource = (name, handler) => {
    const attach = () => {
      const set = handlers.get(name) ?? new Set();
      set.add(handler);
      handlers.set(name, set);
      if (failingStop) return failingStop;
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

// vi.fn 会为返回的 Promise 登记拒绝处理器，掩盖退订时的未处理拒绝。
function rejectingStop() {
  let calls = 0;
  return {
    stop: async () => {
      calls++;
      throw new Error("unlisten failed");
    },
    calls: () => calls,
  };
}

describe("listenGroup", () => {
  it("退订异步失败也立即释放其余监听，同步抛错同样不影响后续清理", async () => {
    const first = rejectingStop();
    const fail = vi.fn(() => {
      throw new Error("unlisten threw");
    });
    const last = vi.fn();
    const received = vi.fn();
    const missed = vi.fn();
    let send!: () => void;
    const release = listenGroup((add) => {
      add<void>((handler) => {
        send = handler;
        return first.stop;
      }, received);
      add(() => fail, received);
      add(() => last, received);
    }, missed);

    release();
    expect(last).toHaveBeenCalledTimes(1);
    await flush();
    release();
    send();
    expect(first.calls()).toBe(1);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(1);
    expect(received).not.toHaveBeenCalled();
    expect(missed).not.toHaveBeenCalled();
  });

  it("释放后才挂上的监听退订被拒绝，仍然静默且不补读", async () => {
    const late = rejectingStop();
    const events = fakeSource(late.stop);
    events.hold();
    const received = vi.fn();
    const missed = vi.fn();
    const release = listenGroup((add) => {
      add((handler) => events.source("late", handler), received);
    }, missed);
    release();
    events.release();
    await flush();
    events.send("late");
    release();
    expect(late.calls()).toBe(1);
    expect(received).not.toHaveBeenCalled();
    expect(missed).not.toHaveBeenCalled();
  });

  it.each([true, false])("部分失败只补读一次，成功的监听先返回：%s", async (early) => {
    const backend = fakeBackend.typed({});
    const success = Promise.withResolvers<() => void>();
    const failure = Promise.withResolvers<() => void>();
    const received = vi.fn();
    const missed = vi.fn();
    let send!: () => void;
    const stop = vi.fn(() => send());
    const release = listenGroup((add) => {
      add<void>((handler) => {
        send = handler;
        return success.promise;
      }, received);
      add(() => failure.promise, received);
      add(() => failure.promise, received);
    }, missed);
    send();
    if (early) success.resolve(stop);
    failure.reject(new Error("listen failed"));
    await flush();
    expect(stop).toHaveBeenCalledTimes(early ? 1 : 0);
    expect(missed).toHaveBeenCalledTimes(1);
    expect(backend.calls("log_frontend")).toHaveLength(1);
    send();
    if (!early) success.resolve(stop);
    await flush();
    release();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(received).toHaveBeenCalledTimes(1);
  });

  it("释放立即屏蔽回调，迟到的失败不补读，迟到的成功只退订一次", async () => {
    const late = Promise.withResolvers<() => void>();
    const failed = Promise.withResolvers<() => void>();
    const missed = vi.fn();
    const stop = vi.fn();
    const received = vi.fn();
    let send!: () => void;
    const release = listenGroup((add) => {
      add<void>((handler) => {
        send = handler;
        return late.promise;
      }, received);
      add(() => failed.promise, received);
    }, missed);
    release();
    send();
    failed.reject(new Error("late failure"));
    late.resolve(stop);
    await flush();
    release();
    expect(received).not.toHaveBeenCalled();
    expect(missed).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("状态主题总线", () => {
  it("旧代迟到和最后一人离开时退订都被拒绝，只有当前订阅者收到一次主题", async () => {
    const oldStop = rejectingStop();
    const nextStop = rejectingStop();
    const stale = fakeSource(oldStop.stop);
    const current = fakeSource(nextStop.stop);
    stale.hold();
    const bus = createStateTopicBus(vi.fn<EventSource>(current.source).mockImplementationOnce(stale.source));
    const old = vi.fn();
    const next = vi.fn();
    const missed = vi.fn();
    bus.subscribe(old, missed)();
    const release = bus.subscribe(next, missed);
    stale.release();
    await flush();
    expect(oldStop.calls()).toBe(1);
    expect(nextStop.calls()).toBe(0);
    stale.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
    current.send(STATE_CHANGED_EVENT, { topics: ["desk"] });
    release();
    release();
    await flush();
    current.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
    expect(oldStop.calls()).toBe(1);
    expect(nextStop.calls()).toBe(1);
    expect(old).not.toHaveBeenCalled();
    expect(next.mock.calls).toEqual([[["desk"]]]);
    expect(missed).not.toHaveBeenCalled();
  });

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

  it("第一个订阅者只挂一条 state-changed，最后一个离开时退订，重新挂上照常接收", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const stop = bus.subscribe(() => {});
    await flush();
    expect(events.attached()).toBe(1);
    events.send(STATE_CHANGED_EVENT, { topics: ["desk"] });
    stop();
    expect(events.attached()).toBe(0);

    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    expect(events.attached()).toBe(1);
    events.send(STATE_CHANGED_EVENT, { topics: ["reference-groups"] });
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

  it("监听瞬时挂不上：不用重新订阅就自己恢复，补一次漏掉的变化，之后只有一条监听", async () => {
    vi.useFakeTimers();
    try {
      const events = fakeSource();
      let failures = 2;
      const bus = createStateTopicBus((name, handler) => {
        if (failures > 0) {
          failures--;
          // 第一次同步抛错，第二次异步失败：两种都要恢复。
          if (failures === 1) throw new Error("not ready");
          return Promise.reject(new Error("not ready"));
        }
        return events.source(name, handler);
      });
      const seen: (readonly StateTopic[])[] = [];
      const missed = vi.fn();
      bus.subscribe((topics) => seen.push(topics), missed);
      bus.subscribe(() => {});
      await vi.advanceTimersByTimeAsync(0);
      expect(events.attached()).toBe(0);
      expect(missed).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(5_000);
      expect(events.attached()).toBe(1);
      expect(missed).toHaveBeenCalledTimes(1);
      events.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
      expect(seen).toEqual([["workspace"]]);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(events.attached()).toBe(1);
      expect(missed).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("一次就挂上时不补读；挂不上期间最后一个订阅者离开，不再重试", async () => {
    vi.useFakeTimers();
    try {
      const missed = vi.fn();
      createStateTopicBus(fakeSource().source).subscribe(() => {}, missed);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(missed).not.toHaveBeenCalled();

      const source = vi.fn<EventSource>(() => Promise.reject(new Error("not ready")));
      const stop = createStateTopicBus(source).subscribe(() => {}, missed);
      await vi.advanceTimersByTimeAsync(0);
      stop();
      const tried = source.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(source).toHaveBeenCalledTimes(tried);
      expect(missed).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("旧一轮的监听迟到挂上、还没来得及退订时，事件只由新一轮交给新订阅者一次", async () => {
    const events = fakeSource();
    events.hold();
    const bus = createStateTopicBus(events.source);
    const old = vi.fn();
    const next = vi.fn();
    bus.subscribe(old)();
    const stop = bus.subscribe(next);
    events.release();
    // 两轮的监听此刻都挂着，旧一轮的退订要等 Promise 回来。
    expect(events.attached()).toBe(2);
    events.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
    await flush();
    expect(old).not.toHaveBeenCalled();
    expect(next.mock.calls).toEqual([[["workspace"]]]);
    expect(events.attached()).toBe(1);
    stop();
    expect(events.attached()).toBe(0);
  });

  it("恢复时主题抢在 listen 的 Promise 之前到达：每个镜像只补读一次，主题没命中的也不漏", async () => {
    vi.useFakeTimers();
    try {
      const events = fakeSource();
      let failures = 1;
      const bus = createStateTopicBus((name, handler) =>
        failures-- > 0 ? Promise.reject(new Error("not ready")) : events.source(name, handler),
      );
      const reads = { hit: 0, other: 0 };
      const mirror = (name: "hit" | "other", topic: StateTopic) =>
        createBackendMirror({ read: async () => ++reads[name], topics: [topic], topicBus: bus });
      mirror("hit", "workspace").subscribe("k", () => {});
      mirror("other", "reference-groups").subscribe("k", () => {});
      const plain = vi.fn();
      bus.subscribe(plain);
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toEqual({ hit: 1, other: 1 });

      events.hold();
      await vi.advanceTimersByTimeAsync(1_000);
      events.release();
      events.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toEqual({ hit: 2, other: 2 });
      expect(plain.mock.calls).toEqual([[["workspace"]]]);

      events.send(STATE_CHANGED_EVENT, { topics: ["workspace"] });
      await vi.advanceTimersByTimeAsync(0);
      expect(reads).toEqual({ hit: 3, other: 2 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("后端一直拒绝注册：重试有上限，留下的 Tauri 回调不再增加；重新订阅可以再试", async () => {
    fakeBackend.typed({});
    const gate = rejectStateListen({ always: true });
    const { callbacks } = (window as unknown as { __TAURI_INTERNALS__: { callbacks: Map<number, unknown> } })
      .__TAURI_INTERNALS__;
    const before = callbacks.size;
    vi.useFakeTimers();
    try {
      const bus = createStateTopicBus((name, handler) => onBackendEvent(name, handler));
      const stop = bus.subscribe(() => {});
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1_000);
      // 每次被拒绝，Tauri 的 listen 都留下一个登记过的回调。
      expect(callbacks.size - before).toBe(gate.attempts());
      expect(gate.attempts()).toBe(11);
      expect(vi.getTimerCount()).toBe(0);

      stop();
      gate.allow();
      const seen = vi.fn();
      bus.subscribe(seen);
      await vi.advanceTimersByTimeAsync(0);
      await emit(STATE_CHANGED_EVENT, { topics: ["workspace"] });
      expect(seen).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("看不懂的内容不推主题", async () => {
    const events = fakeSource();
    const bus = createStateTopicBus(events.source);
    const seen: (readonly StateTopic[])[] = [];
    bus.subscribe((topics) => seen.push(topics));
    await flush();
    events.send(STATE_CHANGED_EVENT, { topics: [] });
    events.send(STATE_CHANGED_EVENT, { topics: [123, null] });
    events.send(STATE_CHANGED_EVENT, null);
    expect(seen).toEqual([]);
  });
});

describe("全应用的主题总线", () => {
  // 顺序与载荷照 `window_events.rs` 的 `on_notice`：每次变化先发 state-changed，再发各自的事件。
  it.each<{ notice: string; topics: StateTopic[]; events: [name: string, payload?: unknown][] }>([
    { notice: "更新通道", topics: ["update-channel"], events: [["update-channel-changed"]] },
    {
      notice: "可写句柄",
      topics: ["writable-library"],
      events: [["writable-library", { id: "L2", name: "私人收藏", root: "E:\\私人收藏" }]],
    },
    {
      notice: "词表",
      topics: ["vocabulary", "vocabulary:L2", "library:L2"],
      events: [["library-event", { kind: "vocabularyChanged", libraryId: "L2", revision: 3 }]],
    },
    {
      notice: "恢复设置",
      topics: ["settings-restored", "safe-mode"],
      events: [["application-settings-restored"], ["safe-mode-setting", false]],
    },
  ])("$notice：先 state-changed 再逐项事件，主题镜像只重读一次", async ({ topics, events }) => {
    fakeBackend.typed({});
    let reads = 0;
    const mirror = createBackendMirror({ read: async () => ++reads, topics });
    const stop = mirror.subscribe("k", () => {});
    await vi.waitFor(() => expect(mirror.snapshot("k").value).toBe(1));
    // 等总线把 state-changed 挂上。
    await new Promise((resolve) => setTimeout(resolve, 20));

    await emit(STATE_CHANGED_EVENT, { topics });
    for (const [name, payload] of events) await emit(name, payload);
    await vi.waitFor(() => expect(mirror.snapshot("k").value).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads).toBe(2);
    stop();
  });
});

it("ignores callbacks from a rejected registration even before retry", async () => {
  const source = vi.fn<EventSource>(() => Promise.reject(new Error("offline")));
  const bus = createStateTopicBus(source);
  const received = vi.fn();
  const stop = bus.subscribe(received);
  await Promise.resolve();
  source.mock.calls[0]![1]({ topics: ["workspace"] });
  stop();
  expect(received).not.toHaveBeenCalled();
});

it("skips subscriptions removed during the same delivery", () => {
  const bus = createStateTopicBus(fakeSource().source);
  const received = vi.fn();
  const stop = bus.subscribe(() => remove());
  const remove = bus.subscribe(received);
  bus.publishLocal(["workspace"]);
  stop();
  expect(received).not.toHaveBeenCalled();
});
