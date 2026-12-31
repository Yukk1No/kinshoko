import { describe, expect, it, vi } from "vitest";
import {
  anchorSelection,
  clearSelection,
  clickSelection,
  emptySelectionModel,
  moveSelection,
  selectAllSelection,
  type SelectionModel,
} from "./selectionModel";

const IDS = ["a", "b", "c", "d", "e"];

function click(
  model: SelectionModel,
  selected: ReadonlySet<string>,
  id: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {},
  ids: readonly string[] = IDS,
) {
  return clickSelection(model, ids, selected, id, modifiers);
}

describe("SelectionModel", () => {
  it("only looks up the anchor for a range", () => {
    const ids = [...IDS];
    const lookup = vi.spyOn(ids, "indexOf");
    click({ anchor: "a" }, new Set(), "c", { ctrlKey: true }, ids);
    expect(lookup).toHaveBeenCalledExactlyOnceWith("c");
  });

  it("单击只保留当前项，不把它当切换", () => {
    const first = click(emptySelectionModel, new Set(["a", "b"]), "c");
    expect([...first.selected]).toEqual(["c"]);

    const again = click(first.model, first.selected, "c");
    expect([...again.selected]).toEqual(["c"]);
  });

  it("Ctrl 或 Meta 单击切换当前项，并把锚点记到它", () => {
    const added = click(emptySelectionModel, new Set(["a"]), "c", { ctrlKey: true });
    expect([...added.selected].sort()).toEqual(["a", "c"]);

    const removed = click(added.model, added.selected, "c", { metaKey: true });
    expect([...removed.selected]).toEqual(["a"]);

    const range = click(removed.model, removed.selected, "e", { shiftKey: true });
    expect([...range.selected]).toEqual(["c", "d", "e"]);
  });

  it("Shift 选中起点到当前项的整段，连续 Shift 时起点不动", () => {
    const start = click(emptySelectionModel, new Set(), "b");
    const forward = click(start.model, start.selected, "d", { shiftKey: true });
    expect([...forward.selected]).toEqual(["b", "c", "d"]);

    const backward = click(forward.model, forward.selected, "a", { shiftKey: true });
    expect([...backward.selected]).toEqual(["a", "b"]);
  });

  it("Ctrl+Shift 在现有选择上并入整段，锚点跟随最近一次 Ctrl 单击", () => {
    const start = click(emptySelectionModel, new Set(), "b");
    const extra = click(start.model, start.selected, "e", { ctrlKey: true });
    const ranged = click(extra.model, extra.selected, "d", { shiftKey: true, ctrlKey: true });
    expect([...ranged.selected].sort()).toEqual(["b", "d", "e"]);
  });

  it("没有有效锚点时 Shift 先按普通单击建立锚点", () => {
    const fresh = click(emptySelectionModel, new Set(["a"]), "c", { shiftKey: true });
    expect([...fresh.selected]).toEqual(["c"]);

    const missingAnchor = click(fresh.model, fresh.selected, "e", { shiftKey: true }, ["d", "e"]);
    expect([...missingAnchor.selected]).toEqual(["e"]);
  });

  it("全选和清空都不移动锚点，之后的 Shift 仍从原起点选整段", () => {
    const start = click(emptySelectionModel, new Set(), "b");
    const all = selectAllSelection(start.model, IDS);
    expect([...all.selected]).toEqual(IDS);

    const afterAll = click(all.model, all.selected, "d", { shiftKey: true });
    expect([...afterAll.selected]).toEqual(["b", "c", "d"]);

    const cleared = clearSelection(afterAll.model);
    expect([...cleared.selected]).toEqual([]);
    const afterClear = click(cleared.model, cleared.selected, "a", { shiftKey: true });
    expect([...afterClear.selected]).toEqual(["a", "b"]);
  });

  it("Shift 方向移动缺少锚点时从当前项起算，之后保持同一锚点", () => {
    const first = moveSelection(emptySelectionModel, IDS, new Set(), "b", "c", { shiftKey: true });
    expect([...first.selected]).toEqual(["b", "c"]);

    const second = moveSelection(first.model, IDS, first.selected, "c", "e", { shiftKey: true });
    expect([...second.selected]).toEqual(["b", "c", "d", "e"]);
  });

  it("外部造成的单一项激活可以只维护锚点", () => {
    const model = anchorSelection(emptySelectionModel, "c");
    const ranged = click(model, new Set(), "a", { shiftKey: true });
    expect([...ranged.selected]).toEqual(["a", "b", "c"]);
  });

  it("当前有序名单里没有的目标不改变选择", () => {
    const selected = new Set(["a"]);
    const result = click(emptySelectionModel, selected, "missing");
    expect([...result.selected]).toEqual(["a"]);
    expect(result.model).toBe(emptySelectionModel);
  });
});
