// 一大批图还没算完颜色时，“按颜色找”先不能打开，并写明原因；零星几张、坏图与停住的后台都不拦。
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend, expandLibrary, library, sent } from "./App.fixtures";
import type { PaletteFillStatus } from "./bindings/PaletteFillStatus";
import { colorReplies, stubRulerLayout } from "./colors/colors.fixtures";
import { isBulk, STALL_MS } from "./colors/usePaletteFill";
import { pushStateChanged } from "./test/stateChanged";
import { tipText } from "./test/tip";
import "./test/subscriptionsPage";

let cover: { ready: number; pending: number; version: number };
let fill: PaletteFillStatus;

beforeEach(() => {
  localStorage.clear();
  mockConvertFileSrc("windows");
  stubRulerLayout();
  fill = { state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 图库里 `ready` 张算好了、`pending` 张没算；开始补以后停在原处，用 `advance` 往前走。 */
async function start(ready: number, pending: number, overrides: Record<string, unknown> = {}) {
  cover = { ready, pending, version: 1 };
  backend(library, undefined, {
    ...colorReplies,
    tagging_status: {
      state: "idle",
      model: "x",
      device: "cpu",
      gpu: null,
      tagged: 0,
      unknown: 0,
      failed: { unreadable: 0, crashed: 0 },
    },
    color_counts: ({ filters }: { filters: unknown[] }) => ({ counts: filters.map(() => 0), palettes: { ...cover } }),
    palette_fill_status: () => fill,
    palette_fill_start: () => (fill = { ...fill, state: "running", remaining: cover.pending }),
    ...overrides,
  });
  render(<App />);
  await waitFor(() => expect(document.querySelectorAll("[data-wall-item]").length).toBe(2));
}
async function advance(next: Partial<PaletteFillStatus>, covered: Partial<typeof cover> = {}) {
  Object.assign(cover, covered);
  fill = { ...fill, ...next } as PaletteFillStatus;
  await act(() => pushStateChanged(["palette-fill"]));
}
const entry = () => screen.getByRole("button", { name: "按颜色找" });
const panel = () => screen.queryByRole("region", { name: "按颜色找" });
const held = () => waitFor(() => expect(entry().getAttribute("aria-disabled")).toBe("true"));
const freed = () => waitFor(() => expect(entry().getAttribute("aria-disabled")).toBeNull());
const opens = async () => {
  fireEvent.click(entry());
  await waitFor(() => expect(panel()).toBeTruthy());
};
const reason = (left: string) => `颜色整理好后可用，剩 ${left} 张`;
/** 提示里分两行写，中间没有逗号。 */
const note = (left: string) => `颜色整理好后可用剩 ${left} 张`;

describe("多少张算一大批", () => {
  it.each([
    [59, 60, false],
    [60, 300, true],
    [60, 301, false],
    [399, 50_000, false],
    [400, 50_000, true],
  ])("剩 %i 张、一共 %i 张：%s", (left, total, bulk) => expect(isBulk(left, total)).toBe(bulk));
});

describe("一大批图还没算完颜色", () => {
  it("不用打开也自己开始补；入口打不开，悬停与点击都写明原因", async () => {
    await start(100, 435);
    await waitFor(() => expect(sent("palette_fill_start")).toHaveLength(1));
    await held();
    // 仍走得到，读屏念得出原因。
    expect(entry().hasAttribute("disabled")).toBe(false);
    expect(entry().getAttribute("aria-description")).toBe(reason("435"));
    expect(await tipText(entry())).toBe(note("435"));
    expect(document.querySelector(".k-pill-text")?.textContent).toBe("整理颜色剩 435 张");
  });

  it("一直指着时原因一直在，不自己收起", async () => {
    await start(100, 435);
    await held();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await tipText(entry());
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(document.querySelector(".k-tip")?.textContent).toBe(note("435"));
  });

  it("点它不打开选色区，原因自己显示出来", async () => {
    await start(100, 435);
    await held();
    // 指针点它不拿走焦点：查找框一亮，看着就像打开了。
    expect(fireEvent.mouseDown(entry())).toBe(false);
    fireEvent.click(entry());
    await waitFor(() => expect(document.querySelector(".k-tip")?.textContent).toBe(note("435")));
    // 指针移开也留着，看得完；到时间自己收起。
    fireEvent.mouseLeave(entry());
    await act(async () => {});
    expect(document.querySelector(".k-tip")?.textContent).toBe(note("435"));
    expect(panel()).toBeNull();
    expect(entry().getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(document.querySelector(".k-tip")).toBeNull(), { timeout: 5000 });
  });

  it("剩得不多时放行；全部补完照常打开", async () => {
    await start(100, 435);
    await held();
    await advance({ filled: 400, remaining: 35 });
    await freed();
    await advance(
      { state: "completed", filled: 435, remaining: 0, version: 2 },
      { ready: 535, pending: 0, version: 2 },
    );
    await opens();
  });
});

describe("开着选色区走到别处", () => {
  const inFolder = (query: unknown) => (query as { scope: { kind: string } }).scope.kind !== "all";
  it("那里有一大批没算完就收起，上一处补完了没有都一样", async () => {
    await start(5000, 0, {
      color_counts: ({ query, filters }: { query: unknown; filters: unknown[] }) => ({
        counts: filters.map(() => 0),
        palettes: inFolder(query) ? { ready: 0, pending: 435, version: 1 } : { ready: 5000, pending: 0, version: 1 },
      }),
      palette_fill_start: () => (fill = { ...fill, state: "running", remaining: 435 }),
    });
    await opens();
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    await held();
    await waitFor(() => expect(panel()).toBeNull());
  });

  it("在原处导入一大批图时不收起", async () => {
    await start(100, 0);
    await opens();
    cover.pending = 435;
    await act(() => pushStateChanged(["workspace"]));
    await waitFor(() => expect(document.querySelector(".k-pill-text")?.textContent).toContain("剩 435 张"));
    expect(panel()).toBeTruthy();
  });
});

describe("零星几张新图", () => {
  it("照常打开，右下角安静地写进度", async () => {
    await start(5000, 12);
    await waitFor(() => expect(document.querySelector(".k-pill-text")?.textContent).toContain("剩 12 张"));
    expect(entry().getAttribute("aria-disabled")).toBeNull();
    await opens();
  });
});

describe("不会一直打不开", () => {
  it("读不出颜色的图不计在剩余里：补完仍有很多张没颜色，也放行，不再重启", async () => {
    await start(100, 435);
    await held();
    await advance({ state: "completed", failed: 435, remaining: 0, version: 2 }, { version: 2 });
    await freed();
    await opens();
    expect(sent("palette_fill_start")).toHaveLength(1);
  });

  it("后台一直没有进展时放行，又动起来再拦", async () => {
    await start(100, 435);
    await held();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await advance({ filled: 5, remaining: 430 });
    await act(() => vi.advanceTimersByTimeAsync(STALL_MS + 100));
    await freed();
    await advance({ filled: 6, remaining: 429 });
    await held();
  });

  it.each<[string, Partial<PaletteFillStatus>]>([
    ["停下", { state: "cancelled" }],
    ["出错", { state: "failed", error: { code: "system", detail: "磁盘已满" } } as Partial<PaletteFillStatus>],
  ])("后台%s时放行", async (_, next) => {
    await start(100, 435);
    await held();
    await advance({ ...next, remaining: 435 });
    // 停下以后会再试一次；再停下就不试了。
    await act(async () => {});
    await advance({ ...next, remaining: 435 });
    await freed();
    await opens();
  });

  it("后台没启动成时放行", async () => {
    await start(100, 435, {
      palette_fill_start: () => Promise.reject({ code: "system", detail: "磁盘已满" }),
    });
    await waitFor(() => expect(sent("palette_fill_start").length).toBeGreaterThan(0));
    await freed();
    await opens();
  });
});
