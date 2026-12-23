import { createElement, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { SelectionSummary } from "../bindings/SelectionSummary";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import type { InspectorActions } from "../library/inspectorActions";
import type { FolderJump } from "../library/FolderDirectory";
import type { TagSearch } from "../library/tagSearch";
import { PaneOpenContext } from "../shell/paneFit";
import type { BrowserCard } from "../wall/Wall";
import { leafSelection } from "./localLeaves";
import { useWorkspaceInspector } from "./useWorkspaceInspector";
import { WorkspaceDesk } from "./WorkspacePanes";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { WorkspaceInspector } from "./WorkspaceInspector";

const renderCounts = {
  sideSheet: 0,
  workspacePane: 0,
  inspectorFrame: 0,
};

vi.mock("../shell/WindowSheets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shell/WindowSheets")>();
  return {
    ...actual,
    SideSheet: (props: Parameters<typeof actual.SideSheet>[0]) => {
      renderCounts.sideSheet += 1;
      return actual.SideSheet(props);
    },
  };
});

vi.mock("../library/WorkspacePane", () => ({
  WorkspacePane: () => {
    renderCounts.workspacePane += 1;
    return null;
  },
  WorkspaceSources: () => null,
}));

vi.mock("../shell/InspectorFrame", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../shell/InspectorFrame")>();
  return {
    ...actual,
    InspectorFrame: (props: Parameters<typeof actual.InspectorFrame>[0]) => {
      renderCounts.inspectorFrame += 1;
      return actual.InspectorFrame(props);
    },
  };
});

afterEach(() => {
  cleanup();
  renderCounts.sideSheet = 0;
  renderCounts.workspacePane = 0;
  renderCounts.inspectorFrame = 0;
});

const card = (id: string, libraryId: string) =>
  ({
    id,
    libraryId,
    imageId: id,
    sources: [{ libraryId, libraryName: libraryId, imageId: id, matches: true, unavailable: null, deleted: false }],
  }) as unknown as BrowserCard;

function inspector(initial: { selected: string[]; cards: BrowserCard[]; scope?: WorkspaceScope }) {
  return renderHook(
    ({ selected, cards, scope }) =>
      useWorkspaceInspector({
        selected: new Set(selected),
        setSelected: () => {},
        loadedCards: cards,
        workspaceScope: scope ?? { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing: null,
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

it("多选按已加载卡片的顺序排列，不受选择集合顺序影响", () => {
  const cards = [card("a", "L1"), card("b", "L1"), card("c", "L1")];
  const { result } = inspector({ selected: ["c", "a", "b"], cards });
  expect(result.current.selectedCards.map((c) => c.id)).toEqual(["a", "b", "c"]);
  expect(result.current.panelIds).toEqual(["a", "b", "c"]);
});

it("按叶子选择整摞封面或单页时只取该页，不展开整摞也不返回 imageSet", () => {
  const stack = {
    ...card("a0", "L1"),
    set: { key: "pixiv:1", pages: [card("a0", "L1"), card("a1", "L1"), card("a2", "L1")] },
  } as unknown as BrowserCard;
  const loadedCards = [stack, card("b", "L1")];
  const { result, rerender } = renderHook(
    ({ selected }: { selected: Set<string> }) =>
      useWorkspaceInspector({
        selected,
        setSelected: () => {},
        loadedCards,
        workspaceScope: { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing: null,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    { initialProps: { selected: new Set(["a0"]) } },
  );
  expect(result.current.panelIds).toEqual(["a0", "a1", "a2"]);
  expect(result.current.imageSet).toEqual({ libraryId: "L1", setKey: "pixiv:1" });

  rerender({ selected: leafSelection(new Set(["a0"])) });
  expect(result.current.panelIds).toEqual(["a0"]);
  expect(result.current.imageSet).toBeNull();

  rerender({ selected: leafSelection(new Set(["a1"])) });
  expect(result.current.panelIds).toEqual(["a1"]);
  expect(result.current.imageSet).toBeNull();
});

it("索引保留重复 ID 的首次出现，且单选冻结与顶层图集可经索引解析", () => {
  const stack = {
    ...card("a0", "L1"),
    set: { key: "pixiv:1", pages: [card("a0", "L1"), card("a1", "L1")] },
  } as unknown as BrowserCard;
  const loadedCards = [card("dup", "L1"), card("dup", "L2"), stack];
  const { result, rerender } = renderHook(
    ({ selected, frozen }: { selected: Set<string>; frozen?: SelectionSummary }) =>
      useWorkspaceInspector({
        selected,
        setSelected: () => {},
        loadedCards,
        frozen,
        workspaceScope: { kind: "all" },
        sources: null,
        setSources: () => {},
        hidden: false,
        viewing: null,
        inspectorShown: true,
        onInspectorShown: () => {},
      }),
    {
      initialProps: {
        selected: new Set(["dup"]),
        frozen: undefined as SelectionSummary | undefined,
      },
    },
  );
  expect(result.current.selectionLibrary).toBe("L1");

  rerender({ selected: new Set(["a1"]), frozen: undefined });
  expect(result.current.imageSet).toBeNull();

  rerender({
    selected: new Set(["a0"]),
    frozen: { count: 1, soleLibrary: "L1", revision: 1 } as unknown as SelectionSummary,
  });
  expect(result.current.selectedCards.map((c) => c.id)).toEqual(["a0"]);
  expect(result.current.panelIds).toEqual(["a0"]);
  expect(result.current.imageSet).toBeNull();
});

it("无关重渲染时 useWorkspaceInspector 返回稳定的引用", () => {
  const stack = {
    ...card("a0", "L1"),
    set: { key: "pixiv:1", pages: [card("a0", "L1"), card("a1", "L1")] },
  } as unknown as BrowserCard;
  const loadedCards = [stack, card("b", "L1")];
  const selected = new Set(["a0"]);
  const workspaceScope: WorkspaceScope = { kind: "all" };
  const setSelected = () => {};
  const setSources = () => {};
  const onInspectorShown = () => {};

  const { result, rerender } = renderHook(
    ({ tick }: { tick: number }) => {
      void tick;
      return useWorkspaceInspector({
        selected,
        setSelected,
        loadedCards,
        workspaceScope,
        sources: null,
        setSources,
        hidden: false,
        viewing: null,
        inspectorShown: true,
        onInspectorShown,
      });
    },
    { initialProps: { tick: 0 } },
  );

  const first = result.current;
  rerender({ tick: 1 });
  expect(result.current).toBe(first);
  expect(result.current.imageSet).toBe(first.imageSet);
  expect(result.current.openSources).toBe(first.openSources);
  expect(result.current.closeSources).toBe(first.closeSources);
});

it("zoomPreview 与 resultCount 更新时，WorkspaceSidebar 和 WorkspaceInspector 不重渲染", () => {
  const loadedCards = [card("a", "L1")];
  const selected = new Set(["a"]);
  const workspaceScope: WorkspaceScope = { kind: "all" };
  const setSelected = () => {};
  const setSources = () => {};
  const onInspectorShown = () => {};
  const onPaneOpen = () => {};
  const onError = () => {};
  const recheck = () => {};
  const onScope = () => {};
  const clearCurrentSelection = () => {};
  const selectionIsCurrent = () => true;
  const onInspectorWidth = () => {};
  const onRestoreFocus = () => {};
  const folderJump: FolderJump = { current: null, open: () => {} };
  const tagSearch: TagSearch = () => {};
  const wallActions = { open: () => {} } as unknown as InspectorActions["wall"];
  const onPickGroup = (() => {}) as unknown as InspectorActions["onPickGroup"];
  const idle = {
    scope: workspaceScope,
    searching: false,
    count: 1,
    onTag: () => {},
    onOpen: () => {},
  };

  let setZoomPreview!: (next: number | null) => void;
  let setResultCount!: (next: number) => void;

  function Harness() {
    const [zoomPreview, updateZoomPreview] = useState<number | null>(null);
    const [resultCount, updateResultCount] = useState(1);
    setZoomPreview = updateZoomPreview;
    setResultCount = updateResultCount;

    const state = useWorkspaceInspector({
      selected,
      setSelected,
      loadedCards,
      workspaceScope,
      sources: null,
      setSources,
      hidden: false,
      viewing: null,
      inspectorShown: false,
      onInspectorShown,
    });

    return createElement(
      PaneOpenContext,
      { value: true },
      createElement(
        WorkspaceDesk,
        {
          inspector: state,
          bodyWidth: 1200,
          inspectorTemporarilyHidden: false,
          onPaneOpen,
          "data-zoom": zoomPreview === null ? undefined : String(zoomPreview),
          "data-count": String(resultCount),
        },
        createElement(WorkspaceSidebar, {
          section: "browse",
          onPaneOpen,
          libraryControls: null,
          status: null,
          workspaceScope,
          safe: false,
          reloadKey: 0,
          onError,
          recheck,
          onScope,
        }),
        createElement(WorkspaceInspector, {
          hidden: false,
          viewKey: "view-1",
          folderJump,
          tagSearch,
          wallActions,
          onPickGroup,
          idle,
          inspector: state,
          floating: false,
          status: null,
          safe: false,
          reloadKey: 0,
          vocabularyKey: 0,
          clearCurrentSelection,
          selectionIsCurrent,
          onError,
          onInspectorWidth,
          onRestoreFocus,
        }),
      ),
    );
  }

  render(createElement(Harness));
  const initialSideSheet = renderCounts.sideSheet;
  const initialWorkspacePane = renderCounts.workspacePane;
  const initialInspectorFrame = renderCounts.inspectorFrame;
  expect(initialSideSheet).toBeGreaterThan(0);
  expect(initialWorkspacePane).toBeGreaterThan(0);
  expect(initialInspectorFrame).toBeGreaterThan(0);

  act(() => {
    setZoomPreview(1.25);
  });
  act(() => {
    setResultCount(42);
  });

  expect(renderCounts.sideSheet).toBe(initialSideSheet);
  expect(renderCounts.workspacePane).toBe(initialWorkspacePane);
  expect(renderCounts.inspectorFrame).toBe(initialInspectorFrame);
});
