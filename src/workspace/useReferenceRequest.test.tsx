import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useReferenceRequest } from "./useReferenceRequest";
import { useShowUnfinishedTagging } from "./useShowUnfinishedTagging";

it("图片页重新挂载后不再打开已经打开过的参考图；新的请求照常", async () => {
  const backend = fakeBackend.typed({ workspace_card: { id: "card" } as never });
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
