/**
 * 按颜色找图（v1.3.1）的后端读取。界面经过 `src/state/colors.ts` 的镜像来问。
 *
 * 带颜色条件的墙仍用 `workspaceBrowse`：把条件放进 `WorkspaceQuery.colors`，去掉它就回到原来的墙。
 * 这里的几项都在 `query` 的位置（范围与查找条件）里算，不看 `query.colors`：
 *
 * - 张数按图片算，一摞里的每一页各算一张；叠摞的墙与 `WorkspacePage.images` 对，不叠的与 `total` 对。
 * - 结果里的 `palettes.version` 是这一批色卡的编号。之后的请求带上 `query.paletteVersion`，后台补色期间
 *   张数、命中与顺序都不变；画师点了更新，就不带编号重新查。
 */
import { commands } from "../bindings/commands";
import type { ColorCounts } from "../bindings/ColorCounts";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { ColorPreview } from "../bindings/ColorPreview";
import type { ColorSpread } from "../bindings/ColorSpread";
import type { ColorTolerance } from "../bindings/ColorTolerance";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";

/** sRGB，各 0～255。 */
export type Rgb = [number, number, number];

/**
 * 每组条件各有几张，顺序同 `filters`，一次算完。每组都写换上去之后的整组条件：叠加、换掉或去掉一种颜色
 * 由调用方写全；空的一组就是这个位置的全部张数。
 */
export function colorCounts(query: WorkspaceQuery, filters: ColorFilter[], safeMode: boolean): Promise<ColorCounts> {
  return commands.colors.colorCounts({ query, filters, safeMode });
}

/** 只找其中一种颜色时各有几张：详情色卡的几种主色、常用色。一次请求算完。 */
export function sameColorCounts(
  query: WorkspaceQuery,
  colors: Rgb[],
  tolerance: ColorTolerance,
  safeMode: boolean,
): Promise<ColorCounts> {
  const filters = colors.map((color) => ({ all: [color], any: [], tolerance }));
  return colorCounts(query, filters, safeMode);
}

/** 90 格色相与十级黑白灰各有几张。 */
export function colorSpread(query: WorkspaceQuery, safeMode: boolean): Promise<ColorSpread> {
  return commands.colors.colorSpread({ query, safeMode });
}

/** 看图取色：同色的共几张，和最接近的 `limit` 张。 */
export function colorPreview(
  query: WorkspaceQuery,
  color: Rgb,
  tolerance: ColorTolerance,
  safeMode: boolean,
  limit = 5,
): Promise<ColorPreview> {
  return commands.colors.colorPreview({ query, color, tolerance, limit, safeMode });
}

/** 在后台为这个位置补齐色卡，马上返回。进展看 `palette-fill` 主题，收到后重读 `paletteFillStatus`。 */
export function startPaletteFill(query: WorkspaceQuery, safeMode: boolean): Promise<PaletteFillStatus> {
  return commands.colors.paletteFillStart({ query, safeMode });
}

export async function cancelPaletteFill(): Promise<void> {
  await commands.colors.paletteFillCancel();
}

export function paletteFillStatus(safeMode: boolean): Promise<PaletteFillStatus> {
  return commands.colors.paletteFillStatus({ safeMode });
}
