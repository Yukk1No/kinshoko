import { expect, it, vi } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { waitFor } from "@testing-library/react";
import { fakeBackend } from "../test/backend";
import { imageSetTagsMirror } from "./library";

it("选中不变时，成员、标签、词表与安全模式变更也会刷新共同标签", async () => {
  const read = vi.fn(() => []);
  fakeBackend.typed({ image_set_tags: read });
  const key = JSON.stringify(["L1", "pixiv:42", "zh-CN", true]);
  const stop = imageSetTagsMirror.subscribe(key, () => {});
  try {
    await waitFor(() => expect(imageSetTagsMirror.snapshot(key).value).toEqual([]));
    let count = 1;
    for (const topic of ["library-images", "library-list", "workspace", "vocabulary", "safe-mode"]) {
      await emit("state-changed", { topics: [topic] });
      count += 1;
      await waitFor(() => expect(read).toHaveBeenCalledTimes(count), { timeout: 1000 });
    }
  } finally {
    stop();
  }
});
