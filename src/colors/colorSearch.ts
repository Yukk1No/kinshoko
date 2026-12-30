// 临时的颜色条件：在找哪几种、哪一种正在微调、找多宽。只活在这次浏览里，不进查找条件，也不存进智能文件夹。
import type { ColorFilter } from "../bindings/ColorFilter";
import type { ColorTolerance } from "../bindings/ColorTolerance";
import type { ConditionTree } from "../bindings/ConditionTree";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import type { WorkspaceScope } from "../bindings/WorkspaceScope";
import { apart, toRgb } from "./oklab";

/** 最多几种，同核心的 SLOTS。 */
export const MOST = 6;
/** 比这还近的两种当成同一种。 */
const SAME = 0.045;

/** `any`：放在“任选其一”里；否则每张图都要有它。 */
export type Picked = { readonly hex: string; readonly any: boolean };

export type ColorSearch = {
  readonly list: readonly Picked[];
  /** 正在微调第几种：底下有一道墨横。 */
  readonly cur: number;
  readonly tolerance: ColorTolerance;
};

export const NO_COLORS: ColorSearch = { list: [], cur: 0, tolerance: "medium" };

/** 已经有一种几乎一样的颜色时，它是第几种；没有时是 -1。`skip` 是正在挪动的那一种。 */
export const twinOf = (list: readonly Picked[], hex: string, skip = -1) =>
  list.findIndex((c, i) => i !== skip && apart(c.hex, hex) < SAME);

/** 加一种。几乎一样的已经有了就看着那一种；满了返回 null。 */
export function addColor(search: ColorSearch, hex: string): ColorSearch | null {
  const same = twinOf(search.list, hex);
  if (same >= 0) return { ...search, cur: same };
  if (search.list.length >= MOST) return null;
  return { ...search, list: [...search.list, { hex, any: false }], cur: search.list.length };
}

export function dropColor(search: ColorSearch, index: number): ColorSearch {
  if (!search.list[index]) return search;
  const list = search.list.filter((_, i) => i !== index);
  return { ...search, list, cur: Math.max(0, search.cur >= index ? search.cur - 1 : search.cur) };
}

/** 顶栏上的一块：一种颜色，或整组“任选其一”。 */
export function dropGroup(search: ColorSearch, index: number): ColorSearch {
  if (!search.list[index]?.any) return dropColor(search, index);
  return { ...search, list: search.list.filter((c) => !c.any), cur: 0 };
}

/** 点一下找，再点一下去掉：常用色和详情色卡都是。满了返回 null。 */
export function toggleColor(search: ColorSearch, hex: string): ColorSearch | null {
  const own = search.list.findIndex((c) => c.hex === hex);
  return own >= 0 ? dropColor(search, own) : addColor(search, hex);
}

/** 挪动一种颜色。挪到几乎和另一种重合时停在原处，两种不会并成一种。 */
export function paintColor(search: ColorSearch, index: number, hex: string): ColorSearch {
  if (search.list[index]?.hex === hex || twinOf(search.list, hex, index) >= 0) return search;
  return { ...search, cur: index, list: search.list.map((c, i) => (i === index ? { ...c, hex } : c)) };
}

/** 换一只托盘；换完看着原来那只里剩下的一种，接着点还能再换。 */
export function moveColor(search: ColorSearch, index: number, any = !search.list[index]?.any): ColorSearch {
  if (!search.list[index]) return search;
  const list = search.list.map((c, i) => (i === index ? { ...c, any } : c));
  const left = list.findIndex((c) => c.any !== any);
  return { ...search, list, cur: left >= 0 ? left : search.cur };
}

/** 顶栏上的几块：一定要有的各占一块，“任选其一”合成一块。值是第几种。 */
export function colorGroups(list: readonly Picked[]): number[][] {
  const at = list.map((_, i) => i);
  const any = at.filter((i) => list[i].any);
  const all = at.filter((i) => !list[i].any).map((i) => [i]);
  return any.length ? [...all, any] : all;
}

/** 交给后端的条件。没有颜色时没有条件。 */
export function colorFilter(list: readonly Picked[], tolerance: ColorTolerance): ColorFilter | undefined {
  if (list.length === 0) return undefined;
  const side = (any: boolean) => list.filter((c) => c.any === any).map((c) => toRgb(c.hex));
  return { all: side(false), any: side(true), tolerance };
}

/** 只找这一种。 */
export const aloneFilter = (hex: string, tolerance: ColorTolerance): ColorFilter => ({
  all: [toRgb(hex)],
  any: [],
  tolerance,
});

/** 点下去之后的整组条件：新加一种，或把第 `own` 种换成它。预告的张数就按这一组算。 */
export function previewFilter(search: ColorSearch, hex: string, own = -1): ColorFilter {
  const list =
    own >= 0
      ? search.list.map((c, i) => (i === own ? { ...c, hex } : c))
      : twinOf(search.list, hex) >= 0
        ? search.list
        : [...search.list, { hex, any: false }];
  return colorFilter(list, search.tolerance)!;
}

/** 数颜色的地方：范围与查找条件，不带颜色本身。墙与所有预告共用同一批色卡（`version`）。 */
export function colorPlace(
  scope: WorkspaceScope,
  conditions: ConditionTree,
  version: number | null,
): Omit<WorkspaceQuery, "colors"> {
  return {
    scope,
    conditions,
    cursor: null,
    limit: 1,
    knownPlaceholders: [],
    stackSets: false,
    ...(version === null ? {} : { paletteVersion: version }),
  };
}

export const NO_TREE: ConditionTree = { conditions: [] };
