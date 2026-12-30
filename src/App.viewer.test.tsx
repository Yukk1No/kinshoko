import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { emit } from "@tauri-apps/api/event";
import type { BrowsePage } from "./bindings/BrowsePage";
import { App } from "./App";
import {
  doubleClick,
  library,
  gone,
  clean,
  backend,
  sent,
  push,
  libraryAction,
  openLibrary,
  expandLibrary,
  wallPage,
} from "./App.fixtures";
import type { Args } from "./test/backend";
import { resize } from "./test/platform";
import { pushStateChanged } from "./test/stateChanged";

describe("主窗口", () => {
  it.each([null, library])("查看截图时保留顶栏，主区只有一张大图（图库 %s）", async (opened) => {
    const shots = [
      {
        id: "shot",
        width: 640,
        height: 480,
        createdAt: 1,
        pinned: false,
        collected: [],
        collectionState: "uncollected" as const,
      },
    ];
    backend(opened, clean, {
      capture_history: () => shots,
      delete_captures: async () => {
        shots.pop();
        await pushStateChanged(["capture-history"]);
        return { removedIds: ["shot"], count: 1, token: null, expiresAtMs: null };
      },
    });
    render(<App />);
    if (opened) {
      await screen.findAllByRole("img");
      doubleClick(document.querySelector('[data-id="a"]')!);
      await screen.findByRole("region", { name: "原图查看器" });
    }
    fireEvent.click(await screen.findByRole("button", { name: "截图" }));
    const tile = await screen.findByRole("button", { name: /640 × 480/ });
    expect(document.querySelectorAll(".capture-history")).toHaveLength(1);
    fireEvent.keyDown(tile, { key: " " });
    const preview = document.querySelector<HTMLElement>(".capture-viewer")!;
    expect(preview).toBe(document.activeElement);
    expect(document.querySelector(".app-workspace:not([hidden]) .topbar .k-win-btn")).toBeTruthy();
    expect(document.querySelector(".app-workspace:not([hidden]) .inspector[data-collapsed=false]")).toBeNull();
    expect(document.querySelectorAll(".viewer")).toHaveLength(1);
    expect(preview.closest(".wall-host")).toBeTruthy();
    fireEvent.keyDown(preview, { key: "Escape" });
    await waitFor(() => expect(document.querySelector(".viewer")).toBeNull());
    expect(document.activeElement).toBe(tile);

    fireEvent.keyDown(tile, { key: " " });
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    const trigger = screen.getByRole("button", { name: "截图", expanded: false });
    const bigger = screen.getByRole("region", { name: "原图查看器" });
    fireEvent.keyDown(bigger, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));

    const body = tile.closest(".app-body")!;
    Object.defineProperty(body, "clientWidth", { configurable: true, value: 264 });
    act(() => resize(body));
    fireEvent.click(trigger);
    fireEvent.keyDown(tile, { key: " " });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(screen.getByRole("region", { name: "原图查看器" }), { key: "Delete" });
    await waitFor(() => expect(document.querySelector(".viewer")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("双击打开原图；Esc 返回原位置并把焦点交还参考图", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const wall = document.querySelector<HTMLElement>(".wall")!;
    const card = document.querySelector<HTMLElement>('[data-id="a"]')!;
    wall.scrollTop = 120;
    fireEvent.scroll(wall);
    doubleClick(card);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    expect(viewer.querySelector("img")?.getAttribute("src")).toBe("http://thumb.localhost/L1/a/full");
    fireEvent.keyDown(viewer, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(wall.scrollTop).toBe(120);
    expect(document.activeElement).toBe(card);

    fireEvent.keyDown(card, { key: "Enter" });
    expect(await screen.findByRole("region", { name: "原图查看器" })).toBeTruthy();
  });

  it("详情面板开着时，单击参考图只换内容，不打开查看器；单击空白处内容留空、面板不收", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const inspector = () => document.querySelector<HTMLElement>("aside.inspector")!;
    await waitFor(() => expect(inspector().getAttribute("data-collapsed")).toBe("false"));
    fireEvent.click(document.querySelector<HTMLElement>('[data-id="a"]')!);
    expect(inspector().dataset.selection).toBe("a");
    // 详情面板里没有缩略图（#179）。
    expect(within(inspector()).queryByRole("img")).toBeNull();
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>(".wall-canvas")!);
    expect(inspector().getAttribute("data-collapsed")).toBe("false");
    expect(inspector().querySelector(".selection")).toBeNull();
  });

  it("查看器的下一张 / 上一张按图片墙顺序换图", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const ids = [...document.querySelectorAll<HTMLElement>(".wall [data-id]")].map((card) => card.dataset.id!);
    doubleClick(document.querySelector<HTMLElement>(`[data-id="${ids[0]}"]`)!);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    expect(within(viewer).getByText(`1 / ${ids.length}`)).toBeTruthy();
    fireEvent.click(within(viewer).getByRole("button", { name: "下一张" }));
    await waitFor(() =>
      expect(viewer.querySelector("img")?.getAttribute("src")).toBe(`http://thumb.localhost/L1/${ids[1]}/full`),
    );
    expect(within(viewer).getByText(`2 / ${ids.length}`)).toBeTruthy();
    fireEvent.keyDown(viewer, { key: "ArrowLeft" });
    await waitFor(() =>
      expect(viewer.querySelector("img")?.getAttribute("src")).toBe(`http://thumb.localhost/L1/${ids[0]}/full`),
    );
  });

  it("查看器里按 Del：移到回收站并换到下一张；最后一张换到上一张，删完关闭", async () => {
    const left = new Set(["a", "b", "c"]);
    let revision = 0;
    const cards = ["a", "b", "c"].map((id) => ({
      id,
      width: 100,
      height: 100,
      thumbnail: `L1/${id}/256`,
      adult: false,
    }));
    backend(library, clean, {
      workspace_browse: () => {
        const shown = cards.filter((card) => left.has(card.id));
        return wallPage({ cards: shown, nextCursor: null, total: shown.length }, library, `del-${revision}`);
      },
      workspace_edit_sources: (args: Args) => {
        for (const target of (args as { targets: { imageId: string }[] }).targets) left.delete(target.imageId);
        revision += 1;
        return [];
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="b"]')!);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    const shows = (id: string) =>
      waitFor(() =>
        expect(viewer.querySelector("img")?.getAttribute("src")).toBe(`http://thumb.localhost/L1/${id}/full`),
      );
    fireEvent.keyDown(viewer, { key: "Delete" });
    await shows("c");
    expect(await screen.findByText("已移到回收站")).toBeTruthy();
    await within(viewer).findByText("2 / 2");
    // 按住不放不会接着删。
    fireEvent.keyDown(viewer, { key: "Delete", repeat: true });
    expect(sent("workspace_edit_sources")).toHaveLength(1);
    fireEvent.keyDown(viewer, { key: "Delete" });
    await shows("a");
    await within(viewer).findByText("1 / 1");
    fireEvent.keyDown(viewer, { key: "Delete" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
    expect(sent("workspace_edit_sources")).toHaveLength(3);
  });

  it.each([
    { button: "下一张", nextKey: "ArrowLeft", startAtEnd: false },
    { button: "上一张", nextKey: "ArrowRight", startAtEnd: true },
  ])("$button — 用回车翻到边界后，焦点留在查看器里，方向键可以翻回", async ({ button, nextKey, startAtEnd }) => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const cards = [...document.querySelectorAll<HTMLElement>(".wall [data-id]")];
    const start = startAtEnd ? 1 : cards.length - 2;
    const end = startAtEnd ? 0 : cards.length - 1;
    doubleClick(cards[start]);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    const step = within(viewer).getByRole<HTMLButtonElement>("button", { name: button });
    step.focus();
    expect(document.activeElement).toBe(step);
    fireEvent.keyDown(step, { key: "Enter" });
    // jsdom doesn't dispatch the native button click for Enter.
    fireEvent.click(step);
    await within(viewer).findByText(`${end + 1} / ${cards.length}`);
    expect(step.disabled).toBe(true);
    expect(document.activeElement).toBe(viewer);
    fireEvent.keyDown(document.activeElement!, { key: nextKey });
    expect(await within(viewer).findByText(`${start + 1} / ${cards.length}`)).toBeTruthy();
  });

  it("查看器只盖住图片墙（#179）：左栏、顶栏可用，详情侧栏在旁边跟着 ←/→ 换图，I 键显示或隐藏它", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const ids = [...document.querySelectorAll<HTMLElement>(".wall [data-id]")].map((card) => card.dataset.id!);
    const inspector = () => document.querySelector<HTMLElement>("aside.inspector");
    doubleClick(document.querySelector<HTMLElement>(`[data-id="${ids[0]}"]`)!);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    // 查看器在图片墙所在的区域里，图片大小调整条藏起来；左栏、顶栏与详情侧栏都不是 inert。
    expect(viewer.closest(".wall-host")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "图片大小" })).toBeNull();
    expect(document.querySelector<HTMLElement>(".wall")!.hasAttribute("inert")).toBe(true);
    for (const area of [
      document.querySelector(".rail-slot")!,
      screen.getByRole("complementary", { name: "文件夹" }),
      document.querySelector(".topbar")!,
      inspector()!,
    ]) {
      expect(area.closest("[inert]")).toBeNull();
    }
    expect(inspector()!.dataset.selection).toBe(ids[0]);
    expect(inspector()!.dataset.collapsed).toBe("false");
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    await waitFor(() => expect(inspector()!.dataset.selection).toBe(ids[1]));
    // I 隐藏详情侧栏；换图时保持隐藏。
    fireEvent.keyDown(viewer, { key: "i" });
    expect(inspector()!.dataset.collapsed).toBe("true");
    fireEvent.keyDown(viewer, { key: "ArrowLeft" });
    await waitFor(() =>
      expect(viewer.querySelector("img")?.getAttribute("src")).toBe(`http://thumb.localhost/L1/${ids[0]}/full`),
    );
    expect(inspector()!.dataset.collapsed).toBe("true");
    fireEvent.click(within(viewer).getByRole("button", { name: /^显示详情/ }));
    expect(inspector()!.dataset.collapsed).toBe("false");
    fireEvent.keyDown(viewer, { key: "ArrowRight" });
    await waitFor(() => expect(inspector()!.dataset.selection).toBe(ids[1]));
    // Esc：选择是最后看的那张，侧栏开合不变，那张卡片获得焦点。
    fireEvent.keyDown(viewer, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    const last = document.querySelector<HTMLElement>(`[data-id="${ids[1]}"]`)!;
    expect(last.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll('.wall [aria-selected="true"]')).toHaveLength(1);
    expect(inspector()!.dataset.collapsed).toBe("false");
    expect(document.activeElement).toBe(last);
    expect(screen.getByRole("group", { name: "图片大小" })).toBeTruthy();
  });

  it("查看中在左栏切换浏览范围：离开查看器，进入新的范围（#179）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });
    await expandLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "人物（1 张）" }));
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    expect(screen.getByRole("button", { name: "人物（1 张）" }).getAttribute("aria-current")).toBe("page");
  });

  it("单击已选中的唯一那张打开查看器；多选时单击其中一张只收缩选择（#179）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    const card = (id: string) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    fireEvent.click(card("a"));
    fireEvent.click(card("b"), { ctrlKey: true });
    fireEvent.click(card("a"));
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    expect(document.querySelectorAll('.wall [aria-selected="true"]')).toHaveLength(1);
    fireEvent.click(card("a"));
    expect(await screen.findByRole("region", { name: "原图查看器" })).toBeTruthy();
  });

  it("查看器的下一张越过已读到的卡片时，先读下一页再换图", async () => {
    let second!: (value: BrowsePage) => void;
    const more = new Promise<BrowsePage>((resolve) => {
      second = resolve;
    });
    const cards = Array.from({ length: 500 }, (_, i) => ({
      id: `p${i}`,
      width: 100,
      height: 100,
      thumbnail: `L1/p${i}/256`,
      adult: false,
    }));
    const first: BrowsePage = { cards, nextCursor: "c2", total: 501 };
    const rest: BrowsePage = {
      cards: [{ id: "last", width: 100, height: 100, thumbnail: "L1/last/256", adult: false }],
      nextCursor: null,
      total: 501,
    };
    // 前面的用例保存过滚动锚点；从顶部开始，第一页就够。
    localStorage.clear();
    backend(library, clean, {
      workspace_browse: (args: Args) =>
        (args as { query: { cursor?: string | null } }).query.cursor
          ? more.then((rest) => wallPage(rest))
          : wallPage(first),
    });
    render(<App />);
    await screen.findAllByRole("img");
    // 滚到底：最后一张已读到的卡片挂上，下一页还在路上。
    const wall = document.querySelector<HTMLElement>(".wall")!;
    wall.scrollTop = parseFloat(wall.querySelector<HTMLElement>(".wall-canvas")!.style.height) - 800;
    fireEvent.scroll(wall);
    const lastLoaded = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[data-id="p499"]');
      if (!node) throw new Error("not mounted");
      return node;
    });
    doubleClick(lastLoaded);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    expect(within(viewer).getByText("500 / 501")).toBeTruthy();
    const next = within(viewer).getByRole("button", { name: "下一张" });
    expect((next as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(next);
    await act(async () => {
      second(rest);
      await more;
    });
    await waitFor(() =>
      expect(viewer.querySelector("img")?.getAttribute("src")).toBe("http://thumb.localhost/L1/last/full"),
    );
    expect(within(viewer).getByText("501 / 501")).toBeTruthy();
  });

  it("删掉已读到的最后一张时，先读下一页再换到下一张，不退回上一张", async () => {
    let left = Array.from({ length: 501 }, (_, i) => ({
      id: `p${i}`,
      width: 100,
      height: 100,
      thumbnail: `L1/p${i}/256`,
      adult: false,
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let deleted = false;
    localStorage.clear();
    backend(library, clean, {
      workspace_browse: (args: Args) => {
        const more = (args as { query: { cursor?: string | null } }).query.cursor;
        const answer = () =>
          wallPage(
            {
              cards: more ? left.slice(500) : left.slice(0, 500),
              nextCursor: more || left.length <= 500 ? null : "c2",
              total: left.length,
            },
            library,
            `end-${left.length}`,
          );
        return more || deleted ? held.then(answer) : answer();
      },
      workspace_edit_sources: () => {
        left = left.filter((card) => card.id !== "p499");
        deleted = true;
        return [];
      },
    });
    render(<App />);
    await screen.findAllByRole("img");
    const wall = document.querySelector<HTMLElement>(".wall")!;
    wall.scrollTop = parseFloat(wall.querySelector<HTMLElement>(".wall-canvas")!.style.height) - 800;
    fireEvent.scroll(wall);
    await waitFor(() => expect(document.querySelector('[data-id="p499"]')).toBeTruthy());
    doubleClick(document.querySelector<HTMLElement>('[data-id="p499"]')!);
    const viewer = await screen.findByRole("region", { name: "原图查看器" });
    const src = () => viewer.querySelector("img")?.getAttribute("src");
    fireEvent.keyDown(viewer, { key: "Delete" });
    await waitFor(() => expect(sent("workspace_edit_sources")).toHaveLength(1));
    expect(src()).toBe("http://thumb.localhost/L1/p499/full");
    await act(async () => release());
    await waitFor(() => expect(src()).toBe("http://thumb.localhost/L1/p500/full"));
  });

  it("开启安全模式时关闭查看器，回到图片墙", async () => {
    backend(library, clean, undefined, false);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });
    await push({ kind: "safeModeChanged", libraryId: "L1", on: true });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("正在查看的图查不到（UnknownImage）时关闭查看器", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });
    gone.add("a");
    await push({ kind: "listStale", libraryId: "L1" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("整理在等某个图库的导入收尾时给轻提示，查看与选择照旧（#112）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });

    await act(() => emit("organize-waiting", { libraryId: "L2", finishing: ["工作参考"] }));

    expect(await screen.findByText("导入完成后再整理")).toBeTruthy();
    expect(screen.getByText("「工作参考」的导入完成后自动执行")).toBeTruthy();
    expect(screen.getByRole("region", { name: "原图查看器" })).toBeTruthy();
  });

  it("后端按需切到的另一个图库：它的列表变化刷新图片墙，它的导入任务归它自己（#112）", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });

    await push({ kind: "taskProgress", libraryId: "L2", taskId: "T9", progress: { done: 1, total: 9 } });
    expect(screen.getByRole("region", { name: "原图查看器" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "导入进度" })).getByText("1 / 9")).toBeTruthy();
    await push({ kind: "taskProgress", libraryId: "L1", taskId: "T8", progress: { done: 1, total: 2 } });
    expect(within(screen.getByRole("region", { name: "导入进度" })).getByText("1 / 9")).toBeTruthy();

    gone.add("a");
    await push({ kind: "listStale", libraryId: "L2" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("任何一个图库确认安全模式开启，都关闭查看器回到图片墙：安全模式属于本设备", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    doubleClick(document.querySelector<HTMLElement>('[data-id="a"]')!);
    await screen.findByRole("region", { name: "原图查看器" });

    await push({ kind: "safeModeChanged", libraryId: "L2", on: true });

    await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
  });

  it("登记已有资料库后打开它，取消登记后可以继续建库或重新登记", async () => {
    backend(library);
    render(<App />);
    await screen.findAllByRole("img");
    await openLibrary();
    expect(sent("register_library")).toEqual([{ root: "E:\\私人收藏" }]);
    await libraryAction(/管理图库/);
    fireEvent.click(await screen.findByRole("button", { name: "移除 私人收藏" }));
    await waitFor(() => expect(sent("unregister_library")).toEqual([{ libraryId: "L2" }]));
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(await screen.findByRole("button", { name: "新建图库" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "打开 Kinshoko 图库" })).toBeTruthy();
  });
});
