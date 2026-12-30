// 后台补色由图片页自己开始：走到别处再回来，不为读不出颜色的图重来一遍。
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import type { ColorSource } from "./useColorCounts";
import { usePaletteFill } from "./usePaletteFill";

const BROKEN = 435;
let fill: PaletteFillStatus;
let fake: ReturnType<typeof fakeBackend>;
const folder = (folderId: string) =>
  ({
    scope: { kind: "folder", libraryId: "L1", folderId },
    conditions: { conditions: [] },
    cursor: null,
    limit: 1,
    knownPlaceholders: [],
  }) as unknown as ColorSource["here"];
const A = folder("A");
const B = folder("B");
const onError = () => {};

beforeEach(() => {
  fill = { state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 };
  fake = fakeBackend({});
  // 每个位置都有一大批读不出颜色的图，补多少遍都还是没有颜色。
  fake.on("color_counts", () => ({ counts: [], palettes: { ready: 10, pending: BROKEN, version: fill.version } }));
  fake.on("palette_fill_status", () => fill);
  fake.on(
    "palette_fill_start",
    () => (fill = { state: "running", filled: 0, failed: 0, remaining: BROKEN, version: fill.version }),
  );
});
async function finish() {
  fill = { state: "completed", filled: 0, failed: BROKEN, remaining: 0, version: fill.version + 1 };
  await act(() => pushStateChanged(["palette-fill"]));
}
const starts = () => fake.calls("palette_fill_start").length;

it("甲处补完去乙处再回来：甲处不重来，也不再拦", async () => {
  const { result, rerender } = renderHook(
    ({ here }) => usePaletteFill({ here, safe: false, enabled: true, active: false, turn: 0, onError }),
    { initialProps: { here: A } },
  );
  await waitFor(() => expect(result.current.held).toBe(BROKEN));
  await finish();
  await waitFor(() => expect(result.current.held).toBeNull());
  // 眼前的补完，接着补一遍整个图库。
  await waitFor(() => expect(starts()).toBe(2));
  await finish();

  rerender({ here: B });
  await waitFor(() => expect(starts()).toBe(3));
  await finish();
  await waitFor(() => expect(result.current.held).toBeNull());

  rerender({ here: A });
  await act(async () => {});
  await act(async () => {});
  expect(result.current.held).toBeNull();
  expect(starts()).toBe(3);
});
