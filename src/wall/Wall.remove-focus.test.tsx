import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef, useState } from "react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import type { WorkspaceCard } from "../bindings/WorkspaceCard";
import type { WorkspacePage } from "../bindings/WorkspacePage";
import { fakeBackend } from "../test/backend";
import { Wall, type CardCommand, type WallHandle } from "./Wall";
import { removalSuccessors } from "./wallFocus";
import type { RemovalIntent, WallRemoval } from "./wallShared";

const card = (id: string): WorkspaceCard => ({
  id,
  width: 120,
  height: 90,
  adult: false,
  libraryId: "L1",
  imageId: id,
  sources: [],
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const pageOf = (cards: WorkspaceCard[], images?: number): WorkspacePage => ({
  cards,
  total: cards.length,
  images,
  nextCursor: null,
  status: { revision: "r1", libraries: [] },
});

const wallCard = (id: string) => document.querySelector<HTMLElement>(`.card[data-id="${id}"]`);
const focusedId = () => (document.activeElement as HTMLElement | null)?.dataset.id ?? null;

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
  mockConvertFileSrc("windows");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("removalSuccessors（#181）", () => {
  it("按阅读顺序把被移走的格子交给后面的第一张，末尾交给前面最近的一张，全移走为 null", () => {
    const kept = new Set(["a", "d"]);
    expect([...removalSuccessors(["a", "b", "c", "d", "e"], (id) => kept.has(id))]).toEqual([
      ["e", "d"],
      ["c", "d"],
      ["b", "d"],
    ]);
    expect([...removalSuccessors(["a", "b"], () => false)]).toEqual([
      ["b", null],
      ["a", null],
    ]);
  });
});

describe("删后焦点移交与 onRemoving（#181）", () => {
  async function keyboardWall(kind: "all" | "trash", initial: string[]) {
    fakeBackend.typed({ workspace_browse: pageOf(["a", "b", "c"].map(card)) });
    const ref = createRef<WallHandle>();
    const commands: { command: CardCommand; ids: string[] }[] = [];
    function Harness() {
      const [selected, setSelected] = useState(new Set(initial));
      return (
        <Wall
          ref={ref}
          scope={{ kind }}
          workspaceScope={{ kind }}
          selected={selected}
          onSelectionChange={setSelected}
          onOpenImage={() => {}}
          viewerOpen={false}
          reloadKey={0}
          onCardCommand={(command, cards) => {
            const ids = cards.map((c) => c.id);
            commands.push({ command, ids });
            if (command === "trash") {
              const finish = ref.current!.remove(ids, command);
              finish([]);
            }
          }}
        />
      );
    }
    render(<Harness />);
    await settle();
    wallCard("b")!.focus();
    return commands;
  }

  it.each([
    { name: "单张", selected: ["b"] },
    { name: "多选", selected: ["a", "b"] },
  ])("$name 按住 Delete 移到回收站后焦点交给下一张，松开再按才移走它", async ({ selected }) => {
    const commands = await keyboardWall("all", selected);
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    expect(focusedId()).toBe("c");
    fireEvent.keyDown(document.activeElement!, { key: "Delete", repeat: true });
    expect(commands).toEqual([{ command: "trash", ids: selected }]);
    expect(focusedId()).toBe("c");
    fireEvent.keyUp(document.activeElement!, { key: "Delete" });
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    expect(commands).toEqual([
      { command: "trash", ids: selected },
      { command: "trash", ids: ["c"] },
    ]);
    expect(wallCard("c")).toBeNull();
  });

  it("回收站里点按或按住 Delete 都不发出删除命令", async () => {
    const commands = await keyboardWall("trash", ["a", "b"]);
    fireEvent.keyDown(document.activeElement!, { key: "Delete" });
    fireEvent.keyDown(document.activeElement!, { key: "Delete", repeat: true });
    expect(commands).toEqual([]);
    expect(focusedId()).toBe("b");
  });

  it("删除聚焦的中间卡→下一张，末尾卡→前一张，唯一卡不报错", async () => {
    fakeBackend.typed({ workspace_browse: pageOf(["a", "b", "c"].map(card)) });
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

    wallCard("b")!.focus();
    act(() => {
      ref.current!.remove(["b"], "trash");
    });
    expect(focusedId()).toBe("c");

    act(() => {
      ref.current!.remove(["c"], "trash");
    });
    expect(focusedId()).toBe("a");

    expect(() =>
      act(() => {
        ref.current!.remove(["a"], "trash");
      }),
    ).not.toThrow();
    expect(wallCard("a")).toBeNull();
  });

  it("删除非聚焦卡时不抢别的卡片或墙外控件的焦点", async () => {
    fakeBackend.typed({ workspace_browse: pageOf(["a", "b", "c"].map(card)) });
    const ref = createRef<WallHandle>();
    render(
      <>
        <button type="button">墙外按钮</button>
        <Wall
          ref={ref}
          scope={{ kind: "all" }}
          workspaceScope={{ kind: "all" }}
          selected={new Set()}
          onSelectionChange={() => {}}
          onOpenImage={() => {}}
          viewerOpen={false}
          reloadKey={0}
        />
      </>,
    );
    await settle();

    wallCard("a")!.focus();
    act(() => {
      ref.current!.remove(["b"], "trash");
    });
    expect(focusedId()).toBe("a");

    const outside = screen.getByRole("button", { name: "墙外按钮" });
    outside.focus();
    act(() => {
      ref.current!.remove(["c"], "trash");
    });
    expect(document.activeElement).toBe(outside);
  });

  it("一摞只删封面时焦点交给剩余这一摞（含退化为单卡）", async () => {
    const pages = ["p0", "p1", "p2"].map(card);
    fakeBackend.typed({
      workspace_browse: pageOf([card("a"), { ...pages[0], set: { key: "pixiv:1", pages } }, card("b")], 5),
    });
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
        stackSets
      />,
    );
    await settle();

    wallCard("p0")!.focus();
    act(() => {
      ref.current!.remove(["p0"], "trash");
    });
    expect(focusedId()).toBe("p1");

    act(() => {
      ref.current!.remove(["p1"], "trash");
    });
    expect(focusedId()).toBe("p2");
  });

  it("查看器关闭时若原卡已被移走，焦点交给接替格", async () => {
    fakeBackend.typed({ workspace_browse: pageOf(["a", "b", "c"].map(card)) });
    const ref = createRef<WallHandle>();
    const onOpenImage = vi.fn();
    const view = render(
      <Wall
        ref={ref}
        scope={{ kind: "all" }}
        workspaceScope={{ kind: "all" }}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={onOpenImage}
        viewerOpen={false}
        reloadKey={0}
      />,
    );
    await settle();

    wallCard("b")!.focus();
    fireEvent.keyDown(wallCard("b")!, { key: "Enter" });
    expect(onOpenImage).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
    view.rerender(
      <Wall
        ref={ref}
        scope={{ kind: "all" }}
        workspaceScope={{ kind: "all" }}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={onOpenImage}
        viewerOpen
        reloadKey={0}
      />,
    );

    act(() => {
      ref.current!.remove(["b"], "trash");
    });

    view.rerender(
      <Wall
        ref={ref}
        scope={{ kind: "all" }}
        workspaceScope={{ kind: "all" }}
        selected={new Set()}
        onSelectionChange={() => {}}
        onOpenImage={onOpenImage}
        viewerOpen={false}
        reloadKey={0}
      />,
    );
    expect(focusedId()).toBe("c");
  });

  it.each<RemovalIntent>(["trash", "purge", "restore"])(
    "onRemoving 在卡片离开 DOM 前同步回调并携带意图 %s",
    async (intent) => {
      fakeBackend.typed({ workspace_browse: pageOf(["a", "b"].map(card)) });
      const ref = createRef<WallHandle>();
      const seen: Array<{ removal: WallRemoval; stillInDom: boolean }> = [];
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
          onRemoving={(removal) => {
            seen.push({ removal, stillInDom: removal.ids.every((id) => wallCard(id) !== null) });
          }}
        />,
      );
      await settle();

      act(() => {
        ref.current!.remove(["a"], intent);
      });
      expect(seen).toEqual([{ removal: { ids: ["a"], intent }, stillInDom: true }]);
      expect(wallCard("a")).toBeNull();
    },
  );
});
