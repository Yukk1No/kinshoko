import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import { Wall, type WallHandle } from "./Wall";
import { ObservedWall } from "./Wall.results.fixtures";
import { fakeBackend } from "../test/backend";

const card = (id: string): WorkspaceCard => ({
  id,
  width: 120,
  height: 90,
  adult: false,
  libraryId: "A",
  imageId: id,
  sources: [],
});
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
let browses = 0;
beforeEach(() => {
  browses = 0;
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
  fakeBackend.typed({
    workspace_browse: () => {
      browses += 1;
      const cards = ["a", "b", "c", "d"].map(card);
      return {
        cards,
        total: cards.length,
        nextCursor: null,
        status: { revision: "r", libraries: [] },
      } satisfies WorkspacePage;
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const shown = () => [...document.querySelectorAll<HTMLElement>(".card")].map((node) => node.dataset.id);
const total = () => document.querySelector<HTMLElement>(".wall")?.dataset.total;

it("opens a 1000 by 800 viewport with a bounded first request and prefetches after paint", async () => {
  const limits: number[] = [];
  const nextPage = Promise.withResolvers<WorkspacePage>();
  fakeBackend.typed({
    workspace_browse: ({ query }) => {
      const { limit, cursor } = query as { limit: number; cursor: string | null };
      limits.push(limit);
      if (cursor) return nextPage.promise;
      return {
        status: { revision: "r", libraries: [] },
        cards: Array.from({ length: limit }, (_, i) => ({ ...card(String(i)), height: 280 })),
        total: 2000,
        nextCursor: "more",
      };
    },
  });
  render(
    <Wall
      scope={{ kind: "all" }}
      workspaceScope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
    />,
  );
  await settle();
  expect(shown()).toContain("0");
  expect(limits[0]).toBeGreaterThanOrEqual(16);
  expect(limits[0]).toBeLessThanOrEqual(64);
  await waitFor(() => expect(limits).toEqual([limits[0], 500]));
  await act(() =>
    nextPage.resolve({ status: { revision: "r", libraries: [] }, cards: [], total: 2000, nextCursor: null }),
  );
});

it.each([[], ["missing"], ["p0"], ["p1"], ["p0", "p2"], ["p0", "p1", "p2"]].map((ids) => ({ ids })))(
  "optimistically removes only addressed stack pages %j and restores failures",
  async ({ ids }) => {
    const pages = ["p0", "p1", "p2"].map(card);
    fakeBackend.typed({
      workspace_browse: {
        cards: [{ ...pages[0], set: { key: "pixiv:9", pages } }],
        total: 1,
        images: 3,
        nextCursor: null,
        status: { revision: "r", libraries: [] },
      } satisfies WorkspacePage,
    });
    const ref = createRef<WallHandle>();
    const onTotalChange = vi.fn();
    const onCardsChange = vi.fn();
    render(
      <ObservedWall
        ref={ref}
        scope={{ kind: "all" }}
        workspaceScope={{ kind: "all" }}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={() => {}}
        viewerOpen={false}
        reloadKey={0}
        stackSets
        onTotalChange={onTotalChange}
        onCardsChange={onCardsChange}
      />,
    );
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "3 张" }));
    let done!: (failed: string[]) => void;
    act(() => {
      done = ref.current!.remove(ids, "trash");
    });
    const remaining = pages.map((page) => page.id).filter((id) => !ids.includes(id));
    expect(shown()).toEqual(remaining);
    expect(total()).toBe(remaining.length ? "1" : "0");
    expect(onTotalChange).toHaveBeenLastCalledWith(remaining.length);
    expect(!!document.querySelector(".wall-tray")).toBe(remaining.length > 1);
    act(() => done(ids));
    if (remaining.length < 2) fireEvent.click(screen.getByRole("button", { name: "3 张" }));
    expect(shown()).toEqual(["p0", "p1", "p2"]);
    expect(total()).toBe("1");
    expect(onTotalChange).toHaveBeenLastCalledWith(3);
    expect(onCardsChange.mock.lastCall![0]).toEqual(pages);
    act(() => done(ids));
    expect(shown()).toEqual(["p0", "p1", "p2"]);
  },
);

it("keeps pending page removals across reload and restores only failed pages in order", async () => {
  const pages = ["p0", "p1", "p2"].map(card);
  fakeBackend.typed({
    workspace_browse: {
      cards: [card("a"), { ...pages[0], set: { key: "pixiv:9", pages } }, card("b")],
      total: 3,
      images: 5,
      nextCursor: null,
      status: { revision: "r", libraries: [] },
    } satisfies WorkspacePage,
  });
  const ref = createRef<WallHandle>();
  const onTotalChange = vi.fn();
  const onCardsChange = vi.fn();
  const props = {
    scope: { kind: "all" as const },
    workspaceScope: { kind: "all" as const },
    selected: new Set<string>(),
    onSelectionChange: () => {},
    onOpenImage: () => {},
    viewerOpen: false,
    stackSets: true,
    onTotalChange,
    onCardsChange,
  };
  const view = render(<ObservedWall ref={ref} {...props} reloadKey={0} />);
  await settle();
  let done!: (failed: string[]) => void;
  act(() => {
    done = ref.current!.remove(["p0", "p2"], "trash");
  });
  expect(shown()).toEqual(["a", "p1", "b"]);
  expect(onCardsChange.mock.lastCall![0][1]).toEqual(pages[1]);
  view.rerender(<ObservedWall ref={ref} {...props} reloadKey={1} />);
  await settle();
  expect(shown()).toEqual(["a", "p1", "b"]);
  expect(onTotalChange).toHaveBeenLastCalledWith(3);
  act(() => done(["p2"]));
  expect(onCardsChange.mock.lastCall![0][1]).toEqual({
    ...pages[1],
    set: { key: "pixiv:9", pages: [pages[1], pages[2]] },
  });
  expect(onTotalChange).toHaveBeenLastCalledWith(4);
});

it.each(["p0", "p1"])(
  "a two-page stack becomes a plain card after removing %s and rolls back exactly once",
  async (id) => {
    const pages = ["p0", "p1"].map(card);
    const stack = { ...pages[0], set: { key: "pixiv:9", pages } };
    fakeBackend.typed({
      workspace_browse: {
        cards: [card("a"), stack, card("b")],
        total: 3,
        images: 4,
        nextCursor: null,
        status: { revision: "r", libraries: [] },
      } satisfies WorkspacePage,
    });
    const ref = createRef<WallHandle>();
    const onTotalChange = vi.fn();
    const onCardsChange = vi.fn();
    const onOpenImage = vi.fn();
    const props = {
      scope: { kind: "all" as const },
      workspaceScope: { kind: "all" as const },
      selected: new Set<string>(),
      onSelectionChange: () => {},
      onOpenImage,
      viewerOpen: false,
      stackSets: true,
      onTotalChange,
      onCardsChange,
    };
    const view = render(<ObservedWall ref={ref} {...props} reloadKey={0} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "2 张" }));
    let done!: (failed: string[]) => void;
    act(() => {
      done = ref.current!.remove([id], "trash");
    });
    const survivor = pages.find((page) => page.id !== id)!;
    const expected = [card("a"), survivor, card("b")];
    expect(onCardsChange.mock.lastCall![0]).toEqual(expected);
    expect(document.querySelector(".wall-tray")).toBeNull();
    expect(onTotalChange).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(document.querySelector(`.card[data-id="${survivor.id}"]`)!, { key: "Enter" });
    expect(onOpenImage).toHaveBeenCalledWith(survivor);
    view.rerender(<ObservedWall ref={ref} {...props} reloadKey={1} />);
    await settle();
    expect(onCardsChange.mock.lastCall![0]).toEqual(expected);
    expect(onTotalChange).toHaveBeenLastCalledWith(3);
    act(() => done([id]));
    expect(onCardsChange.mock.lastCall![0]).toEqual([card("a"), stack, card("b")]);
    expect(shown()).toEqual(["a", "p0", "b"]);
    expect(onTotalChange).toHaveBeenLastCalledWith(4);
    act(() => done([id]));
    expect(shown()).toEqual(["a", "p0", "b"]);
  },
);

it.each([false, true])("overlapping page removals preserve both rollbacks, reversed: %s", async (reverse) => {
  const pages = ["p0", "p1", "p2"].map(card);
  const stack = { ...pages[0], set: { key: "pixiv:9", pages } };
  fakeBackend.typed({
    workspace_browse: {
      cards: [stack],
      total: 1,
      images: 3,
      nextCursor: null,
      status: { revision: "r", libraries: [] },
    } satisfies WorkspacePage,
  });
  const ref = createRef<WallHandle>();
  const onCardsChange = vi.fn();
  const onTotalChange = vi.fn();
  render(
    <ObservedWall
      ref={ref}
      scope={{ kind: "all" }}
      workspaceScope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
      stackSets
      onCardsChange={onCardsChange}
      onTotalChange={onTotalChange}
    />,
  );
  await settle();
  let first!: (failed: string[]) => void;
  let second!: (failed: string[]) => void;
  act(() => {
    first = ref.current!.remove(["p0"], "trash");
  });
  act(() => {
    second = ref.current!.remove(["p1"], "trash");
  });
  expect(onCardsChange.mock.lastCall![0]).toEqual([pages[2]]);
  expect(onTotalChange).toHaveBeenLastCalledWith(1);
  if (reverse) {
    act(() => second(["p1"]));
    act(() => first(["p0"]));
  } else {
    act(() => first(["p0"]));
    act(() => second(["p1"]));
  }
  expect(onCardsChange.mock.lastCall![0]).toEqual([stack]);
  expect(onTotalChange).toHaveBeenLastCalledWith(3);
  expect(total()).toBe("1");
  expect(shown()).toEqual(["p0"]);
});

it("先移走卡片，不等重新浏览；放回的那部分回到原位（#290）", async () => {
  const ref = createRef<WallHandle>();
  render(
    <Wall
      ref={ref}
      scope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
      workspaceScope={{ kind: "all" }}
      safeMode
    />,
  );
  await settle();
  expect(shown()).toEqual(["a", "b", "c", "d"]);
  let putBack!: (ids: string[]) => void;
  act(() => {
    putBack = ref.current!.remove(["b", "d"], "trash");
  });
  expect(shown()).toEqual(["a", "c"]);
  expect(total()).toBe("2");
  act(() => putBack(["b"]));
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(total()).toBe("3");
  act(() => putBack(["b"]));
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(browses).toBe(1);
});

it("只放回后面那张时也回到原位：前面那张已移走也不乱序", async () => {
  const ref = createRef<WallHandle>();
  render(
    <Wall
      ref={ref}
      scope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
      workspaceScope={{ kind: "all" }}
      safeMode
    />,
  );
  await settle();
  let first!: (ids: string[]) => void, second!: (ids: string[]) => void;
  act(() => {
    first = ref.current!.remove(["b", "c"], "trash");
  });
  act(() => first(["c"]));
  expect(shown()).toEqual(["a", "c", "d"]);
  // 两次删除重叠、都失败：各自放回后仍是原来的先后。
  act(() => {
    first = ref.current!.remove(["a"], "trash");
  });
  act(() => {
    second = ref.current!.remove(["c"], "trash");
  });
  act(() => first(["a"]));
  act(() => second(["c"]));
  expect(shown()).toEqual(["a", "c", "d"]);
});

it("移走时还在路上的下一页回来也不把移走的卡片带回来（#290）", async () => {
  // 第一页取满一整页（PAGE = 500），下一页才由 loadMore 去取。
  const first = Array.from({ length: 500 }, (_, i) => card(`p${i}`));
  let second: ((page: WorkspacePage) => void) | undefined;
  fakeBackend.typed({
    workspace_browse: (args) => {
      const cursor = (args as { query: { cursor: string | null } }).query.cursor;
      if (cursor === null)
        return {
          cards: first,
          total: 501,
          nextCursor: "p2",
          status: { revision: "r", libraries: [] },
        } satisfies WorkspacePage;
      return new Promise<WorkspacePage>((resolve) => {
        second = resolve;
      });
    },
  });
  const ref = createRef<WallHandle>();
  render(
    <Wall
      ref={ref}
      scope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
      workspaceScope={{ kind: "all" }}
      safeMode
    />,
  );
  await settle();
  expect(total()).toBe("501");
  act(() => ref.current!.loadMore());
  await settle();
  expect(second).toBeTypeOf("function");
  act(() => {
    ref.current!.remove(["p0"], "trash");
  });
  await act(async () =>
    second!({ cards: [card("last")], total: 501, nextCursor: null, status: { revision: "r", libraries: [] } }),
  );
  expect(shown()).not.toContain("p0");
  expect(total()).toBe("500");
});

it("全部移走再全部放回仍按原来的先后，几千张也不卡住", async () => {
  const many = Array.from({ length: 2400 }, (_, i) => `c${i}`);
  fakeBackend.typed({
    workspace_browse: {
      cards: many.map(card),
      total: many.length,
      nextCursor: null,
      status: { revision: "r", libraries: [] },
    } satisfies WorkspacePage,
  });
  const ref = createRef<WallHandle>();
  render(
    <Wall
      ref={ref}
      scope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
      workspaceScope={{ kind: "all" }}
      safeMode
    />,
  );
  await settle();
  let putBack!: (ids: string[]) => void;
  act(() => {
    putBack = ref.current!.remove(many, "trash");
  });
  expect(total()).toBe("0");
  const started = performance.now();
  act(() => putBack([...many].reverse()));
  expect(performance.now() - started).toBeLessThan(1500);
  expect(total()).toBe("2400");
  expect(shown().slice(0, 3)).toEqual(["c0", "c1", "c2"]);
});

it("整理还没结束时不翻下一页，重新浏览回来的页也去掉移走的卡片与张数；结束后照常翻页（#290）", async () => {
  const first = Array.from({ length: 500 }, (_, i) => card(`p${i}`));
  const nextPages: string[] = [];
  fakeBackend.typed({
    workspace_browse: (args) => {
      const cursor = (args as { query: { cursor: string | null } }).query.cursor;
      if (cursor !== null) nextPages.push(cursor);
      // 后端还没删完：张数与第一页都还算着 p0。
      return cursor === null
        ? ({
            cards: first,
            total: 501,
            nextCursor: "p2",
            status: { revision: "r", libraries: [] },
          } satisfies WorkspacePage)
        : ({
            cards: [card("last")],
            total: 501,
            nextCursor: null,
            status: { revision: "r", libraries: [] },
          } satisfies WorkspacePage);
    },
  });
  const ref = createRef<WallHandle>();
  const props = {
    scope: { kind: "all" as const },
    selected: new Set<string>(),
    onSelectionChange: () => {},
    onOpenImage: () => {},
    viewerOpen: false,
    workspaceScope: { kind: "all" as const },
    safeMode: true,
  };
  const view = render(<Wall ref={ref} {...props} reloadKey={0} />);
  await settle();
  let done!: (ids: string[]) => void;
  act(() => {
    done = ref.current!.remove(["p0"], "trash");
  });
  act(() => ref.current!.loadMore());
  await settle();
  expect(nextPages).toEqual([]);
  view.rerender(<Wall ref={ref} {...props} reloadKey={1} />);
  await settle();
  expect(shown()).not.toContain("p0");
  expect(total()).toBe("500");
  act(() => done([]));
  act(() => ref.current!.loadMore());
  await settle();
  expect(nextPages).toEqual(["p2"]);
});

it("同一刻先后移走两张：两张都不在墙上，总数减二", async () => {
  const ref = createRef<WallHandle>();
  render(
    <Wall
      ref={ref}
      scope={{ kind: "all" }}
      workspaceScope={{ kind: "all" }}
      selected={new Set()}
      onSelectionChange={() => {}}
      onOpenImage={() => {}}
      viewerOpen={false}
      reloadKey={0}
    />,
  );
  await settle();
  act(() => {
    ref.current!.remove(["a"], "trash");
    ref.current!.remove(["b"], "trash");
  });
  expect(shown()).toEqual(["c", "d"]);
  expect(total()).toBe("2");
});
