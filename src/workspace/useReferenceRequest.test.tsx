import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ReferenceRequest } from "../shell/useReferenceNavigation";
import { fakeBackend } from "../test/backend";
import { ToastProvider } from "../ui/Toast";
import { useReferenceRequest } from "./useReferenceRequest";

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
