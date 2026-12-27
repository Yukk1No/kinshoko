import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import { useSafeModeSetting } from "../shell/useShellSettings";
import { acceptSafeMode } from "../state/settings";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useCardRequest, useReferenceRequest } from "./useReferenceRequest";
import { useShowUnfinishedTagging } from "./useShowUnfinishedTagging";

afterEach(cleanup);

const card: WorkspaceCard = {
  id: "card",
  libraryId: "L1",
  imageId: "a",
  width: 10,
  height: 10,
  adult: false,
  sources: [],
};

describe.each(["pin", "capture"] as const)("%s 延迟打开", (kind) => {
  function pending() {
    const first = Promise.withResolvers<WorkspaceCard>();
    const backend = fakeBackend.typed({ workspace_card: () => first.promise });
    const request = { libraryId: "L1", imageId: "a", kind };
    const served = { current: null as ReferenceRequest | null };
    const open = vi.fn();
    const showLibrary = vi.fn();
    const mount = () =>
      renderHook(({ target, safe }) => useReferenceRequest(target, served, safe, open, showLibrary), {
        initialProps: { target: request, safe: true },
        wrapper: ToastProvider,
      });
    return { first, backend, request, served, open, showLibrary, mount, ...mount() };
  }

  it("换视角后迟到的成功不导航，切回和重挂也不重播", async () => {
    const { first, request, rerender, served, open, showLibrary, unmount, mount, backend } = pending();
    rerender({ target: request, safe: false });
    await act(async () => first.resolve(card));
    expect(open).not.toHaveBeenCalled();
    expect(showLibrary).not.toHaveBeenCalled();
    expect(served.current).toBe(request);
    rerender({ target: request, safe: true });
    unmount();
    mount();
    expect(backend.calls("workspace_card")).toHaveLength(1);
  });

  it("视角切回后迟到的失败不提示", async () => {
    const { first, request, rerender, served } = pending();
    rerender({ target: request, safe: false });
    rerender({ target: request, safe: true });
    await act(async () => first.reject({ code: "io" }));
    expect(document.querySelector(".k-toast")).toBeNull();
    expect(served.current).toBe(request);
  });

  it("开关同值的范围提交也作废请求，回包前重挂不补读", async () => {
    const { first, request, served, unmount, mount, backend, open } = pending();
    await act(async () => acceptSafeMode(true, true));
    unmount();
    mount();
    await act(async () => first.resolve(card));
    expect(backend.calls("workspace_card")).toHaveLength(1);
    expect(served.current).toBe(request);
    expect(open).not.toHaveBeenCalled();
  });

  it("图片页卸载期间安全模式来回切换，重挂时不把旧请求当成新请求", async () => {
    const { request, served, unmount, mount, backend } = pending();
    renderHook(useSafeModeSetting);
    unmount();
    await act(async () => {
      acceptSafeMode(false, true);
      acceptSafeMode(true, true);
    });
    mount();
    expect(served.current).toBe(request);
    expect(backend.calls("workspace_card")).toHaveLength(1);
  });

  it("当前请求失败只提示一次，重挂不重读", async () => {
    const { first, backend, open, showLibrary, unmount, mount } = pending();
    await act(async () => first.reject({ code: "io" }));
    expect(document.querySelectorAll('.k-toast[data-tone="error"]')).toHaveLength(1);
    expect(open).not.toHaveBeenCalled();
    expect(showLibrary).not.toHaveBeenCalled();
    unmount();
    mount();
    expect(backend.calls("workspace_card")).toHaveLength(1);
  });

  it("同图新请求独立交付，旧回复不能覆盖", async () => {
    const { first, backend, request, rerender, served, open, showLibrary } = pending();
    const next = { ...request };
    backend.on("workspace_card", card);
    rerender({ target: next, safe: true });
    await act(async () => first.resolve({ ...card, id: "old" }));
    expect(served.current).toBe(next);
    expect(open).toHaveBeenCalledExactlyOnceWith(card);
    expect(showLibrary).toHaveBeenCalledTimes(kind === "capture" ? 1 : 0);
  });

  it("原视角未处理完的请求可以重挂补开，只认新挂载的回复", async () => {
    const { first, backend, request, served, open, unmount, mount } = pending();
    unmount();
    const retry = Promise.withResolvers<WorkspaceCard>();
    backend.on("workspace_card", () => retry.promise);
    mount();
    await act(async () => first.resolve(card));
    expect(served.current).toBeNull();
    expect(open).not.toHaveBeenCalled();
    await act(async () => retry.resolve(card));
    expect(open).toHaveBeenCalledExactlyOnceWith(card);
    expect(served.current).toBe(request);
  });
});

it("核验过的卡片随新请求同步打开，不再查卡", () => {
  const backend = fakeBackend.typed({});
  const open = vi.fn();
  const served = { current: null };
  const request = { card, stamp: 1 };
  const { result, rerender } = renderHook((ready: boolean) => {
    useCardRequest(ready ? request : null, served, open);
    return open.mock.calls.length;
  });
  rerender(true);
  expect(result.current).toBe(1);
  expect(open).toHaveBeenCalledExactlyOnceWith(card);
  expect(backend.calls("workspace_card")).toHaveLength(0);
});

it("图片页重新挂载后不再打开已经打开过的参考图；新的请求照常", async () => {
  const backend = fakeBackend.typed({ workspace_card: card });
  const served = { current: null as ReferenceRequest | null };
  const showLibrary = vi.fn();
  const mount = (request: ReferenceRequest) =>
    renderHook(() => useReferenceRequest(request, served, true, () => {}, showLibrary), { wrapper: ToastProvider });
  const request: ReferenceRequest = { libraryId: "L1", imageId: "a", kind: "capture" };

  const first = mount(request);
  await act(async () => {});
  expect(showLibrary).toHaveBeenCalledTimes(1);
  first.unmount();
  mount(request).unmount();
  await act(async () => {});
  expect(showLibrary).toHaveBeenCalledTimes(1);

  mount({ ...request });
  await act(async () => {});
  expect(showLibrary).toHaveBeenCalledTimes(2);
  expect(backend.calls("workspace_card")).toHaveLength(2);
});

it("“查看没有完成自动标签的图”：图片页出错期间按的，重新挂载后补一次；做过的不再做", () => {
  const served = { current: 0 };
  const changeSearch = vi.fn();
  const mount = (request: number) =>
    renderHook(() =>
      useShowUnfinishedTagging({ request, served, onOpenBrowse: () => {}, changeSearch, setWorkspaceScope: () => {} }),
    );
  mount(0).unmount();
  expect(changeSearch).not.toHaveBeenCalled();
  mount(1).unmount();
  mount(1);
  expect(changeSearch).toHaveBeenCalledTimes(1);
});
