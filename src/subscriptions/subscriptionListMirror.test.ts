import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Subscription } from "../bindings/Subscription";
import { applyLocalLibraryWrites } from "../pixiv/libraryWrites";
import { pushStateChanged } from "../test/stateChanged";
import { fakeBackend } from "../test/backend";
import { subscription } from "./subscriptions.fixtures";
import {
  acceptAddedLocalSubscriptions,
  acceptRemovedLocalSubscriptions,
  acceptSavedLocalSubscriptions,
  removeLocalSubscription,
  invalidateLocalSubscriptions,
  useLocalSubscriptions,
} from "./subscriptionListMirror";

describe("本机订阅名单镜像", () => {
  const a = subscription("a", "Mika");
  const b = subscription("b", "Mika");
  const saved = { ...a, libraryId: "L2" };
  const fresh = { ...b, skipped: 3 };

  it.each([
    { action: "增", before: [], after: [a], apply: () => acceptAddedLocalSubscriptions([a]) },
    { action: "改", before: [a], after: [saved], apply: () => acceptSavedLocalSubscriptions([saved]) },
    { action: "删", before: [a], after: [], apply: () => acceptRemovedLocalSubscriptions([a.id]) },
  ])("$action A 立即可见，补读带回 B 的变化，旧读最后返回也不回滚", async ({ before, after, apply }) => {
    const old = Promise.withResolvers<Subscription[]>();
    const retry = Promise.withResolvers<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [b, ...before] });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([b, ...before]));
    backend.on("subscriptions", () => old.promise);
    await act(() => pushStateChanged(["subscription"]));
    expect(backend.calls("subscriptions")).toHaveLength(2);
    backend.on("subscriptions", () => retry.promise);
    await act(async () => apply());
    expect(view.result.current.value).toEqual([b, ...after]);
    await act(async () => old.resolve([fresh, ...before]));
    expect(view.result.current.value).toEqual([b, ...after]);
    expect(backend.calls("subscriptions")).toHaveLength(3);
    await act(async () => retry.resolve([fresh, ...after]));
    expect(view.result.current.value).toEqual([fresh, ...after]);
    view.unmount();
  });

  it("同值回执不换序、不取消在途读取，也不补读", async () => {
    const read = Promise.withResolvers<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [a, b] });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([a, b]));
    backend.on("subscriptions", () => read.promise);
    act(invalidateLocalSubscriptions);
    const baseline = view.result.current.value;
    act(() => {
      acceptAddedLocalSubscriptions([{ ...a }]);
      acceptSavedLocalSubscriptions([{ ...b }]);
      acceptRemovedLocalSubscriptions(["missing"]);
    });
    expect(view.result.current.value).toBe(baseline);
    await act(async () => read.resolve([a, fresh]));
    expect(view.result.current.value).toEqual([a, fresh]);
    expect(backend.calls("subscriptions")).toHaveLength(2);
    view.unmount();
  });

  it("连续局部变更只补读一次", async () => {
    const old = Promise.withResolvers<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [b] });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([b]));
    backend.on("subscriptions", () => old.promise);
    await act(async () => invalidateLocalSubscriptions());
    backend.on("subscriptions", () => [fresh, saved]);
    await act(async () => acceptAddedLocalSubscriptions([a]));
    await act(async () => acceptSavedLocalSubscriptions([saved]));
    await act(async () => old.resolve([fresh]));
    expect(view.result.current.value).toEqual([fresh, saved]);
    expect(backend.calls("subscriptions")).toHaveLength(3);
    view.unmount();
  });

  it("卸载时丢弃未发出的补读，重挂只读一次", async () => {
    const old = Promise.withResolvers<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [a] });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([a]));
    backend.on("subscriptions", () => old.promise);
    await act(async () => invalidateLocalSubscriptions());
    await act(async () => acceptRemovedLocalSubscriptions([a.id]));
    view.unmount();
    await act(async () => old.resolve([a]));
    backend.on("subscriptions", () => [fresh]);
    const next = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(next.result.current.value).toEqual([fresh]));
    expect(backend.calls("subscriptions")).toHaveLength(3);
    next.unmount();
  });

  it("改库发出后基准已换，晚到回执交给重读裁决", async () => {
    const write = Promise.withResolvers<Subscription[]>();
    const backend = fakeBackend.typed({ subscriptions: [a], subscription_set_libraries: () => write.promise });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([a]));
    const pending = applyLocalLibraryWrites([{ subscription: a, to: saved.libraryId }]);
    const newer = { ...saved, includeManga: true };
    backend.on("subscriptions", () => [newer]);
    await act(async () => invalidateLocalSubscriptions());
    expect(view.result.current.value).toEqual([newer]);
    await act(async () => {
      write.resolve([saved]);
      await pending;
    });
    expect(view.result.current.value).toEqual([newer]);
    expect(backend.calls("subscriptions")).toHaveLength(3);
    view.unmount();
  });

  it("卸载再挂后不重放上一轮退订", async () => {
    const write = Promise.withResolvers<null>();
    fakeBackend.typed({ subscriptions: () => [{ ...a }], subscription_remove: () => write.promise });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toEqual([a]));
    const pending = removeLocalSubscription(a);
    view.unmount();
    const next = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(next.result.current.value).toEqual([a]));
    await act(async () => {
      write.resolve(null);
      await pending;
    });
    expect(next.result.current.value).toEqual([a]);
    next.unmount();
  });

  it("写入后的重读抢先带回了新订阅时，接受写入结果不再加一遍", async () => {
    const existing = subscription("s1", "Mika");
    const added = subscription("s2", "山田");
    let stored = [existing];
    const backend = fakeBackend.typed({ subscriptions: () => stored });
    const view = renderHook(() => useLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toHaveLength(1));

    stored = [existing, added];
    act(() => invalidateLocalSubscriptions());
    await vi.waitFor(() => expect(view.result.current.value).toHaveLength(2));
    act(() => acceptAddedLocalSubscriptions([added]));

    expect(view.result.current.value?.map((sub) => sub.id)).toEqual(["s1", "s2"]);
    expect(backend.calls("subscriptions")).toHaveLength(2);
    view.unmount();
  });
});
