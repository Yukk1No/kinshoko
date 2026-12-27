import { afterEach, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { BrowserCard } from "../wall/Wall";
import { leafSelection } from "./localLeaves";
import { useWorkspaceInspector } from "./useWorkspaceInspector";

afterEach(cleanup);

const card = (id: string, libraryId: string) =>
  ({
    id,
    libraryId,
    imageId: id,
    sources: [{ libraryId, libraryName: libraryId, imageId: id, matches: true, unavailable: null, deleted: false }],
  }) as unknown as BrowserCard;

function inspector(initial: {
  selected: string[] | Set<string>;
  cards: BrowserCard[];
  scope?: WorkspaceScope;
  frozen?: SelectionSummary;
  viewing?: BrowserCard;
}) {
  return renderHook(
    ({ selected, cards, scope, frozen, viewing }) =>
      useWorkspaceInspector({
        selected: Array.isArray(selected) ? new Set(selected) : selected,
        setSelected: () => {},
        loadedCards: cards,
        workspaceScope: scope ?? { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        frozen,
        viewing: viewing ?? null,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    { initialProps: initial },
  );
}

it("「全部图片」下选中的图只在一个图库时，详情面板整理那个图库", () => {
  const { result } = inspector({ selected: ["a"], cards: [card("a", "L2")] });
  expect(result.current.selectionLibrary).toBe("L2");
  expect(result.current.eligible).toBe(true);
});

it("范围是某个图库时就是它", () => {
  const { result } = inspector({
    selected: ["a"],
    cards: [],
    scope: { kind: "library", libraryId: "L3", scope: { kind: "all" } },
  });
  expect(result.current.selectionLibrary).toBe("L3");
});

it("列表重读期间选中的图暂时不在已读卡片里：沿用这组选择定下的图库，面板不收起", () => {
  const { result, rerender } = inspector({ selected: ["a"], cards: [card("a", "L2")] });
  rerender({ selected: ["a"], cards: [] });
  expect(result.current.selectionLibrary).toBe("L2");
  expect(result.current.eligible).toBe(true);
});

it("重读期间详情面板仍整理这组选择里的图，不变空", () => {
  const { result, rerender } = inspector({ selected: ["a"], cards: [card("a", "L2")] });
  rerender({ selected: ["a"], cards: [] });
  expect(result.current.panelIds).toEqual(["a"]);
});

it("列表重读期间同一组图换了选择顺序仍沿用原卡，换成同样张数的别组后清空", () => {
  const { result, rerender } = inspector({ selected: ["a", "b"], cards: [card("a", "L2"), card("b", "L2")] });
  rerender({ selected: ["b", "a"], cards: [] });
  expect(result.current.panelIds).toEqual(["a", "b"]);
  rerender({ selected: ["a", "c"], cards: [] });
  expect(result.current.panelIds).toEqual([]);
});

it("修剪掉这组选择后不再沿用读到过的卡片", () => {
  const { result, rerender } = inspector({ selected: ["a", "b"], cards: [card("a", "L2"), card("b", "L2")] });
  rerender({ selected: ["b"], cards: [] });
  expect(result.current.panelIds).toEqual([]);
  expect(result.current.selectionLibrary).toBeNull();
});

it("没读到过的选择定不下图库，不猜一个", () => {
  const { result, rerender } = inspector({ selected: ["a"], cards: [card("a", "L2")] });
  rerender({ selected: ["b"], cards: [] });
  expect(result.current.selectionLibrary).toBeNull();
  expect(result.current.eligible).toBe(false);
});

it("查看器走到收在一摞里的页（#418）：详情面板整理正在看的这一页，不是封面；关查看器后选择回到这一摞", () => {
  let selected = new Set(["b"]);
  const setSelected = vi.fn((next: Set<string> | ((previous: Set<string>) => Set<string>)) => {
    selected = typeof next === "function" ? next(selected) : next;
  });
  const stack = {
    ...card("a0", "L1"),
    set: { key: "pixiv:1", pages: [card("a0", "L1"), card("a1", "L1")] },
  } as unknown as BrowserCard;
  const loadedCards = [stack, card("b", "L1")];
  const { result, rerender } = renderHook(
    ({ viewing, chosen }) =>
      useWorkspaceInspector({
        selected: chosen,
        setSelected,
        loadedCards,
        workspaceScope: { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    { initialProps: { viewing: card("a1", "L1") as BrowserCard | null, chosen: selected } },
  );
  expect([...selected]).toEqual(["a1"]);
  rerender({ viewing: card("a1", "L1"), chosen: selected });
  expect(result.current.panelIds).toEqual(["a1"]);
  rerender({ viewing: null, chosen: selected });
  expect([...selected]).toEqual(["a0"]);
});

it("墙上选中整摞（#418）：详情面板与多选悬浮栏整理它的全部页；查看器里看封面时只整理这一页", () => {
  const stack = {
    ...card("a0", "L1"),
    set: { key: "pixiv:1", pages: [card("a0", "L1"), card("a1", "L1"), card("a2", "L1")] },
  } as unknown as BrowserCard;
  const { result } = inspector({ selected: ["a0", "b"], cards: [stack, card("b", "L1")] });
  expect(result.current.panelIds).toEqual(["a0", "a1", "a2", "b"]);
  expect(result.current.selectionLibrary).toBe("L1");
  const viewed = renderHook(() =>
    useWorkspaceInspector({
      selected: new Set(["a0"]),
      setSelected: () => {},
      loadedCards: [stack],
      workspaceScope: { kind: "all" },
      sources: null,
      setSources: () => {},
      hidden: false,
      viewing: card("a0", "L1"),
      inspectorShown: true,
      onInspectorShown: () => {},
    }),
  );
  expect(viewed.result.current.panelIds).toEqual(["a0"]);
});

it("查看器整理封面时不整理墙上重新选中的图集页", () => {
  const cover = card("a0", "L1");
  const page = card("a1", "L1");
  const { result, rerender } = renderHook(
    ({ viewing }) =>
      useWorkspaceInspector({
        selected: new Set([cover.id, page.id]),
        setSelected: () => {},
        loadedCards: [cover, page],
        workspaceScope: { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    { initialProps: { viewing: null as BrowserCard | null } },
  );
  expect(result.current.panelIds).toEqual(["a0", "a1"]);
  rerender({ viewing: cover });
  expect(result.current.panelIds).toEqual(["a0"]);
});

it("导入后查看中的图片离开已加载页，详情仍整理这张图", () => {
  const viewing = card("a0", "L1");
  const { result, rerender } = renderHook(
    ({ loadedCards }) =>
      useWorkspaceInspector({
        selected: new Set([viewing.id]),
        setSelected: () => {},
        loadedCards,
        workspaceScope: { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    { initialProps: { loadedCards: [viewing] } },
  );
  expect(result.current.panelIds).toEqual(["a0"]);
  rerender({ loadedCards: [card("new", "L1")] });
  expect(result.current.panelIds).toEqual(["a0"]);
});

it("同一批卡片切选时不再读取未选中的墙卡", () => {
  const read = vi.fn(() => "other");
  const cards = [Object.defineProperty(card("other", "L1"), "id", { get: read }), card("a", "L1"), card("b", "L2")];
  const { result, rerender } = inspector({ selected: ["a"], cards });
  expect(result.current.panelIds).toEqual(["a"]);
  read.mockClear();
  rerender({ selected: ["b"], cards });
  expect(result.current.panelIds).toEqual(["b"]);
  expect(read).not.toHaveBeenCalled();
});

it("冻结全选只按摘要报跨库张数，不读取墙卡", () => {
  const read = vi.fn(() => "a");
  const cards = [Object.defineProperty(card("a", "L1"), "id", { get: read })];
  const { result } = inspector({
    selected: ["a", "b"],
    cards,
    frozen: {
      handle: "handle",
      revision: "revision",
      count: 100000,
      libraries: [],
      soleLibrary: null,
      hiddenBySafeMode: 0,
      stackedPages: 0,
      multiSourceCount: 0,
    },
  });
  expect(result.current.across).toEqual({ count: 100000, shares: [], several: 0 });
  expect(result.current.selectedCards).toEqual([]);
  expect(read).not.toHaveBeenCalled();
});

it("查看器跟随跨库副本，整理时跳过不可用的来源", () => {
  const wall = card("a", "L1");
  const copy = card("a", "L2");
  wall.sources![0].unavailable = { code: "libraryMoveBusy" };
  const { result, rerender } = inspector({ selected: ["a"], cards: [wall], viewing: copy });
  expect(result.current.inspected).toBe(copy);
  expect(result.current.panelIds).toEqual([]);
  rerender({ selected: ["a"], cards: [wall], viewing: { ...copy, sources: [] } });
  expect(result.current.inspected).toBeNull();
});

it("跳到文件夹时同一张图改为逐页选择，墙重读期间仍暂留详情", () => {
  const { result, rerender } = inspector({ selected: ["a"], cards: [card("a", "L2")] });
  rerender({ selected: leafSelection(new Set(["a"])), cards: [] });
  expect(result.current.panelIds).toEqual(["a"]);
});
