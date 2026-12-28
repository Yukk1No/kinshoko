import { expect, it, vi } from "vitest";
import { card, source } from "../App.inspector.fixtures";
import { inspectorCards } from "./inspectorCards";
import { leafSelection } from "./localLeaves";
import { splitByLibrary } from "./splitByLibrary";

const cover = card("a", source("L1", "a"));
const page = card("b", source("L1", "b"));
const stack = { ...cover, set: { key: "set", pages: [cover, page] } };
const other = card("c", source("L2", "c"));

it("空选不读墙，定位内页后按少量 ID 取回并恢复墙序", () => {
  const read = vi.fn(() => "unused");
  const unused = Object.defineProperty({ ...other }, "id", { get: read });
  const rest = Array.from({ length: 100 }, (_, i) => ({ ...other, id: String(i) }));
  const index = inspectorCards([unused, stack, other, ...rest]);
  expect(index.project(new Set()).cards).toEqual([]);
  expect(read).not.toHaveBeenCalled();
  expect(index.locate("b")).toMatchObject({ card: page, stackId: "a" });
  read.mockClear();
  const selected = new Set(["c", "missing", "a"]);
  const has = vi.spyOn(selected, "has");
  const { cards, picked } = index.project(selected);
  expect(cards).toEqual([cover, page, other]);
  expect(splitByLibrary(picked).shares.map((share) => share.ids)).toEqual([["a"], ["c"]]);
  expect(has.mock.calls.length).toBeLessThanOrEqual(selected.size);
  expect(read).not.toHaveBeenCalled();
});

it("逐页选择的封面只取一页，整摞和内页同时选中时去重", () => {
  const index = inspectorCards([stack, other]);
  expect(index.project(leafSelection(new Set(["c", "a"]))).cards).toEqual([cover, other]);
  expect(index.project(new Set(["c", "b", "a"])).cards).toEqual([cover, page, other]);
});
