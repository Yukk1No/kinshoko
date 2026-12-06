import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ContextTarget, WallItem } from "../core";
import {
  type CommandSpec,
  explicitSelection,
  resolveCommands,
  resolveWallSelection,
  useInspectorSlot,
  useSlotOwner,
  useWallContextMenu,
  type WallSelectionSource,
} from ".";

type Item = WallItem & { label: string };
const item = (id: string): Item => ({ id, width: 1, height: 1, label: id });

describe("选区数据源：墙只认 count、has、narrow 三件事", () => {
  const a = item("a");
  const b = item("b");
  const c = item("c");
  const sections = [{ items: [a, b] }, { items: [c] }];
  const index = new Map([a, b, c].map((x) => [x.id, x] as const));

  it("显式选区按墙上的顺序取出选中的格子", () => {
    const resolved = resolveWallSelection(explicitSelection(new Set(["c", "a"])), sections, index);
    expect(resolved.items.map((x) => x.id)).toEqual(["a", "c"]);
    expect(resolved.source.count).toBe(2);
  });

  it("没有格子离开墙时选区原样交回，标识不变", () => {
    const ids = new Set(["a", "b"]);
    const source = explicitSelection(ids);
    const resolved = resolveWallSelection(source, sections, index);
    expect(resolved.source).toBe(source);
    expect(resolved.source.ids).toBe(ids);
  });

  it("离开墙的格子从选区里放下", () => {
    const resolved = resolveWallSelection(explicitSelection(new Set(["a", "gone"])), sections, index);
    expect([...resolved.source.ids]).toEqual(["a"]);
    expect(resolved.source.count).toBe(1);
    expect(resolved.items.map((x) => x.id)).toEqual(["a"]);
  });

  it("别处持有的选区（只有句柄与计数）走同一份契约", () => {
    type Held = WallSelectionSource<Held> & { handle: string };
    const held: Held = { handle: "h1", count: 40, has: (id) => id !== "b", narrow: () => held };
    const resolved = resolveWallSelection(held, sections, index);
    expect(resolved.source.handle).toBe("h1");
    expect(resolved.source.count).toBe(40);
    expect(resolved.items.map((x) => x.id)).toEqual(["a", "c"]);
  });
});

describe("动作表：菜单、浮动栏与按键读同一张表", () => {
  type Target = { n: number };
  type Row = CommandSpec<Target> & { label: string };
  const ran: string[] = [];
  const rows: Row[] = [
    { id: "open", label: "open", kbd: "Enter", run: () => ran.push("open") },
    { id: "odd", label: "odd", when: (t) => t.n % 2 === 1, run: () => ran.push("odd") },
    { id: "big", label: "big", group: "more", disabled: (t) => t.n < 10, run: () => ran.push("big") },
    { id: "link", label: "link", group: "link", kbd: "L", run: (t) => ran.push(`link${t.n}`) },
  ];

  it("按目标解析出提供哪几项、哪项不可用、在哪里分组", () => {
    const { commands } = resolveCommands(rows, { n: 2 });
    expect(commands.map((c) => [c.spec.id, c.disabled, c.separated])).toEqual([
      ["open", false, false],
      ["big", true, true],
      ["link", false, true],
    ]);
  });

  it("组内连续的行不加分隔，第一行之前也不加", () => {
    const { commands } = resolveCommands(
      [
        { id: "x", group: "g", run: () => {} },
        { id: "y", group: "g", run: () => {} },
      ],
      {},
    );
    expect(commands.map((c) => c.separated)).toEqual([false, false]);
  });

  it("按 id 与按键派发只跑提供且可用的行，执行时拿到目标", () => {
    ran.length = 0;
    const small = resolveCommands(rows, { n: 2 });
    expect(small.run("odd")).toBe(false);
    expect(small.run("big")).toBe(false);
    expect(small.run("missing")).toBe(false);
    expect(small.dispatch("L")).toBe(true);
    expect(small.dispatch("Ctrl A")).toBe(false);
    const large = resolveCommands(rows, { n: 11 });
    expect(large.run("odd")).toBe(true);
    expect(large.run("big")).toBe(true);
    large.commands[0].run();
    expect(ran).toEqual(["link2", "odd", "big", "open"]);
  });

  it("右键的目标先换成调用方自己的目标，关上后清空", () => {
    const resolve = (t: ContextTarget<Item>) => (t.kind === "blank" ? null : t.items.map((x) => x.id));
    const { result } = renderHook(() => useWallContextMenu(resolve));
    const first = result.current.onContextTarget;
    act(() => result.current.onContextTarget({ kind: "items", items: [item("a")], point: { x: 0, y: 0 } }));
    expect(result.current.target).toEqual(["a"]);
    expect(result.current.onContextTarget).toBe(first);
    act(() => result.current.onContextTarget({ kind: "blank", point: { x: 0, y: 0 } }));
    expect(result.current.target).toBeNull();
    act(() => result.current.onContextTarget({ kind: "items", items: [item("b")], point: { x: 0, y: 0 } }));
    act(() => result.current.close());
    expect(result.current.target).toBeNull();
  });
});

describe("详情插槽：绘制前汇报，卸载时交还", () => {
  it("新的汇报直接替换，不在中间先交还；卸载时才交还空值", () => {
    const sink = vi.fn();
    const first = { works: 1 };
    const { result, rerender, unmount } = renderHook(
      ({ report }) => {
        const owner = useSlotOwner();
        useInspectorSlot(sink, owner, report, null);
        return owner;
      },
      { initialProps: { report: first as { works: number } | null } },
    );
    const owner = result.current;
    expect(sink.mock.calls).toEqual([[owner, first]]);
    rerender({ report: first });
    expect(sink).toHaveBeenCalledTimes(1);
    const second = { works: 2 };
    rerender({ report: second });
    expect(sink.mock.calls).toEqual([
      [owner, first],
      [owner, second],
    ]);
    expect(result.current).toBe(owner);
    unmount();
    expect(sink.mock.calls.at(-1)).toEqual([owner, null]);
    expect(sink).toHaveBeenCalledTimes(3);
  });

  it("没有接收方时什么也不做", () => {
    const { unmount } = renderHook(() => useInspectorSlot(undefined, {}, true, false));
    expect(() => unmount()).not.toThrow();
  });
});
