import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { createRef } from "react";
import { App } from "../App";
import { backend, lastQuery, status as registered } from "../App.folder-directory.fixtures";
import * as shell from "../shell/useSafeMode";
import { workspaceStatusKey, workspaceStatusMirror } from "../state/library";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { ObservedWall } from "./Wall.results.fixtures";
import { api, Harness } from "./useWallActions.fixtures";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { loadStoredAnchor } from "./core";
import { Wall, type WallHandle } from "./Wall";
import { fakeBackend } from "../test/backend";
import { workspaceCard } from "../test/workspacePage";
import { createLocalBrowsePager, wallAnchorKey } from "./wallShared";

let replies: ((page: WorkspacePage) => void)[];
beforeEach(() => {
  replies = [];
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 961 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 669 });
  mockConvertFileSrc("windows");
  fakeBackend.typed({ workspace_browse: () => new Promise<WorkspacePage>((resolve) => replies.push(resolve)) });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("同名图库切换后，翻页带回同一登记状态不重画主窗口，移除全部图库仍切换到引导页", async () => {
  const app = backend();
  const windowRender = vi.spyOn(shell, "useSafeMode");
  try {
    render(<App />);
    const libraries = await screen.findAllByRole("button", { name: "甲库（2 张）" });
    await act(async () => fireEvent.click(libraries[1]));
    expect(lastQuery(app).scope).toMatchObject({ kind: "library", libraryId: "L2" });
    expect(windowRender).toHaveBeenCalled();
    const key = workspaceStatusKey(windowRender.mock.results.at(-1)!.value.lensSafe);
    expect(workspaceStatusMirror.snapshot(key).value).toEqual(registered);
    windowRender.mockClear();
    for (let i = 0; i < 3; i++) await act(async () => workspaceStatusMirror.accept(key, { ...registered }));
    expect(windowRender).not.toHaveBeenCalled();
    const empty = { revision: "empty", libraries: [] };
    app.on("registered_libraries", []);
    app.on("workspace_browse", () => ({ cards: [], total: 0, nextCursor: null, status: empty }));
    await act(async () => workspaceStatusMirror.accept(key, empty));
    expect(workspaceStatusMirror.snapshot(key).value).toEqual(empty);
    expect(windowRender).toHaveBeenCalled();
    expect(document.querySelector(".library-start-content")).not.toBeNull();
  } finally {
    windowRender.mockRestore();
  }
});

it("provider refresh keeps the viewed card in place while the new page loads and after it replaces the old one", async () => {
  const cards = Array.from({ length: 121 }, (_, index) => ({
    id: String(index),
    width: 100,
    height: 100,
    adult: false,
    thumbnail: "A/" + index + "/256",
    libraryId: "A",
    imageId: String(index),
    sources: [],
  }));
  const page: WorkspacePage = {
    cards,
    total: cards.length,
    nextCursor: null,
    status: { revision: "r", libraries: [] },
  };
  const props = {
    scope: { kind: "all" as const },
    workspaceScope: { kind: "all" as const },
    safeMode: true,
    selected: new Set<string>(),
    onSelectionChange: () => {},
    onOpenImage: () => {},
    viewerOpen: false,
  };
  const view = render(<Wall {...props} reloadKey={0} />);
  await act(async () => replies[0](page));
  await screen.findAllByRole("img");
  const wall = document.querySelector<HTMLElement>(".wall")!;
  wall.scrollTop = 2000;
  fireEvent.scroll(wall);
  const visibleBefore = [...wall.querySelectorAll<HTMLElement>(".card")].find((card) => {
    const top = parseFloat(card.style.top);
    return top >= wall.scrollTop && top < wall.scrollTop + wall.clientHeight;
  })!;
  const originalId = visibleBefore.dataset.id;
  const originalOffset = parseFloat(visibleBefore.style.top) - wall.scrollTop;

  view.rerender(<Wall {...props} reloadKey={1} />);
  // 修订号前进不清空图片墙（#142）：卡片留着，画布不塌，滚动位置不被夹回顶部。
  expect(wall.querySelector('[data-id="' + originalId + '"]')).not.toBeNull();
  expect(wall.scrollTop).toBe(2000);
  // 新的一页在最前面多了一张图；正在看的那张仍在原来的视口位置。
  const inserted = { ...cards[0], id: "new", imageId: "new", thumbnail: "A/new/256" };
  await act(async () => replies.at(-1)!({ ...page, cards: [inserted, ...cards], total: cards.length + 1 }));
  expect(wall.dataset.total).toBe("122");
  const restored = wall.querySelector<HTMLElement>('[data-id="' + originalId + '"]')!;
  expect(parseFloat(restored.style.top) - wall.scrollTop).toBeCloseTo(originalOffset);
});

const folder = { kind: "folder", id: "F" } as const;
const props = {
  scope: folder,
  workspaceScope: { kind: "library", libraryId: "A", scope: folder } as const,
  reloadKey: 0,
  safeMode: false,
  selected: new Set<string>(),
  onSelectionChange: () => {},
  onOpenImage: () => {},
  viewerOpen: false,
};
const key = wallAnchorKey(props.workspaceScope);
const stored = JSON.stringify({ id: "missing", delta: 20 });
const library = { id: "A", name: "A", root: "A" };
const status = { revision: "r", libraries: [{ library, unavailable: null }] };
const makeCard = (id: string) => workspaceCard({ id, width: 100, height: 100 }, "A");
const batch = (index: number): WorkspacePage => ({
  cards: Array.from({ length: 500 }, (_, i) => makeCard(String(index * 500 + i))),
  total: 10000,
  nextCursor: index === 19 ? null : String(index + 1),
  status,
});

it.each([
  null,
  "{}",
  "{",
  "null",
  "[]",
  '"missing"',
  '{"id":0,"delta":0}',
  '{"id":"","delta":0}',
  '{"delta":0}',
  '{"id":"missing"}',
  '{"id":"missing","delta":"20"}',
  '{"id":"missing","delta":1e400}',
])("万图文件夹没有可用的滚动位置时只读首屏（%s）", async (raw) => {
  if (raw !== null) localStorage.setItem(key, raw);
  render(<Wall {...props} />);
  await act(async () => replies[0](batch(0)));
  expect(replies).toHaveLength(1);
  expect(document.querySelector(".wall")?.getAttribute("data-total")).toBe("10000");
  expect(localStorage.getItem(key)).toBe(raw);
});

it("读取滚动位置时存储不可用，视作没有位置", () => {
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  try {
    expect(loadStoredAnchor(key)).toBeNull();
  } finally {
    read.mockRestore();
  }
});

it("深层位置按原始 ID 追到目标页并保留负小数偏移", async () => {
  const id = " 550 ";
  localStorage.setItem(key, JSON.stringify({ id, delta: -12.5 }));
  render(<Wall {...props} />);
  await act(async () => replies[0](batch(0)));
  expect(replies).toHaveLength(2);
  const page = batch(1);
  page.cards[50] = makeCard(id);
  await act(async () => replies[1](page));
  expect(replies).toHaveLength(2);
  const wall = document.querySelector<HTMLElement>(".wall")!;
  const card = wall.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  expect(wall.scrollTop - parseFloat(card.style.top)).toBeCloseTo(-12.5);
});

it("追到第 5 万张时首屏仍轻量，其后每页 1000 张", async () => {
  localStorage.setItem(key, JSON.stringify({ id: "49999", delta: 0 }));
  const limits: number[] = [];
  fakeBackend.typed({
    workspace_browse: ({ query }) => {
      const { limit, cursor } = query as WorkspaceQuery;
      limits.push(limit);
      const start = Number(cursor);
      return {
        cards: Array.from({ length: limit }, (_, i) => makeCard(String(start + i))),
        nextCursor: String(start + limit),
        total: 60000,
        status,
      };
    },
  });
  const deliver = vi.fn(() => false);
  render(<Wall {...props} browsePager={{ ...createLocalBrowsePager(), deliver }} />);
  await act(async () => {});
  expect(deliver).toHaveBeenCalledOnce();
  expect(limits[0]).toBeGreaterThanOrEqual(16);
  expect(limits[0]).toBeLessThanOrEqual(64);
  expect(limits).toHaveLength(51);
  expect(new Set(limits.slice(1))).toEqual(new Set([1000]));
});

it("临时跳转先按普通页定位，超过常规重读范围后再用大页", async () => {
  const limits: number[] = [];
  fakeBackend.typed({
    workspace_browse: ({ query }) => {
      limits.push((query as WorkspaceQuery).limit);
      return new Promise<WorkspacePage>((resolve) => replies.push(resolve));
    },
  });
  localStorage.setItem(key, stored);
  render(<Wall {...props} reveal="missing" />);
  for (let i = 0; i < 5; i++) await act(async () => replies[i](batch(i)));
  expect(limits.slice(1, 4)).toEqual([500, 500, 500]);
  expect(limits.at(-1)).toBe(1000);
});

it("深层刷新把追读整页和余量里的已有占位图一并告知后端", async () => {
  const queries: WorkspaceQuery[] = [];
  fakeBackend.typed({
    workspace_browse: ({ query }) => {
      queries.push(query as WorkspaceQuery);
      return new Promise<WorkspacePage>((resolve) => replies.push(resolve));
    },
  });
  const cards = Array.from({ length: 2000 }, (_, i) => ({ ...makeCard(String(i)), placeholder: "data:,a" }));
  const view = render(<Wall {...props} />);
  await act(async () => replies[0]({ cards, total: cards.length, nextCursor: null, status }));
  view.rerender(<Wall {...props} reloadKey={1} selected={new Set(["1800"])} />);
  const first = queries[1].limit;
  await act(async () => replies[1]({ cards: cards.slice(0, first), total: cards.length, nextCursor: "more", status }));
  expect(queries[2].limit).toBe(1000);
  expect(queries[2].knownPlaceholders).toEqual(cards.slice(first, first + 1100).map((card) => card.id));
});

it("1500 张跨图库回收和失败放回保留原顺序，不对每张图扫描整批", async () => {
  const cards = Array.from({ length: 1500 }, (_, i) =>
    workspaceCard({ id: String(i), width: 100, height: 100 }, i % 2 ? "B" : "A"),
  );
  fakeBackend.typed({
    workspace_browse: { cards, total: cards.length, nextCursor: null, status },
    workspace_edit_sources: [{ libraryId: "B", error: { code: "message", message: "写不进" } }],
  });
  const wall = createRef<WallHandle>();
  const returned = vi.fn();
  let shown: string[] = [];
  render(
    <>
      <ObservedWall
        {...props}
        ref={wall}
        onPutBack={returned}
        onCardsChange={(items) => {
          shown = items.map((item) => item.id);
        }}
      />
      <Harness
        removeCards={(items, intent) => {
          const complete = wall.current!.remove(
            items.map((item) => item.id),
            intent,
          );
          return (failed) => complete(failed.map((item) => item.id));
        }}
      />
    </>,
  );
  await act(async () => {});
  const includes = vi.spyOn(Array.prototype, "includes");
  let scans: number;
  try {
    await act(async () => api.edit(cards, [{ kind: "delete" }], true));
    scans = includes.mock.calls.filter(([value]) => value && typeof value === "object" && "imageId" in value).length;
  } finally {
    includes.mockRestore();
  }
  const failed = cards.filter((card) => card.libraryId === "B").map((card) => card.id);
  expect(returned).toHaveBeenCalledExactlyOnceWith(failed);
  expect(shown).toEqual(failed);
  expect(scans).toBe(0);
});

it("万图文件夹读完仍找不到锚点，再次进入只读首屏", async () => {
  localStorage.setItem(key, stored);
  const view = render(<Wall {...props} />);
  for (let i = 0; i < 20; i++) {
    expect(localStorage.getItem(key)).toBe(stored);
    await act(async () => replies[i](batch(i)));
  }
  expect(localStorage.getItem(key)).toBeNull();
  view.unmount();
  render(<Wall {...props} />);
  await act(async () => replies[20](batch(0)));
  expect(replies).toHaveLength(21);
  expect(document.querySelector(".wall")?.getAttribute("data-total")).toBe("10000");
});

it("追下一页时不重查已经排除的卡片", async () => {
  localStorage.setItem(key, stored);
  render(<Wall {...props} />);
  const page = batch(0);
  const read = vi.fn(() => "0");
  Object.defineProperty(page.cards[0], "id", { get: read });
  await act(async () => replies[0](page));
  expect(read).toHaveBeenCalled();
  read.mockClear();
  await act(async () => replies[1](batch(1)));
  expect(replies).toHaveLength(3);
  expect(read).not.toHaveBeenCalled();
});

it.each(["offline", "safe", "reveal", "newer", "incomplete", "hidden"])(
  "保留可能暂时不可见或另有用途的锚点（%s）",
  async (reason) => {
    localStorage.setItem(key, stored);
    const onRevealed = vi.fn();
    render(
      <Wall
        {...props}
        safeMode={reason === "safe"}
        hidden={reason === "hidden"}
        reveal={reason === "reveal" ? "missing" : null}
        onRevealed={onRevealed}
      />,
    );
    const newer = JSON.stringify({ id: "missing", delta: 45 });
    if (reason === "newer") localStorage.setItem(key, newer);
    await act(async () =>
      replies[0]({
        cards: [makeCard("other")],
        total: reason === "incomplete" ? 2 : 1,
        nextCursor: null,
        status:
          reason === "offline"
            ? { revision: "r", libraries: [{ library, unavailable: { code: "libraryMoveBusy" } }] }
            : status,
      }),
    );
    if (reason === "reveal") expect(onRevealed).toHaveBeenCalledWith(false);
    expect(localStorage.getItem(key)).toBe(reason === "newer" ? newer : stored);
  },
);

it("锚点在下一页的图集中时停在封面，不再追页也不删除位置", async () => {
  localStorage.setItem(key, stored);
  render(<Wall {...props} stackSets />);
  await act(async () => replies[0](batch(0)));
  const page = batch(1);
  const cover = page.cards[0];
  page.cards[0] = { ...cover, set: { key: "stack", pages: [cover, makeCard("missing")] } };
  await act(async () => replies[1](page));
  expect(replies).toHaveLength(2);
  expect(document.querySelector<HTMLElement>(".wall")!.scrollTop).toBeGreaterThan(0);
  expect(localStorage.getItem(key)).toBe(stored);
});

it("查找打断跳转后，回到同一文件夹保留刚放回的位置，之后正常进入才清除失效位置", async () => {
  const browsePager = createLocalBrowsePager();
  const wall = <Wall {...props} browsePager={browsePager} />;
  localStorage.setItem(key, JSON.stringify({ id: "jump", delta: -12 }));
  const jump = render(<Wall {...props} browsePager={browsePager} reveal="jump" />);
  jump.unmount();
  localStorage.setItem(key, stored);
  const restored = render(wall);
  const page = { cards: [makeCard("other")], total: 1, nextCursor: null, status };
  await act(async () => replies[0](page));
  await act(async () => replies[1](page));
  expect(localStorage.getItem(key)).toBe(stored);
  restored.unmount();
  render(wall);
  await act(async () => replies[2](page));
  expect(localStorage.getItem(key)).toBeNull();
});

it("工作区拒收最后一页时不清理锚点", async () => {
  localStorage.setItem(key, stored);
  const pager = createLocalBrowsePager();
  const deliver = vi.fn(() => false);
  render(<Wall {...props} browsePager={{ ...pager, deliver }} />);
  await act(async () => replies[0]({ cards: [], total: 0, nextCursor: null, status }));
  expect(deliver).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBe(stored);
});
