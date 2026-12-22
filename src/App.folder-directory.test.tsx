// 详情面板的文件夹目录（#519）：写完整层级，点一行到那个图库的那个文件夹，这张图仍选中。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { App } from "./App";
import type { ImageDetail } from "./bindings/ImageDetail";
import type { WorkspaceCard } from "./bindings/WorkspaceCard";
import {
  backend,
  card,
  inFolder,
  lastQuery,
  other,
  row,
  rows,
  scopes,
  select,
  status,
  target,
  tile,
  block,
} from "./App.folder-directory.fixtures";

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("详情面板的文件夹目录（#519）", () => {
  it("同名文件夹写完整层级，上级和末级分开着色", async () => {
    backend();
    render(<App />);
    await select("sha-target");
    const button = await row("参考 / 发型");
    expect(rows()).toEqual(["人物 / 发型", "参考 / 发型"]);
    expect(button.querySelector(".insp-dir-leaf")?.textContent).toBe("发型");
    expect(button.querySelector(".insp-dir-up")?.textContent).toBe("参考 / ");
  });

  it("点一行：到那张图所在图库的文件夹，这张图仍选中，详情不变", async () => {
    const app = backend();
    render(<App />);
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));

    await waitFor(() => expect(scopes(app).at(-1)).toEqual(inFolder("L2", "RH")));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");
    // 正在看的文件夹不再占一行。
    await waitFor(() => expect(rows()).toEqual(["人物 / 发型"]));
    const tree = await screen.findByRole("tree");
    expect(tree.querySelector('[aria-current="page"]')?.getAttribute("data-folder-id")).toBe("RH");
  });

  it("写完备注直接点文件夹，慢保存只写回原图库的同编号图片", async () => {
    const cards = [card("sha-other", "L1", "shared"), card("sha-target", "L2", "shared")];
    const manualNotes = new Map([["L1", "另一图库的备注"]]);
    const app = backend({ cards, manualNotes });
    let finish!: (value: ImageDetail[]) => void;
    app.on(
      "edit",
      () =>
        new Promise<ImageDetail[]>((resolve) => {
          finish = resolve;
        }),
    );
    render(<App />);
    await select("sha-target", 350);
    const note = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "备注" });
    const folder = await row("参考 / 发型");
    const draft = "先看脸上的灯光";
    act(() => note().focus());
    fireEvent.change(note(), { target: { value: draft } });
    act(() => folder.focus());
    fireEvent.click(folder);

    await waitFor(() => expect(lastQuery(app).scope).toEqual(inFolder("L2", "RH")));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(app.calls("edit").map(({ args }) => args)).toEqual([
      { libraryId: "L2", ids: ["shared"], edits: [{ kind: "setNote", text: draft }] },
    ]);
    expect(note().value).toBe(draft);

    fireEvent.click(screen.getByRole("button", { name: /全部图片/ }));
    await select("sha-other", 100);
    await waitFor(() => expect(note().value).toBe("另一图库的备注"));
    const saved = {
      id: "shared",
      originalName: "L2/shared",
      width: 1,
      height: 1,
      collectedAt: 0,
      sourceLinks: [],
      folders: [{ id: "RH", name: "发型" }],
      note: { manual: draft, sources: [] },
      deletedAt: null,
      versions: { previous: null, newer: [] },
      taggingFailure: null,
      rating: { imageId: "shared", suggested: null, manual: null, effective: null },
    } satisfies ImageDetail;
    manualNotes.set("L2", draft);
    await act(async () => finish([saved]));
    expect(note().value).toBe("另一图库的备注");
    await select("sha-target", 350);
    await waitFor(() => expect(note().value).toBe(draft));
  });

  it("查找中点一行：清掉查找条件，目标图仍选中", async () => {
    const app = backend();
    render(<App />);
    await waitFor(() => expect(tile("sha-target")).toBeTruthy());
    const box = await screen.findByRole("combobox", { name: "查找参考图" });
    fireEvent.change(box, { target: { value: "手" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(1));
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));

    await waitFor(() => expect(lastQuery(app).conditions.conditions).toHaveLength(0));
    expect(lastQuery(app).scope).toEqual(inFolder("L2", "RH"));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  });

  it("查看原图时点一行：离开查看器，回到墙上并选中它", async () => {
    backend();
    render(<App />);
    await select("sha-target");
    fireEvent.pointerDown(tile("sha-target"), { button: 0 });
    fireEvent.click(tile("sha-target"), { detail: 2 });
    fireEvent.doubleClick(tile("sha-target"), { detail: 2 });
    await screen.findByRole("region", { name: "原图查看器" });
    fireEvent.click(await row("参考 / 发型"));

    await waitFor(() => expect(screen.queryByRole("region", { name: "原图查看器" })).toBeNull());
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
  });

  it("目标叠在一摞里：打开那一摞，选中的是这一页", async () => {
    const cover = card("sha-cover", "L2", "j1");
    const stack: WorkspaceCard = { ...cover, set: { key: "set-1", pages: [cover, target] } };
    let shown: WorkspaceCard[] = [other, target];
    const app = backend();
    app.on("workspace_browse", () => ({ cards: shown, total: shown.length, nextCursor: null, status }));
    render(<App />);
    await select("sha-target");
    shown = [stack];
    await act(async () => fireEvent.click(await row("参考 / 发型")));

    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(tile("sha-cover").getAttribute("aria-selected")).toBe("false");
    expect(document.querySelector(".insp-file-name, .insp-file-original")?.textContent).toBe("L2/j9");
  });

  it("只在正在看的文件夹里时整块不出现", async () => {
    backend({ folders: ["RH"] });
    render(<App />);
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect(block()).toBeNull());
  });

  it("不在任何文件夹里时整块不出现", async () => {
    backend({ folders: [] });
    render(<App />);
    await select("sha-target");
    expect(block()).toBeNull();
  });

  it("回收站里的图、树里已经没有的文件夹：只写名字，不能点", async () => {
    backend({ folders: ["RH"], deletedAt: 1 });
    render(<App />);
    await select("sha-target");
    await waitFor(() => expect(rows()).toEqual(["参考 / 发型"]));
    expect(within(block()!).queryByRole("button")).toBeNull();
    cleanup();

    backend({ folders: ["gone"] });
    render(<App />);
    await select("sha-target");
    await waitFor(() => expect(rows()).toEqual(["发型"]));
    expect(within(block()!).queryByRole("button")).toBeNull();
  });

  it("窄窗口里点一行：不把侧栏弹出来盖住目标图", async () => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 700 });
    const app = backend();
    render(<App />);
    await select("sha-target");
    const open = () => document.querySelectorAll(".sidebar-slot[data-float]").length;
    expect(open()).toBe(0);
    fireEvent.click(await row("参考 / 发型"));
    await waitFor(() => expect(scopes(app).at(-1)).toEqual(inFolder("L2", "RH")));
    expect(open()).toBe(0);
  });

  // 按页回答（真后端的游标也是偏移量）：每页两张，`held` 是那个文件夹里的图。
  const paged = (app: ReturnType<typeof backend>, held: () => WorkspaceCard[]) => {
    const cursors: (string | null)[] = [];
    app.on("workspace_browse", (args) => {
      const query = args.query as { scope: { kind: string }; cursor: string | null };
      const list = query.scope.kind === "all" ? [other, target] : held();
      if (query.scope.kind !== "all") cursors.push(query.cursor);
      const from = Number(query.cursor ?? 0);
      const next = from + 2 < list.length ? String(from + 2) : null;
      return { cards: list.slice(from, from + 2), total: list.length, nextCursor: next, status };
    });
    return cursors;
  };
  const fillers = Array.from({ length: 5 }, (_, i) => card(`sha-f${i}`, "L2", `f${i}`));

  it("目标不在第一批结果里：接着读到它为止，不再多读", async () => {
    const app = backend();
    const cursors = paged(app, () => [...fillers.slice(0, 4), target, fillers[4]]);
    render(<App />);
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));

    await waitFor(() => expect(tile("sha-target")?.getAttribute("aria-selected")).toBe("true"));
    expect(cursors.slice(0, 3)).toEqual([null, "2", "4"]);
    expect(screen.queryByText(/无法定位/)).toBeNull();
  });

  it("读完这个文件夹也没有目标图：说一声，不留着看不见的选中", async () => {
    const app = backend();
    const cursors = paged(app, () => fillers);
    render(<App />);
    await select("sha-target");
    fireEvent.click(await row("参考 / 发型"));

    await screen.findByText("无法定位这张图：它已不在这个文件夹里");
    await waitFor(() => expect(document.querySelector(".insp-file-name, .insp-file-original")).toBeNull());
    expect(cursors).toEqual([null, "2", "4"]);
    expect(document.querySelector('[data-wall-item][aria-selected="true"]')).toBeNull();
    // 记给墙的位置要拿掉，否则以后每次进这个文件夹都会为这张图翻到末页。
    expect(localStorage.getItem(`kinshoko.wall.workspace.${JSON.stringify(inFolder("L2", "RH"))}`)).toBeNull();
  });

  it("连点：第一下之后顶上来的那一行不接第二下", async () => {
    const app = backend();
    render(<App />);
    await select("sha-target");
    // 两次点击的间隔由测试给出，不把等待界面重绘的耗时算进连点。
    const start = performance.now();
    const clock = vi.spyOn(performance, "now").mockReturnValue(start);
    try {
      fireEvent.click(await row("人物 / 发型"), { detail: 1 });
      // 点过的那一行不再列出，另一行挪到了指针下面。
      const moved = await row("参考 / 发型");
      clock.mockReturnValue(start + 100);
      fireEvent.click(moved, { detail: 2 });
    } finally {
      clock.mockRestore();
    }

    await waitFor(() => expect(scopes(app).at(-1)).toEqual(inFolder("L2", "PH")));
    expect(scopes(app)).not.toContainEqual(inFolder("L2", "RH"));
  });
});
