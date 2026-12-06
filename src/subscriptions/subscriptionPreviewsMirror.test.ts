import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { useSubscriptionOldImages, useSubscriptionPreviews } from "./subscriptionPreviewsMirror";

describe("订阅概况与旧库图镜像", () => {
  it("同一安全模式的两个消费者共用一次概况读取", async () => {
    const backend = fakeBackend.typed({ subscription_previews: [] });
    const first = renderHook(() => useSubscriptionPreviews(false, "s-2", null, 0));
    const second = renderHook(() => useSubscriptionPreviews(false, "s-2", null, 0));

    await vi.waitFor(() => expect(first.result.current.value).not.toBeNull());
    await vi.waitFor(() => expect(second.result.current.value).not.toBeNull());
    expect(backend.calls("subscription_previews")).toHaveLength(1);
    first.unmount();
    second.unmount();
  });

  it("订阅 id 串、收图信号与移图计数变化都重读概况", async () => {
    const backend = fakeBackend.typed({ subscription_previews: [] });
    const view = renderHook(({ ids, received, moves }) => useSubscriptionPreviews(false, ids, received, moves), {
      initialProps: { ids: "s-2", received: null as unknown, moves: 0 },
    });
    await vi.waitFor(() => expect(view.result.current.value).not.toBeNull());
    expect(backend.calls("subscription_previews")).toHaveLength(1);

    view.rerender({ ids: "s-2,s-77", received: null, moves: 0 });
    await vi.waitFor(() => expect(backend.calls("subscription_previews")).toHaveLength(2));
    view.rerender({ ids: "s-2,s-77", received: "false:1", moves: 0 });
    await vi.waitFor(() => expect(backend.calls("subscription_previews")).toHaveLength(3));
    view.rerender({ ids: "s-2,s-77", received: "false:1", moves: 1 });
    await vi.waitFor(() => expect(backend.calls("subscription_previews")).toHaveLength(4));
    view.unmount();
  });

  it("旧库图的订阅 id 相同、资料库 id 不同也不共用一键", async () => {
    const backend = fakeBackend.typed({ subscription_old_images: [] });
    const first = renderHook(() => useSubscriptionOldImages("s-2:L", null, 0));
    const second = renderHook(() => useSubscriptionOldImages("s-2:P", null, 0));

    await vi.waitFor(() => expect(first.result.current.value).not.toBeNull());
    await vi.waitFor(() => expect(second.result.current.value).not.toBeNull());
    expect(backend.calls("subscription_old_images")).toHaveLength(2);
    first.unmount();
    second.unmount();
  });

  it("旧库图按订阅 id 与资料库 id 换键，收图信号与移图计数让同一键重读", async () => {
    const backend = fakeBackend.typed({
      subscription_old_images: () => [
        { subscriptionId: "s-2", libraryId: "L", movable: 2, kept: 0 },
        { subscriptionId: "s-2", libraryId: "X", movable: 0, kept: 1 },
      ],
    });
    const view = renderHook(({ targets, received, moves }) => useSubscriptionOldImages(targets, received, moves), {
      initialProps: { targets: "s-2:L", received: null as unknown, moves: 0 },
    });
    await vi.waitFor(() => expect(view.result.current.value).not.toBeNull());
    expect(view.result.current.value?.get("s-2")).toEqual([
      { subscriptionId: "s-2", libraryId: "L", movable: 2, kept: 0 },
    ]);
    expect(backend.calls("subscription_old_images")).toHaveLength(1);

    view.rerender({ targets: "s-2:L", received: "false:1", moves: 0 });
    await vi.waitFor(() => expect(backend.calls("subscription_old_images")).toHaveLength(2));
    view.rerender({ targets: "s-2:L", received: "false:1", moves: 1 });
    await vi.waitFor(() => expect(backend.calls("subscription_old_images")).toHaveLength(3));
    view.rerender({ targets: "s-2:P", received: "false:1", moves: 1 });
    await vi.waitFor(() => expect(backend.calls("subscription_old_images")).toHaveLength(4));
    view.unmount();
  });
});
