import { expect, it } from "vitest";
import type { FolderNode } from "../bindings/FolderNode";
import {
  canDropInto,
  gapAim,
  keyMove,
  LAST,
  placeAfter,
  rowAt,
  smartKeyMove,
  type DragRow,
  type MixedNode,
} from "./folderMove";

const node = (id: string, children: FolderNode[] = []): FolderNode => ({ id, name: id, count: 0, children });
// 人物（发型、表情）、服装、背景
const folders = [node("人物", [node("发型"), node("表情")]), node("服装"), node("背景")];

/** 拿起“背景”之后看得见的各行，每行 30 px。 */
const rows: DragRow[] = [
  { id: "人物", depth: 0, parent: null },
  { id: "发型", depth: 1, parent: "人物" },
  { id: "表情", depth: 1, parent: "人物" },
  { id: "服装", depth: 0, parent: null },
].map((row, index) => ({ ...row, top: index * 30, height: 30 }));

it("指针在哪一行的什么高度；离所有行太远时不算落点", () => {
  expect(rowAt(rows, 45)).toEqual({ row: 1, part: 0.5 });
  expect(rowAt(rows, -10)).toEqual({ row: 0, part: 0 });
  expect(rowAt(rows, -30)).toBeNull();
  expect(rowAt(rows, 200)).toBeNull();
});

it("同一道缝默认留在拿起时的那一层，往左右带一带换层", () => {
  // “表情”与“服装”之间：可以是“人物”里的最后，也可以是外面一层“服装”前面。
  expect(gapAim(rows, 3, 1, 0)).toMatchObject({ depth: 1, parent: "人物", position: 2 });
  expect(gapAim(rows, 3, 1, -1)).toMatchObject({ depth: 0, parent: null, position: 1 });
  expect(gapAim(rows, 3, 0, 0)).toMatchObject({ depth: 0, parent: null, position: 1 });
  expect(gapAim(rows, 3, 0, 1)).toMatchObject({ depth: 1, parent: "人物", position: 2 });
  // “发型”与“表情”之间只属于一层：怎么带都在“人物”里。
  expect(gapAim(rows, 2, 0, -3)).toMatchObject({ depth: 1, parent: "人物", position: 1 });
  expect(gapAim(rows, 2, 0, 3)).toMatchObject({ depth: 1, parent: "人物", position: 1 });
  // 最上面：最外面一层第一个。
  expect(gapAim(rows, 0, 1, 0)).toMatchObject({ depth: 0, parent: null, position: 0 });
});

it("Alt + 方向键：同级挪一格、放进上一个、移到外面一层", () => {
  expect(keyMove(folders, "服装", "ArrowUp")).toEqual({ parent: null, position: 0 });
  expect(keyMove(folders, "服装", "ArrowDown")).toEqual({ parent: null, position: 2 });
  expect(keyMove(folders, "背景", "ArrowDown")).toBeNull();
  expect(keyMove(folders, "人物", "ArrowUp")).toBeNull();
  expect(keyMove(folders, "服装", "ArrowRight")).toEqual({ parent: "人物", position: LAST });
  expect(keyMove(folders, "人物", "ArrowRight")).toBeNull();
  expect(keyMove(folders, "表情", "ArrowLeft")).toEqual({ parent: null, position: 1 });
  expect(keyMove(folders, "服装", "ArrowLeft")).toBeNull();
});

it("挪完以后是新的一层里的第几个", () => {
  expect(placeAfter(folders, "服装", { parent: "人物", position: LAST })).toBe(3);
  expect(placeAfter(folders, "表情", { parent: null, position: 1 })).toBe(2);
  expect(placeAfter(folders, "背景", { parent: null, position: 0 })).toBe(1);
  expect(placeAfter(folders, "人物", { parent: null, position: LAST })).toBe(3);
});

// 智能文件夹与文件夹同一棵树（#1184）：人物（发型、蓝发*）、服装、横图*（竖版*）。带 * 的是智能文件夹。
const mixedRows: DragRow[] = [
  { id: "人物", depth: 0, parent: null },
  { id: "发型", depth: 1, parent: "人物" },
  { id: "蓝发", depth: 1, parent: "人物", smart: true },
  { id: "服装", depth: 0, parent: null },
  { id: "横图", depth: 0, parent: null, smart: true },
  { id: "竖版", depth: 1, parent: "横图", smart: true },
].map((row, index) => ({ ...row, top: index * 30, height: 30 }));

it("拖普通文件夹：落点只在同一层的普通文件夹之间，不进智能文件夹下面", () => {
  expect(gapAim(mixedRows, 2, 1, 0)).toMatchObject({ depth: 1, parent: "人物", position: 1 });
  // “蓝发”后面那道缝在“人物”里已经排到智能文件夹后面：换到外面一层。
  expect(gapAim(mixedRows, 3, 1, 0)).toMatchObject({ depth: 0, parent: null, position: 1 });
  // “横图”下面、它的后面都不是普通文件夹能去的地方。
  expect(gapAim(mixedRows, 5, 0, 0)).toBeNull();
  expect(gapAim(mixedRows, 6, 0, 0)).toBeNull();
  expect(canDropInto(mixedRows[3]!, mixedRows[4]!)).toBe(false);
  expect(canDropInto(mixedRows[3]!, mixedRows[0]!)).toBe(true);
});

it("拖智能文件夹：落点只在同一层的智能文件夹之间，排第几个只数智能文件夹", () => {
  expect(gapAim(mixedRows, 3, 1, 0, true)).toMatchObject({ depth: 1, parent: "人物", position: 1 });
  expect(gapAim(mixedRows, 1, 0, 0, true)).toBeNull();
  expect(gapAim(mixedRows, 4, 0, 0, true)).toMatchObject({ depth: 0, parent: null, position: 0 });
  expect(gapAim(mixedRows, 6, 1, 0, true)).toMatchObject({ depth: 1, parent: "横图", position: 1 });
  expect(canDropInto(mixedRows[4]!, mixedRows[0]!)).toBe(true);
  expect(canDropInto(mixedRows[4]!, mixedRows[2]!)).toBe(true);
});

const mixed = (id: string, smart: boolean, children: MixedNode[] = []): MixedNode => ({
  id,
  name: id,
  count: 0,
  smart,
  children,
});
const forest = [
  mixed("人物", false, [mixed("发型", false), mixed("蓝发", true), mixed("绿发", true)]),
  mixed("服装", false),
  mixed("横图", true, [mixed("竖版", true)]),
];

it("Alt + 方向键挪智能文件夹：只在智能文件夹之间排，能进上面的普通文件夹", () => {
  expect(smartKeyMove(forest, "绿发", "ArrowUp")).toEqual({ parent: "人物", position: 0 });
  expect(smartKeyMove(forest, "蓝发", "ArrowUp")).toBeNull();
  expect(smartKeyMove(forest, "蓝发", "ArrowRight")).toEqual({ parent: "发型", position: LAST });
  expect(smartKeyMove(forest, "横图", "ArrowRight")).toEqual({ parent: "服装", position: LAST });
  // 从普通文件夹里出来：排在外面一层智能文件夹的最前面。
  expect(smartKeyMove(forest, "蓝发", "ArrowLeft")).toEqual({ parent: null, position: 0 });
  // 从智能文件夹里出来：排在它后面。
  expect(smartKeyMove(forest, "竖版", "ArrowLeft")).toEqual({ parent: null, position: 1 });
  expect(smartKeyMove(forest, "横图", "ArrowLeft")).toBeNull();
  expect(placeAfter(forest, "竖版", { parent: "人物", position: LAST }, (node) => (node as MixedNode).smart)).toBe(3);
});
