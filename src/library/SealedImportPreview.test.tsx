import { afterEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { Channel } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { fakeBackend } from "../test/backend";
import { intersect } from "../test/platform";
import { SealedImportPreview } from "./SealedImportPreview";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function preview(pauseAt?: number) {
  const reads: string[] = [];
  const pending = Promise.withResolvers<null>();
  const close = vi.fn(() => null);
  fakeBackend.typed({
    open_import_preview: { id: "session", items: Array.from({ length: 200 }, (_, i) => String(i)) },
    read_import_preview: ({ itemId, onChunk }) => {
      reads.push(String(itemId));
      const channel = onChunk as Channel<ArrayBuffer>;
      channel.onmessage(new Uint8Array([1]).buffer);
      channel.onmessage(new ArrayBuffer(0));
      return reads.length === pauseAt ? pending.promise : null;
    },
    close_import_preview: close,
  });
  const urls = new Set<string>();
  let created = 0,
    peak = 0;
  vi.stubGlobal("URL", {
    createObjectURL() {
      const url = "blob:" + ++created;
      urls.add(url);
      peak = Math.max(peak, urls.size);
      return url;
    },
    revokeObjectURL(url: string) {
      urls.delete(url);
    },
  });
  const onClose = vi.fn();
  const { unmount } = render(<SealedImportPreview libraryId="L1" taskId="task" onClose={onClose} />);
  return { reads, urls, peak: () => peak, created: () => created, close, onClose, unmount, pending };
}

it("即使整批都报可见也限制活跃 URL，滚出即释放，滚回按需重取", async () => {
  const observe = vi.spyOn(IntersectionObserver.prototype, "observe");
  const { reads, urls, peak, unmount } = preview();
  await waitFor(() => expect(urls.size).toBeGreaterThan(0));

  expect(reads.length).toBeLessThanOrEqual(24);
  const slots = document.querySelectorAll(".sealed-import-preview-images > *");
  expect(slots).toHaveLength(200);
  const first = screen.getAllByRole("img")[0].getAttribute("src")!;
  await act(async () => {
    for (let i = 0; i < 199; i++) intersect(slots[i], false);
  });
  expect(urls.has(first)).toBe(false);
  expect(urls.size).toBe(1);
  expect(reads.at(-1)).toBe("199");
  await act(async () => {
    intersect(slots[199], false);
    intersect(slots[0], true);
  });
  expect(reads.at(-1)).toBe("0");
  expect(peak()).toBeLessThanOrEqual(24);
  unmount();
  // 原生观察器只接受元素，测试替身不会拒绝 ref 解绑时传入的 null。
  expect(observe.mock.calls.every(([target]) => target instanceof Element)).toBe(true);
  expect(urls.size).toBe(0);
});

it("读取中滚走的图片不生成 URL，下一次只读当前可见项", async () => {
  const { reads, created, pending } = preview(1);
  await waitFor(() => expect(reads).toEqual(["0"]));
  const slots = document.querySelectorAll(".sealed-import-preview-images > *");
  await act(async () => {
    for (let i = 0; i < 199; i++) intersect(slots[i], false);
    pending.resolve(null);
  });
  expect(reads).toEqual(["0", "199"]);
  expect(created()).toBe(1);
});

it("后端撤销预览后清空已显示的图片并停止读取", async () => {
  const { reads, urls, pending, close } = preview(2);
  await waitFor(() => expect(reads).toHaveLength(2));
  await act(async () => pending.reject({ code: "lensChanged" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
  expect(urls.size).toBe(0);
  expect(close).toHaveBeenCalledOnce();
  expect(reads).toHaveLength(2);
});

it.each(["安全模式", "卸载"])("%s 中止后不再拉取，也不接收迟到的结果", async (reason) => {
  const { reads, urls, created, close, onClose, unmount, pending } = preview(2);
  await waitFor(() => expect(reads.length).toBeGreaterThanOrEqual(2));
  expect(urls.size).toBeGreaterThan(0);
  const before = created();
  const count = reads.length;
  if (reason === "卸载") unmount();
  else {
    await act(() => emit("safe-mode-setting", true));
    expect(onClose).toHaveBeenCalledOnce();
  }
  expect(urls.size).toBe(0);
  await act(async () => pending.resolve(null));
  expect(close).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "session" }));
  expect(reads).toHaveLength(count);
  expect(created()).toBe(before);
  expect(screen.queryByRole("img")).toBeNull();
});
