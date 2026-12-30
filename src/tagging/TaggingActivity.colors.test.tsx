// 右下角的后台进度：自动标签与整理颜色共用一处，只有一张。
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import type { TaggingStatus } from "../bindings/TaggingStatus";
import { fakeBackend } from "../test/backend";
import { setMedia } from "../test/platform";
import { pushStateChanged } from "../test/stateChanged";
import { tipText } from "../test/tip";
import { TaggingActivity } from "./TaggingActivity";
import { TaggingFeedbackProvider, useTaggingButtonShown } from "./TaggingFeedbackProvider";
import { DONE_MS } from "./useColorProgress";

let fill: PaletteFillStatus;
const busy: TaggingStatus = {
  state: "running",
  model: "PixAI",
  device: "directMl",
  gpu: "RX 6500 XT",
  tagged: 40,
  done: 1,
  remaining: 3,
};
const quiet: TaggingStatus = {
  state: "idle",
  model: "PixAI",
  device: "directMl",
  gpu: "RX 6500 XT",
  tagged: 40,
  unknown: 0,
  failed: { unreadable: 0, crashed: 0 },
};
const filling = (remaining: number, filled = 0, failed = 0): PaletteFillStatus => ({
  state: remaining ? "running" : "completed",
  filled,
  failed,
  remaining,
  version: 2,
});
const settledFill: PaletteFillStatus = { state: "idle", filled: 0, failed: 0, remaining: 0, version: 1 };

async function mount(tagging: TaggingStatus, colors: PaletteFillStatus, props: Record<string, unknown> = {}) {
  fill = colors;
  const fake = fakeBackend({ tagging_status: tagging, tagging_pause: null });
  fake.on("palette_fill_status", () => fill);
  render(
    <TaggingFeedbackProvider safe={false} onOpenSettings={() => {}}>
      <TaggingActivity roomy {...props} />
    </TaggingFeedbackProvider>,
  );
  await waitFor(() => expect(fake.calls("palette_fill_status").length).toBeGreaterThan(0));
  await act(async () => {});
  return fake;
}
async function advance(next: PaletteFillStatus) {
  fill = next;
  await act(() => pushStateChanged(["palette-fill"]));
}
const pills = () => document.querySelectorAll<HTMLElement>(".k-tagging-pill");
/** 圆钮旁边写的字；正让开的旧内容（`aria-hidden`）不算。 */
const text = () => {
  const box = document.querySelector(".k-pill-text")?.cloneNode(true) as Element | undefined;
  box?.querySelectorAll(".k-island-layer[aria-hidden]").forEach((gone) => gone.remove());
  return box?.textContent || null;
};
const arc = (selector: string) => document.querySelector(selector)?.getAttribute("stroke-dasharray") ?? null;
/** 水彩盘每一格里有多少颜料。 */
const pans = (selector = ".k-pill-text") =>
  [...document.querySelectorAll<HTMLElement>(`${selector} .pan`)].map((pan) =>
    Number(pan.style.getPropertyValue("--wet")),
  );
const toasts = () => [...document.querySelectorAll(".k-toast-title")].map((t) => t.textContent);

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe("右下角的后台进度", () => {
  it("只在打标时：仍是原来的圆钮，不写字、没有水彩盘", async () => {
    await mount(busy, settledFill);
    const button = await screen.findByRole("button", { name: "暂停自动标签：还剩 3 张" });
    expect(pills()).toHaveLength(1);
    expect(pills()[0].dataset.wide).toBeUndefined();
    expect(text()).toBeNull();
    expect(pans(".k-tagging-pill")).toEqual([]);
    expect(await tipText(button)).toBe("还剩 3 张");
  });

  it("只在整理颜色时：同一处写在做什么、剩几张，水彩盘一格一格上色", async () => {
    await mount(quiet, filling(435));
    await waitFor(() => expect(text()).toBe("整理颜色剩 435 张"));
    expect(pills()).toHaveLength(1);
    expect(pans()).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(screen.queryByRole("button")).toBeNull();
    // 读不出颜色的 5 张算处理过，照样往前走。
    await advance(filling(300, 95, 5));
    await waitFor(() => expect(text()).toBe("整理颜色剩 300 张"));
    expect(pans()).toEqual([1, 0.75, 0, 0, 0, 0, 0]);
  });

  it("两样都在做时：合成一张，各是一个记号加剩多少，圆钮照样能暂停打标", async () => {
    const fake = await mount(busy, filling(300, 100));
    await waitFor(() => expect(text()).toBe("剩 3 张整理颜色剩 300 张"));
    expect(pills()).toHaveLength(1);
    expect(arc(".k-tagging-arc")).toBe("25 100");
    expect(pans()).toEqual([1, 0.75, 0, 0, 0, 0, 0]);
    // 旁边写着的时候，圆钮角上不再挂一格。
    expect(pans(".k-tagging-activity")).toEqual([]);
    const button = screen.getByRole("button", { name: "暂停自动标签：还剩 3 张" });
    expect(await tipText(button)).toBe("还剩 3 张正在整理颜色，剩 300 张");
    fireEvent.click(button);
    await waitFor(() => expect(fake.calls("tagging_pause")).toHaveLength(1));
  });

  it("两样里打标先完：留下整理颜色，还是同一张", async () => {
    await mount(busy, filling(300, 100));
    await waitFor(() => expect(text()).toContain("剩 3 张"));
    await act(() => emit("tagging-status", quiet));
    await waitFor(() => expect(text()).toBe("整理颜色剩 300 张"));
    expect(pills()).toHaveLength(1);
  });

  it("颜色补完写一下“颜色已整理好”，然后自己收起；打标还在时退回圆钮", async () => {
    await mount(quiet, filling(16, 100));
    await waitFor(() => expect(text()).toContain("剩 16 张"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await advance(filling(0, 116));
    await waitFor(() => expect(text()).toBe("颜色已整理好"));
    expect(pans()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    await act(() => vi.advanceTimersByTimeAsync(DONE_MS + 50));
    expect(pills()).toHaveLength(0);

    await act(() => emit("tagging-status", busy));
    await waitFor(() => expect(pills()).toHaveLength(1));
    expect(text()).toBeNull();
  });

  // 维护者 2026-12-30：结果自己换成新的，不叫画师来点。
  it("从开始到补完收起，胶囊里没有要点的按钮", async () => {
    await mount(quiet, filling(16, 100));
    await waitFor(() => expect(text()).toContain("剩 16 张"));
    expect(screen.queryByRole("button")).toBeNull();
    await advance(filling(0, 116));
    await waitFor(() => expect(text()).toBe("颜色已整理好"));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("补不下去时弹一次通知，胶囊收起", async () => {
    await mount(quiet, filling(300, 100));
    await waitFor(() => expect(text()).toContain("剩 300 张"));
    const failed: PaletteFillStatus = {
      state: "failed",
      filled: 100,
      failed: 0,
      remaining: 300,
      version: 2,
      error: { code: "system", detail: "磁盘已满" },
    };
    await advance(failed);
    await waitFor(() => expect(toasts().filter((t) => t?.startsWith("无法整理其余图的颜色："))).toHaveLength(1));
    await advance({ ...failed });
    expect(toasts().filter((t) => t?.startsWith("无法整理其余图的颜色："))).toHaveLength(1);
    expect(pills()).toHaveLength(0);
  });

  it("读不出进度时报一次原因，订阅页在前面时也一样", async () => {
    const fake = await mount(quiet, settledFill, { slot: "subscriptions" });
    fake.on("palette_fill_status", () => Promise.reject({ code: "system", detail: "磁盘已满" }));
    await act(() => pushStateChanged(["palette-fill"]));
    const read = () => toasts().filter((t) => t?.startsWith("无法读取整理颜色的进度："));
    await waitFor(() => expect(read()).toHaveLength(1));
  });

  it("旁边写不下字时水彩盘摆成一圈，读屏与悬停写全", async () => {
    await mount(quiet, filling(435), { roomy: false });
    const mark = await screen.findByRole("img", { name: "正在整理颜色，剩 435 张" });
    expect(text()).toBeNull();
    expect(pans(".k-color-mark")).toHaveLength(7);
    expect(await tipText(mark)).toBe("正在整理颜色，剩 435 张");
  });

  it("写不下字、两样都在做时：原来的圆钮，角上挂正在上的那一格", async () => {
    await mount(busy, filling(300, 100), { roomy: false });
    const button = await screen.findByRole("button", { name: "暂停自动标签：还剩 3 张" });
    await waitFor(() => expect(pans(".k-tagging-activity")).toEqual([0.75]));
    expect(text()).toBeNull();
    expect(await tipText(button)).toBe("还剩 3 张正在整理颜色，剩 300 张");
  });

  // 没登录的订阅页、没有图库的空页按 solo 决定放不放。
  it("只在整理颜色时，空页上也单独放一个", async () => {
    let solo: boolean | null = null;
    function Probe() {
      solo = useTaggingButtonShown().solo;
      return null;
    }
    fill = filling(300, 100);
    const fake = fakeBackend({ tagging_status: quiet });
    fake.on("palette_fill_status", () => fill);
    render(
      <TaggingFeedbackProvider safe={false} onOpenSettings={() => {}}>
        <Probe />
      </TaggingFeedbackProvider>,
    );
    await waitFor(() => expect(solo).toBe(true));
  });

  describe("像灵动岛一样变形", () => {
    const ISLAND = 560;
    beforeEach(() => document.documentElement.style.setProperty("--t-island", `${ISLAND}ms`));
    afterEach(() => document.documentElement.style.removeProperty("--t-island"));

    it("多一样、少一样、写完成，从头到尾是同一块；收起时先演完再卸下", async () => {
      await mount(busy, settledFill);
      await screen.findByRole("button", { name: /暂停自动标签/ });
      const island = pills()[0];
      await advance(filling(300, 100));
      await waitFor(() => expect(text()).toContain("剩 300 张"));
      expect(pills()[0]).toBe(island);
      await act(() => emit("tagging-status", quiet));
      await waitFor(() => expect(text()).toBe("整理颜色剩 300 张"));
      expect(pills()[0]).toBe(island);

      vi.useFakeTimers({ shouldAdvanceTime: true });
      await advance(filling(0, 400));
      await waitFor(() => expect(text()).toBe("颜色已整理好"));
      expect(pills()[0]).toBe(island);
      await act(() => vi.advanceTimersByTimeAsync(DONE_MS + 20));
      expect(island.dataset.leaving).toBe("wide");
      expect(island.hasAttribute("inert")).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(ISLAND + 20));
      expect(pills()).toHaveLength(0);
    });

    it("收到一半又有事做：接着用原来那一块，到时间也不卸下", async () => {
      await mount(busy, settledFill);
      await screen.findByRole("button", { name: /暂停自动标签/ });
      const island = pills()[0];
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(() => emit("tagging-status", quiet));
      expect(island.dataset.leaving).toBe("round");
      await act(() => vi.advanceTimersByTimeAsync(ISLAND / 2));
      await advance(filling(300, 100));
      await waitFor(() => expect(text()).toBe("整理颜色剩 300 张"));
      expect(pills()[0]).toBe(island);
      await act(() => vi.advanceTimersByTimeAsync(ISLAND * 2));
      expect(pills()[0]).toBe(island);
      expect(island.dataset.leaving).toBeUndefined();
      expect(island.hasAttribute("inert")).toBe(false);
    });

    it("减弱动效时当场换样子、当场收起，宽度由内容撑开，不留动画", async () => {
      setMedia("(prefers-reduced-motion: reduce)", true);
      await mount(busy, filling(300, 100));
      await waitFor(() => expect(text()).toBe("剩 3 张整理颜色剩 300 张"));
      const slots = [...document.querySelectorAll<HTMLElement>(".k-island-slot")];
      expect(slots.length).toBeGreaterThan(0);
      expect(slots.every((slot) => slot.style.width === "")).toBe(true);
      const layers = [...document.querySelectorAll<HTMLElement>(".k-island-layer")];
      expect(layers).toHaveLength(slots.length);
      expect(layers.every((layer) => layer.getAttribute("style") === null)).toBe(true);
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await advance(filling(0, 400));
      await act(() => emit("tagging-status", quiet));
      await waitFor(() => expect(text()).toBe("颜色已整理好"));
      await act(() => vi.advanceTimersByTimeAsync(DONE_MS + 20));
      expect(pills()).toHaveLength(0);
    });
  });

  it("多选收起时是小圆点，两样都写进名称", async () => {
    await mount(busy, filling(435), { collapsed: true });
    await screen.findByRole("img", { name: /还剩 3 张.*正在整理颜色，剩 435 张/ });
    expect(pills()).toHaveLength(0);
  });
});
