// 文件夹跳转（#519）定位还没完成时又发生别的事，以及跨页的大文件夹。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import type { WorkspacePage } from "./bindings/WorkspacePage";
import {
  backend,
  card,
  inFolder,
  lastQuery,
  other,
  row,
  select,
  status,
  target,
  tile,
} from "./App.folder-directory.fixtures";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const key = `kinshoko.wall.workspace.${JSON.stringify(inFolder("L2", "RH"))}`;
const before = JSON.stringify({ id: "sha-earlier", delta: 7 });
const page = (cards: WorkspaceCard[]): WorkspacePage => ({ cards, total: cards.length, nextCursor: null, status });
const selectedTiles = () => document.querySelectorAll('[data-wall-item][aria-selected="true"]').length;

/** 文件夹的那次浏览先不回答；返回放行它的函数。放行时开着安全模式就不给目标图。 */
function held(app: ReturnType<typeof backend>, cards: WorkspaceCard[]) {
  const waiting: (() => void)[] = [];
  let safeOn = false;
  app.on("set_safe_mode", (args) => {
    safeOn = !!args.on;
    return safeOn;
  });
  app.on("workspace_browse", (args) => {
    const query = args.query as { scope: { kind: string; libraryId?: string } };
    if (query.scope.libraryId !== "L2") return page([other, target]);
    const answer = () => page(safeOn ? cards.filter((c) => c !== target) : cards);
    return new Promise<WorkspacePage>((resolve) => waiting.push(() => resolve(answer())));
  });
  return async () => {
    // 放行一批后可能又发出重读：放到没有新的为止。
    for (let round = 0; round < 4; round++)
      await act(async () => {
        for (const answer of waiting.splice(0)) answer();
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
  };
}

async function jumpAndHold(cards: WorkspaceCard[]) {
  const app = backend();
  const answer = held(app, cards);
  localStorage.setItem(key, before);
  render(<App />);
  await select("sha-target");
  fireEvent.click(await row("参考 / 发型"));
  await waitFor(() => expect(app.calls("workspace_browse").length).toBeGreaterThan(1));
  return { app, answer };
}

async function search(text: string) {
  const box = await screen.findByRole("combobox", { name: "查找参考图" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

describe("文件夹跳转还没定位完（#519）", () => {
  it("旧图还盖着时 Tab 跳过新墙、回车和删除都不响应；露出后焦点交给目标图，才能删除", async () => {
    const { app, answer } = await jumpAndHold([target]);
    app.on("workspace_edit_sources", () => []);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
    await answer();
    act(() => vi.advanceTimersByTime(64));
    const next = tile("sha-target");
    expect(document.querySelector(".wall-held:not([data-fading]) .card")).toBeTruthy();
    expect(next.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement === next).toBe(false);
    // jsdom 不执行 inert 的 Tab 跳过规则，直接派发事件，验证卡片也不会接手。
    expect(next.closest("[data-wall-scroller][inert]")).toBeTruthy();
    expect(screen.getByRole("button", { name: /全部图片/ }).closest("[inert]")).toBeNull();
    fireEvent.keyDown(next, { key: "Enter" });
    fireEvent.keyDown(next, { key: "Delete" });
    expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull();
    expect(app.calls("workspace_edit_sources")).toHaveLength(0);
    fireEvent.load(next.querySelector("img")!);
    act(() => vi.advanceTimersByTime(16));
    expect(next.closest("[inert]")).toBeNull();
    act(() => vi.advanceTimersByTime(48));
    expect(document.activeElement === next).toBe(true);
    vi.useRealTimers();
    fireEvent.keyDown(next, { key: "Delete" });
    await waitFor(() => expect(app.calls("workspace_edit_sources")).toHaveLength(1));
  });

  it("旧图盖着时去过查找框，即使随后焦点回到页面也不再抢回来", async () => {
    const { answer } = await jumpAndHold([target]);
    const box = await screen.findByRole("combobox", { name: "查找参考图" });
    box.focus();
    box.blur();
    await answer();
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 80)));
    expect(document.activeElement === tile("sha-target")).toBe(false);
  });

  it("换到别处：晚到的文件夹结果不改选中、不提示，那个文件夹原先记住的位置还在", async () => {
    const { answer } = await jumpAndHold([]);
    fireEvent.click(screen.getByRole("button", { name: /全部图片/ }));
    await answer();
    await waitFor(() => expect(tile("sha-other")).toBeTruthy());
    expect(selectedTiles()).toBe(0);
    expect(screen.queryByText(/无法定位/)).toBeNull();
    expect(localStorage.getItem(key)).toBe(before);
  });

  it("改了查找条件：这次跳转作废，清掉条件后也不再回头选它", async () => {
    const { app, answer } = await jumpAndHold([other, target]);
    await search("手");
    await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(1));
    await answer();
    fireEvent.click(screen.getByRole("button", { name: "去掉这个条件" }));
    await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(0));
    await answer();
    await waitFor(() => expect(tile("sha-target")).toBeTruthy());
    expect(selectedTiles()).toBe(0);
    expect(screen.queryByText(/无法定位/)).toBeNull();
    expect(localStorage.getItem(key)).toBe(before);
  });

  it("换到另一个图库：晚到的文件夹结果不改选中、不提示", async () => {
    const { app, answer } = await jumpAndHold([]);
    // 两个同名图库：第一个图库行是 L1。
    fireEvent.click(screen.getAllByRole("button", { name: "甲库（2 张）" })[0] as HTMLElement);
    await waitFor(() => expect(lastQuery(app).scope).toMatchObject({ libraryId: "L1" }));
    await answer();
    await waitFor(() => expect(tile("sha-other")).toBeTruthy());
    expect(selectedTiles()).toBe(0);
    expect(screen.queryByText(/无法定位/)).toBeNull();
  });

  it("打开了安全模式：不把看不见的图说成“不在这个文件夹里”，原先记住的位置还在", async () => {
    const { app, answer } = await jumpAndHold([other, target]);
    const book = screen.getByRole("button", { name: /安全模式/ });
    fireEvent.click(book);
    await waitFor(() => expect(app.calls("set_safe_mode")).toHaveLength(1));
    expect(book.getAttribute("aria-pressed")).toBe("true");
    await answer();
    await waitFor(() => expect(tile("sha-other")).toBeTruthy());
    expect(tile("sha-target")).toBeFalsy();
    expect(screen.queryByText(/无法定位/)).toBeNull();
    expect(localStorage.getItem(key)).toBe(before);
  });

  it("连点的第二下不接管焦点（随后的回车不会落到上移过来的另一行）", async () => {
    backend();
    render(<App />);
    await select("sha-target");
    const button = await row("参考 / 发型");
    // fireEvent 返回 false：默认动作（移焦点）已取消。单击照常。
    expect(fireEvent.mouseDown(button, { detail: 1 })).toBe(true);
    expect(fireEvent.mouseDown(button, { detail: 2 })).toBe(false);
  });

  it("定位晚到时画师已经在输入：焦点留在输入框", async () => {
    const { answer } = await jumpAndHold([other, target]);
    const box = await screen.findByRole("combobox", { name: "查找参考图" });
    box.focus();
    await answer();
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 80)));
    expect(document.activeElement).toBe(box);
  });

  it("找不到目标图：那个文件夹原先记住的位置放回去", async () => {
    const { answer } = await jumpAndHold([other]);
    await answer();
    await screen.findByText(/无法定位/);
    expect(localStorage.getItem(key)).toBe(before);
  });
});

describe("文件夹跳转的其他边界（#519）", () => {
  it("安全模式开着时跳转：照常定位并选中", async () => {
    const app = backend();
    app.on("safe_mode", true);
    render(<App />);
    const book = await screen.findByRole("button", { name: /安全模式/ });
    await waitFor(() => expect(book.getAttribute("aria-pressed")).toBe("true"));
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(lastQuery(app).scope).toMatchObject({ libraryId: "L2" }));
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    expect(screen.queryByText(/无法定位/)).toBeNull();
  });

  it("目标是一摞的封面：打开那一摞，只选中这一页", async () => {
    const page2 = card("sha-page2", "L2", "j10");
    const stack: WorkspaceCard = { ...target, set: { key: "set-1", pages: [target, page2] } };
    const app = backend();
    let shown = [other, target];
    app.on("workspace_browse", () => page(shown));
    render(<App />);
    await select("sha-target");
    shown = [stack];
    await act(async () => fireEvent.click(await row("参考 / 发型")));

    await waitFor(() => expect(tile("sha-page2")).toBeTruthy());
    await waitFor(() => expect(tile("sha-target").getAttribute("aria-selected")).toBe("true"));
    expect(tile("sha-page2").getAttribute("aria-selected")).toBe("false");
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");
  });

  it.each([false, true])("目标在很后面的页（跳转时在查找：%s）：每一页只读一次，读到它就停", async (searching) => {
    const many = Array.from({ length: 2200 }, (_, i) => (i === 1200 ? target : card(`sha-m${i}`, "L2", `m${i}`)));
    const app = backend();
    const asked: (string | null)[] = [];
    const stale: number[] = [];
    app.on("workspace_browse", (args) => {
      const query = args.query as { scope: { kind: string }; cursor: string | null; limit: number };
      if (query.scope.kind === "all") return page([other, target]);
      // 查找中跳转不该带着旧条件查目标文件夹。
      if ((args.query as { conditions: { conditions: unknown[] } }).conditions.conditions.length)
        stale.push(query.limit);
      else asked.push(query.cursor);
      const from = Number(query.cursor ?? 0);
      const to = from + query.limit;
      return { ...page(many.slice(from, to)), total: many.length, nextCursor: to < many.length ? String(to) : null };
    });
    render(<App />);
    if (searching) {
      await search("手");
      await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(1));
    }
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));

    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"), { timeout: 15000 });
    expect(new Set(asked).size).toBe(asked.length);
    // 首批按一屏要，之后每页 500：读到第 1200 张用四次。
    expect(asked).toHaveLength(4);
    expect(stale).toEqual([]);
  });
});
