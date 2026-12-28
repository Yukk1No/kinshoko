import { renderHook } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import { commands } from "../bindings/commands";
import { isErrorCode } from "./commandError";
import { createBackendMirror } from "./backendMirror";
import type { StateTopic, StateTopicBus } from "./stateEvents";
import { useMirrorErrorReport } from "./useBackendMirror";
import { fakeBackend } from "../test/backend";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const stale = (error: unknown) => isErrorCode(error, "cursorExpired");
const readLanguage = (key: string) => commands.app.setInterfaceLanguage({ lang: key });

describe("createBackendMirror", () => {
  it("按查询键分别缓存，后开始的读取回来后不被先开始的旧读取盖掉", async () => {
    const pending: { key: string; resolve: (value: string) => void }[] = [];
    const backend = fakeBackend.typed({
      set_interface_language: ({ lang }) =>
        new Promise<string>((resolve) => {
          pending.push({ key: lang, resolve });
        }),
    });
    const mirror = createBackendMirror({ read: (key: string) => readLanguage(key) });
    mirror.subscribe("safe", () => {});
    mirror.subscribe("all", () => {});
    await flush();
    expect(backend.calls("set_interface_language").map((call) => call.args.lang)).toEqual(["safe", "all"]);

    mirror.invalidate("safe");
    await flush();
    expect(backend.calls("set_interface_language")).toHaveLength(3);
    pending[2].resolve("safe-new");
    await flush();
    expect(mirror.snapshot("safe").value).toBe("safe-new");
    pending[0].resolve("safe-old");
    await flush();
    expect(mirror.snapshot("safe").value).toBe("safe-new");

    pending[1].resolve("all-value");
    await flush();
    expect(mirror.snapshot("all").value).toBe("all-value");
  });

  it("读取过期时重试，重读成功后接受新值", async () => {
    let calls = 0;
    fakeBackend.typed({
      set_interface_language: () => {
        calls++;
        return calls < 3 ? Promise.reject({ code: "cursorExpired" }) : "fresh";
      },
    });
    const mirror = createBackendMirror({
      read: (key: string) => readLanguage(key),
      stale,
      wait: () => Promise.resolve(),
    });
    mirror.subscribe("lens", () => {});
    await vi.waitFor(() => expect(calls).toBe(3));
    await vi.waitFor(() => expect(mirror.snapshot("lens").value).toBe("fresh"));
    expect(mirror.snapshot("lens").error).toBeNull();
  });

  it("读取一直过期时最多重试三次，然后交出错误", async () => {
    let calls = 0;
    fakeBackend.typed({
      set_interface_language: () => {
        calls++;
        return Promise.reject({ code: "cursorExpired" });
      },
    });
    const mirror = createBackendMirror({
      read: (key: string) => readLanguage(key),
      stale,
      wait: () => Promise.resolve(),
    });
    mirror.subscribe("lens", () => {});
    await vi.waitFor(() => expect(calls).toBe(4));
    await vi.waitFor(() => expect(mirror.snapshot("lens").error).toMatchObject({ code: "cursorExpired" }));
  });

  it("事件携带完整真相时直接接受，先发的旧读取回来也不能盖掉", async () => {
    let resolveRead!: (value: string) => void;
    let publish: ((value: string) => void) | null = null;
    fakeBackend.typed({
      set_interface_language: () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
    });
    const mirror = createBackendMirror({
      read: (key: string) => readLanguage(key),
      listen: (_invalidate, accept) => {
        publish = (value) => accept("lens", value);
        return () => {};
      },
    });
    mirror.subscribe("lens", () => {});
    await flush();

    publish!("new");
    expect(mirror.snapshot("lens").value).toBe("new");
    resolveRead("old");
    await flush();
    expect(mirror.snapshot("lens").value).toBe("new");
  });

  it("同键重挂后旧事件和旧读取都不能交付，乱序返回的退订函数各自释放", async () => {
    const firstRead = Promise.withResolvers<string>();
    const read = vi.fn(async () => "new").mockReturnValueOnce(firstRead.promise);
    const first = Promise.withResolvers<() => void>();
    const second = Promise.withResolvers<() => void>();
    const stopA = vi.fn();
    const stopB = vi.fn();
    const events: {
      push: (value: string) => void;
      invalidate: (key?: string) => void;
      keys: () => readonly string[];
    }[] = [];
    const mirror = createBackendMirror<string, string>({
      read,
      listen(invalidate, accept, keys) {
        events.push({ push: (value) => accept("lens", value), invalidate, keys });
        return events.length === 1 ? first.promise : second.promise;
      },
    });
    mirror.subscribe("lens", () => {})();
    const unsubscribe = mirror.subscribe("lens", () => {});
    second.resolve(stopB);
    await flush();
    expect(mirror.snapshot("lens").value).toBe("new");

    events[0].push("old");
    events[0].invalidate("lens");
    events[0].invalidate();
    expect(events[0].keys()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(mirror.snapshot("lens").value).toBe("new");

    firstRead.resolve("old");
    first.resolve(stopA);
    await flush();
    expect(mirror.snapshot("lens").value).toBe("new");
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).not.toHaveBeenCalled();
    events[1].push("current");
    expect(mirror.snapshot("lens").value).toBe("current");
    unsubscribe();
    expect(stopB).toHaveBeenCalledTimes(1);
  });

  it("全部失效的通知中重挂同键，新订阅只做首读", () => {
    const read = vi.fn(async () => "value");
    let invalidateAll!: () => void;
    const mirror = createBackendMirror<string, string>({
      read,
      listen(invalidate) {
        invalidateAll = invalidate;
        return () => {};
      },
    });
    let unsubscribe: (() => void) | undefined;
    unsubscribe = mirror.subscribe("lens", () => {
      if (!unsubscribe) return;
      unsubscribe();
      unsubscribe = mirror.subscribe("lens", () => {});
    });
    invalidateAll();
    expect(read).toHaveBeenCalledTimes(3);
    unsubscribe();
  });

  it("同步释放主题订阅时重入，旧监听立即失效且不释放新监听", () => {
    let unsubscribe!: () => void;
    let pushOld: (() => void) | undefined;
    const stopA = vi.fn();
    const stopB = vi.fn();
    const release = vi.fn().mockImplementationOnce(() => {
      unsubscribe = mirror.subscribe("lens", () => {});
      pushOld!();
    });
    const mirror = createBackendMirror<string, string>({
      read: async () => "value",
      topics: ["workspace"],
      topicBus: { subscribe: () => release },
      listen(_invalidate, accept) {
        if (pushOld) return stopB;
        pushOld = () => accept("lens", "old");
        return stopA;
      },
    });
    mirror.subscribe("lens", () => {})();
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).not.toHaveBeenCalled();
    expect(mirror.snapshot("lens").value).toBeNull();
    unsubscribe();
    expect(stopB).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(2);
  });

  it("同键同一回调的两份订阅各自通知、各自退订，最后一份离开才释放", () => {
    const read = vi.fn(async () => "value");
    const stop = vi.fn();
    const listen = vi.fn(() => stop);
    const listener = vi.fn();
    const mirror = createBackendMirror({ read, listen });
    const a = mirror.subscribe("lens", listener);
    const b = mirror.subscribe("lens", listener);
    expect(read).toHaveBeenCalledTimes(1);
    listener.mockClear();
    mirror.accept("lens", "both");
    expect(listener).toHaveBeenCalledTimes(2);
    a();
    a();
    expect(stop).not.toHaveBeenCalled();
    mirror.accept("lens", "one");
    expect(listener).toHaveBeenCalledTimes(3);
    b();
    b();
    expect(stop).toHaveBeenCalledTimes(1);
    mirror.subscribe("lens", listener)();
    expect(listen).toHaveBeenCalledTimes(2);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it("异步 listen 还没 resolve 时最后一个订阅者退订，resolve 后立刻退订不泄漏", async () => {
    let resolveListen!: (stop: () => void) => void;
    const stop = vi.fn();
    const mirror = createBackendMirror({
      read: () => Promise.resolve("value"),
      listen: () =>
        new Promise<() => void>((resolve) => {
          resolveListen = resolve;
        }),
    });
    const unsubscribe = mirror.subscribe("lens", () => {});
    unsubscribe();
    resolveListen(stop);
    await flush();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("最后一个订阅者退订后，等待重试的令牌作废，不再发新的读取", async () => {
    let calls = 0;
    let releaseWait: (() => void) | null = null;
    fakeBackend.typed({
      set_interface_language: () => {
        calls++;
        return Promise.reject({ code: "cursorExpired" });
      },
    });
    const mirror = createBackendMirror({
      read: (key: string) => readLanguage(key),
      stale,
      wait: () =>
        new Promise((resolve) => {
          releaseWait = resolve;
        }),
    });
    const stop = mirror.subscribe("lens", () => {});
    await vi.waitFor(() => expect(releaseWait).not.toBeNull());
    stop();
    releaseWait!();
    await flush();
    expect(calls).toBe(1);
    expect(mirror.snapshot("lens").value).toBeNull();
  });

  it("事件让对应查询键重读；最后一个订阅者离开后取消事件订阅", async () => {
    let value = "first";
    let event: (() => void) | null = null;
    const unlisten = vi.fn();
    const backend = fakeBackend.typed({ set_interface_language: () => value });
    const mirror = createBackendMirror({
      read: (key: string) => readLanguage(key),
      listen: (invalidate) => {
        event = () => invalidate("lens");
        return unlisten;
      },
    });
    const stop = mirror.subscribe("lens", () => {});
    await flush();
    expect(mirror.snapshot("lens").value).toBe("first");
    value = "second";
    event!();
    await flush();
    expect(backend.calls("set_interface_language")).toHaveLength(2);
    expect(mirror.snapshot("lens").value).toBe("second");
    stop();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("listen 的 activeKeys 在事件发生时给出仍有订阅者的键", async () => {
    let activeKeys!: () => readonly string[];
    const listen = vi.fn((_invalidate, _accept, keys: () => readonly string[]) => {
      activeKeys = keys;
      return () => {};
    });
    const mirror = createBackendMirror({ read: (key: string) => Promise.resolve(key), listen });
    const stopSafe = mirror.subscribe("safe", () => {});
    expect(activeKeys()).toEqual(["safe"]);

    // listen 只在第一个订阅者到来时挂一次；之后的订阅也要反映在 activeKeys 里。
    const stopFullA = mirror.subscribe("full", () => {});
    const stopFullB = mirror.subscribe("full", () => {});
    expect(listen).toHaveBeenCalledTimes(1);
    expect(activeKeys()).toEqual(["safe", "full"]);

    stopFullA();
    expect(activeKeys()).toEqual(["safe", "full"]);
    stopFullB();
    expect(activeKeys()).toEqual(["safe"]);
    stopFullB();
    expect(activeKeys()).toEqual(["safe"]);
    stopSafe();
    expect(activeKeys()).toEqual([]);
  });
});

/** 假的主题总线：记下订阅者，`publish` 交一次变化的主题。 */
function fakeTopicBus() {
  const listeners = new Set<(topics: readonly StateTopic[]) => void>();
  const bus: StateTopicBus = {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    bus,
    publish: (...topics: StateTopic[]) => {
      for (const listener of [...listeners]) listener(topics);
    },
    size: () => listeners.size,
  };
}

describe("createBackendMirror 的 topics", () => {
  it.each([0, 1000])("系统时间回拨半小时，主题仍按 %i ms 的单调时钟间隔重读", async (topicThrottleMs) => {
    vi.useFakeTimers();
    try {
      const topics = fakeTopicBus();
      const read = vi.fn((key: string) => Promise.resolve(key));
      const mirror = createBackendMirror({ read, topics: ["workspace"], topicBus: topics.bus, topicThrottleMs });
      const stop = mirror.subscribe("a", () => {});
      await vi.advanceTimersByTimeAsync(400);
      vi.setSystemTime(Date.now() - 30 * 60 * 1000);
      topics.publish("workspace");
      if (topicThrottleMs) {
        await vi.advanceTimersByTimeAsync(599);
        expect(read).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(read).toHaveBeenCalledTimes(2);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("计时读数异常倒退时也最多等待一个节流间隔", async () => {
    vi.useFakeTimers();
    const now = vi.spyOn(performance, "now").mockReturnValueOnce(5000).mockReturnValue(0);
    try {
      const topics = fakeTopicBus();
      const read = vi.fn((key: string) => Promise.resolve(key));
      const mirror = createBackendMirror({ read, topics: ["workspace"], topicBus: topics.bus, topicThrottleMs: 1000 });
      const stop = mirror.subscribe("a", () => {});
      topics.publish("workspace");
      await vi.advanceTimersByTimeAsync(1000);
      expect(read).toHaveBeenCalledTimes(2);
      stop();
    } finally {
      now.mockRestore();
      vi.useRealTimers();
    }
  });

  it("coalesces topic bursts and cancels the pending read when the last subscriber leaves", async () => {
    vi.useFakeTimers();
    try {
      const topics = fakeTopicBus();
      const read = vi.fn((key: string) => Promise.resolve(key));
      const mirror = createBackendMirror({ read, topics: ["workspace"], topicBus: topics.bus, topicThrottleMs: 1000 });
      topics.publish("workspace");
      expect(read).not.toHaveBeenCalled();
      const stop = mirror.subscribe("a", () => {});
      expect(read).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 9; i++) {
        topics.publish("workspace");
        await vi.advanceTimersByTimeAsync(100);
      }
      expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(read).toHaveBeenCalledTimes(2);
      topics.publish("workspace");
      stop();
      await vi.advanceTimersByTimeAsync(1000);
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("给数组：任一主题命中时全部键重读，别的主题不重读", async () => {
    const topics = fakeTopicBus();
    const read = vi.fn((key: string) => Promise.resolve(key));
    const mirror = createBackendMirror({ read, topics: ["workspace"], topicBus: topics.bus });
    mirror.subscribe("a", () => {});
    mirror.subscribe("b", () => {});
    await flush();
    expect(read).toHaveBeenCalledTimes(2);

    topics.publish("backup");
    await flush();
    expect(read).toHaveBeenCalledTimes(2);

    topics.publish("safe-mode", "workspace");
    await flush();
    expect(read.mock.calls.map(([key]) => key)).toEqual(["a", "b", "a", "b"]);
  });

  it("给函数：只有主题命中的键重读，别的资料库的变化不误伤", async () => {
    const topics = fakeTopicBus();
    const read = vi.fn((key: string) => Promise.resolve(key));
    const mirror = createBackendMirror({
      read,
      topics: (key: string): StateTopic[] => [`vocabulary:${key}`],
      topicBus: topics.bus,
    });
    mirror.subscribe("L1", () => {});
    mirror.subscribe("L2", () => {});
    await flush();
    read.mockClear();

    topics.publish("vocabulary", "vocabulary:L2", "library:L2");
    await flush();
    expect(read.mock.calls.map(([key]) => key)).toEqual(["L2"]);
  });

  it("有订阅者时才挂主题总线，最后一个订阅者离开后退订；没给 topics 的镜像不挂", async () => {
    const topics = fakeTopicBus();
    const mirror = createBackendMirror({
      read: (key: string) => Promise.resolve(key),
      topics: ["desk"],
      topicBus: topics.bus,
    });
    expect(topics.size()).toBe(0);
    const stopA = mirror.subscribe("a", () => {});
    const stopB = mirror.subscribe("b", () => {});
    expect(topics.size()).toBe(1);
    stopA();
    expect(topics.size()).toBe(1);
    stopB();
    expect(topics.size()).toBe(0);

    const plain = createBackendMirror({ read: (key: string) => Promise.resolve(key), topicBus: topics.bus });
    const stop = plain.subscribe("a", () => {});
    expect(topics.size()).toBe(0);
    stop();
  });

  it("漏掉的主题可能改变可见范围，补读失败不能留旧值", async () => {
    let missed: (() => void) | undefined;
    const read = vi.fn((key: string) => Promise.resolve(key));
    const mirror = createBackendMirror({
      read,
      topics: ["safe-mode"],
      clearOnTopics: ["safe-mode"],
      topicBus: {
        subscribe: (_listener, onMissed) => {
          missed = onMissed;
          return () => {};
        },
      },
    });
    const stop = mirror.subscribe("a", () => {});
    await flush();
    expect(mirror.snapshot("a").value).toBe("a");
    read.mockRejectedValueOnce("offline");
    missed?.();
    expect(mirror.snapshot("a").value).toBeNull();
    await flush();
    expect(mirror.snapshot("a")).toMatchObject({ value: null, error: "offline" });
    stop();
  });

  it("总线恢复后每个仍被订阅的键重读一次，补上没挂上期间的变化", async () => {
    let missed: (() => void) | undefined;
    const read = vi.fn((key: string) => Promise.resolve(key));
    const mirror = createBackendMirror({
      read,
      topics: ["workspace"],
      topicBus: {
        subscribe: (_listener, onMissed) => {
          missed = onMissed;
          return () => {};
        },
      },
    });
    mirror.subscribe("a", () => {});
    mirror.subscribe("b", () => {});
    mirror.subscribe("gone", () => {})();
    await flush();
    read.mockClear();
    missed?.();
    await flush();
    expect(read.mock.calls.map(([key]) => key)).toEqual(["a", "b"]);
  });

  it("topics 与 listen 并用：主题让键失效，事件仍可同步接受完整真相", async () => {
    const topics = fakeTopicBus();
    let push: ((value: string) => void) | null = null;
    let reads = 0;
    const mirror = createBackendMirror({
      read: async () => `read-${++reads}`,
      topics: ["subscription"],
      topicBus: topics.bus,
      listen: (_invalidate, accept) => {
        push = (value) => accept("k", value);
        return () => {};
      },
    });
    mirror.subscribe("k", () => {});
    await flush();
    expect(mirror.snapshot("k").value).toBe("read-1");
    push!("pushed");
    expect(mirror.snapshot("k").value).toBe("pushed");
    topics.publish("subscription");
    await flush();
    expect(mirror.snapshot("k").value).toBe("read-2");
  });
});

describe("useMirrorErrorReport", () => {
  it("同一份失败只报一次；失败消失后同一份失败再出现会重新上报", () => {
    const first = new Error("first");
    const report = vi.fn();
    const { rerender } = renderHook(({ error }) => useMirrorErrorReport(error, report), {
      initialProps: { error: null as unknown },
    });
    expect(report).not.toHaveBeenCalled();

    rerender({ error: first });
    rerender({ error: first });
    expect(report.mock.calls).toEqual([[first]]);

    const second = new Error("second");
    rerender({ error: second });
    expect(report.mock.calls).toEqual([[first], [second]]);

    rerender({ error: null });
    rerender({ error: second });
    expect(report.mock.calls).toEqual([[first], [second], [second]]);
  });

  it("上报函数换了身份也不重报同一份失败", () => {
    const failure = new Error("failure");
    const calls: unknown[] = [];
    const { rerender } = renderHook(({ error }) => useMirrorErrorReport(error, (reported) => calls.push(reported)), {
      initialProps: { error: failure as unknown },
    });
    rerender({ error: failure });
    rerender({ error: failure });
    expect(calls).toEqual([failure]);
  });

  it("可选不报的失败不上报；之后出现的另一份失败照常上报", () => {
    const lensChanged = { code: "lensChanged" };
    const other = new Error("other");
    const report = vi.fn();
    const ignore = (error: unknown) => isErrorCode(error, "lensChanged");
    const { rerender } = renderHook(({ error }) => useMirrorErrorReport(error, report, ignore), {
      initialProps: { error: lensChanged as unknown },
    });
    rerender({ error: lensChanged });
    expect(report).not.toHaveBeenCalled();
    rerender({ error: other });
    expect(report.mock.calls).toEqual([[other]]);
  });

  it("去重不吞掉调用方自己的“每次失败都清空已读结果”", () => {
    const lensChanged = { code: "lensChanged" };
    const first = new Error("first");
    const second = new Error("second");
    const report = vi.fn();
    const cleared: unknown[] = [];
    const ignore = (error: unknown) => isErrorCode(error, "lensChanged");
    const { rerender } = renderHook(
      ({ error }) => {
        useEffect(() => {
          if (error !== null) cleared.push(error);
        }, [error]);
        useMirrorErrorReport(error, report, ignore);
      },
      { initialProps: { error: first as unknown } },
    );
    rerender({ error: lensChanged });
    rerender({ error: first });
    rerender({ error: second });
    expect(cleared).toEqual([first, lensChanged, first, second]);
    // 被略过的失败不算“失败消失”，所以中间夹着一次不报的失败，同一份失败也不重报。
    expect(report.mock.calls).toEqual([[first], [second]]);
  });
});
