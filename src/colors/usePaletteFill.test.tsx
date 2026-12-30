// 后台补色由图片页自己开始：走到别处再回来，不为读不出颜色的图重来一遍。
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import { fakeBackend } from "../test/backend";
import { pushStateChanged } from "../test/stateChanged";
import { type ColorSource, EVERYWHERE } from "./useColorCounts";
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

const hook = (here: ColorSource["here"], report = onError) =>
  renderHook(
    (props: { here: ColorSource["here"]; active?: boolean }) =>
      usePaletteFill({ active: false, ...props, safe: false, enabled: true, onError: report }),
    { initialProps: { here } as { here: ColorSource["here"]; active?: boolean } },
  );
const asked = () => fake.calls("palette_fill_start").map(({ args }) => JSON.stringify((args.query ?? args) as unknown));

it("甲处补完去乙处再回来：甲处不重来，也不再拦", async () => {
  const { result, rerender } = hook(A);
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

it("甲处快补完时走到一大批没算完的乙处：不拿甲处剩的几张当乙处的，一直是拦着的", async () => {
  const { result, rerender } = hook(A);
  await waitFor(() => expect(result.current.held).toBe(BROKEN));
  fill = { ...fill, filled: BROKEN - 5, remaining: 5 };
  await act(() => pushStateChanged(["palette-fill"]));
  await waitFor(() => expect(result.current.held).toBeNull());

  // 乙处的开始一直没有回话。
  fake.on("palette_fill_start", () => new Promise(() => {}));
  rerender({ here: B });
  await waitFor(() => expect(result.current.coverage).not.toBeNull());
  expect(result.current.held).toBe(BROKEN);
});

it("整个图库补到一半，先补了别处：补完接着把整个图库补完", async () => {
  const { rerender } = hook(A);
  await waitFor(() => expect(starts()).toBe(1));
  await finish();
  await waitFor(() => expect(starts()).toBe(2));
  const everywhere = asked()[1];

  rerender({ here: B });
  await waitFor(() => expect(starts()).toBe(3));
  expect(asked()[2]).not.toBe(everywhere);
  await finish();
  await waitFor(() => expect(starts()).toBe(4));
  expect(asked()[3]).toBe(everywhere);
  // 整个图库补完了就不再来。
  await finish();
  await act(async () => {});
  expect(starts()).toBe(4);
});

it("数不出还有几张没算完时，报一次原因", async () => {
  const report = vi.fn();
  fake.on("color_counts", () => Promise.reject({ code: "system", detail: "磁盘已满" }));
  hook(A, report);
  await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
  expect(starts()).toBe(0);
});

it("补的途中又导入几张：补完只放过读不出颜色的，新来的接着补", async () => {
  let cover = { ready: 100, pending: 10 };
  fake.on("color_counts", () => ({ counts: [], palettes: { ...cover, version: fill.version } }));
  hook(EVERYWHERE);
  await waitFor(() => expect(starts()).toBe(1));
  // 10 张里 3 张读不出；途中导入的 5 张不在这一批里。
  cover = { ready: 107, pending: 8 };
  fill = { state: "completed", filled: 7, failed: 3, remaining: 0, version: 2 };
  await act(() => pushStateChanged(["palette-fill", "workspace"]));
  await waitFor(() => expect(starts()).toBe(2));

  cover = { ready: 112, pending: 3 };
  fill = { state: "completed", filled: 5, failed: 3, remaining: 0, version: 3 };
  await act(() => pushStateChanged(["palette-fill", "workspace"]));
  await act(async () => {});
  await act(async () => {});
  expect(starts()).toBe(2);
});

// 后端同一份内容只补一次，剩余按内容数；墙上一张卡片算一张。
it("同样的图在两个图库里各有一份：按墙上的张数决定拦不拦，写的张数和右下角相同", async () => {
  fake.on("color_counts", () => ({ counts: [], palettes: { ready: 0, pending: 100, version: fill.version } }));
  const step = (remaining: number): PaletteFillStatus => ({
    state: "running",
    filled: 50 - remaining,
    failed: 0,
    remaining,
    version: fill.version,
  });
  fake.on("palette_fill_start", () => (fill = step(50)));
  const { result } = hook(A);
  await waitFor(() => expect(result.current.running).toBe(true));
  await waitFor(() => expect(result.current.held).toBe(50));

  // 剩 35 份内容，墙上还有 70 张没有颜色。
  fill = step(35);
  await act(() => pushStateChanged(["palette-fill"]));
  await waitFor(() => expect(result.current.held).toBe(35));
  // 剩 25 份、墙上 50 张：零星几张，放行。
  fill = step(25);
  await act(() => pushStateChanged(["palette-fill"]));
  await waitFor(() => expect(result.current.held).toBeNull());
});

it.each([
  ["全部图片", EVERYWHERE],
  ["文件夹", A],
])("%s里读不出颜色的图删掉以后又导入几张：新来的照样补", async (_, here) => {
  let cover = { ready: 100, pending: 10 };
  // 整个图库一直没有要补的，只看眼前这一处。
  covers(
    () => (here === EVERYWHERE ? cover : { ready: 100, pending: 0 }),
    () => cover,
  );
  const { result } = hook(here);
  await waitFor(() => expect(starts()).toBe(1));
  fill = { state: "completed", filled: 0, failed: 10, remaining: 0, version: 2 };
  await act(() => pushStateChanged(["palette-fill", "workspace"]));
  await act(async () => {});
  expect(starts()).toBe(1);

  // 删掉其中 5 张：不用再补。
  cover = { ready: 100, pending: 5 };
  await act(() => pushStateChanged(["workspace"]));
  await waitFor(() => expect(result.current.coverage?.pending).toBe(5));
  expect(starts()).toBe(1);
  // 再导入 5 张，张数和一开始一样，图不一样。
  cover = { ready: 100, pending: 10 };
  await act(() => pushStateChanged(["workspace"]));
  await waitFor(() => expect(starts()).toBe(2));
});

// 正看着的结果按它换成新的一批：不等整个图库都补完。
it("眼前的补完就算赶上了，后台接着补整个图库时也一样；没补完时不算", async () => {
  let cover = { ready: 0, pending: 100 };
  // 整个图库里别处还有 100 张没算完。
  covers(
    () => ({ ready: cover.ready, pending: cover.pending + 100 }),
    () => cover,
  );
  fake.on(
    "palette_fill_start",
    () => (fill = { state: "running", filled: 0, failed: 0, remaining: 100, version: fill.version }),
  );
  const { result } = hook(A);
  await waitFor(() => expect(result.current.running).toBe(true));
  expect(result.current.caughtUp).toBe(false);

  cover = { ready: 100, pending: 0 };
  fill = { state: "completed", filled: 100, failed: 0, remaining: 0, version: 2 };
  await act(() => pushStateChanged(["palette-fill"]));
  await waitFor(() => expect(starts()).toBe(2));
  await waitFor(() => expect(result.current.running).toBe(true));
  expect(result.current.caughtUp).toBe(true);
});

type Cover = { ready: number; pending: number };
/** 按位置给张数：甲处不说就是都算好了，整个图库另算。 */
function covers(everywhere: () => Cover, elsewhere = (): Cover => ({ ready: 10, pending: 0 })) {
  fake.on("color_counts", ({ query }) => {
    const all = (query as ColorSource["here"]).scope.kind === "all";
    const cover = all ? everywhere() : elsewhere();
    return { counts: [], palettes: { ...cover, version: fill.version } };
  });
}

it("整个图库补完以后，人还在甲处、往别处导入了图：接着补；读不出颜色的不重来", async () => {
  let everywhere = { ready: 50, pending: 8 };
  covers(() => everywhere);
  hook(A);
  await waitFor(() => expect(starts()).toBe(1));
  // 8 张里 3 张读不出。
  everywhere = { ready: 55, pending: 3 };
  fill = { state: "completed", filled: 5, failed: 3, remaining: 0, version: 2 };
  await act(() => pushStateChanged(["palette-fill", "workspace"]));
  await act(async () => {});
  // 改了别的东西，图没有变：不重来。
  await act(() => pushStateChanged(["workspace"]));
  await act(async () => {});
  expect(starts()).toBe(1);

  everywhere = { ready: 55, pending: 9 };
  await act(() => pushStateChanged(["workspace"]));
  await waitFor(() => expect(starts()).toBe(2));
  expect(asked()[1]).toBe(asked()[0]);
});

it.each([
  ["补到一半出错", () => (fill = { state: "failed", filled: 0, failed: 0, remaining: BROKEN, version: 1 })],
  ["没启动成", () => Promise.reject({ code: "system", detail: "磁盘已满" })],
])("%s以后先停着；重新打开按颜色找时再试一次，不一直重试", async (_, broken) => {
  fake.on("palette_fill_start", broken);
  const { rerender } = hook(A);
  await waitFor(() => expect(starts()).toBe(1));
  await act(async () => {});
  await act(async () => {});
  expect(starts()).toBe(1);

  rerender({ here: A, active: true });
  await waitFor(() => expect(starts()).toBe(2));
  await act(async () => {});
  await act(async () => {});
  expect(starts()).toBe(2);
  rerender({ here: A, active: false });
  rerender({ here: A, active: true });
  await waitFor(() => expect(starts()).toBe(3));
});

// 界面上没有停下补色的地方：停下都是移除、切换图库时后端自己停的。
it("补整个图库时移除了别的图库、后端停下：接着补剩下的，停在同一处不一直重来", async () => {
  let everywhere = { ready: 50, pending: 200 };
  covers(() => everywhere);
  hook(A);
  await waitFor(() => expect(starts()).toBe(1));
  const cancel = async () => {
    fill = { state: "cancelled", filled: 0, failed: 0, remaining: 100, version: 2 };
    await act(() => pushStateChanged(["palette-fill", "workspace"]));
    await act(async () => {});
    await act(async () => {});
  };
  everywhere = { ready: 100, pending: 60 };
  await cancel();
  await waitFor(() => expect(starts()).toBe(2));
  expect(asked()[1]).toBe(asked()[0]);
  await cancel();
  expect(starts()).toBe(2);
});
