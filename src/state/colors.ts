import type { ColorCounts } from "../bindings/ColorCounts";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { ColorPreview } from "../bindings/ColorPreview";
import type { ColorSpread } from "../bindings/ColorSpread";
import type { ColorTolerance } from "../bindings/ColorTolerance";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { isLensChanged } from "../ipc";
import { createBackendMirror } from "../ipc/backendMirror";
import { colorCounts, colorPreview, colorSpread, paletteFillStatus, type Rgb } from "../ipc/colors";

// 按颜色找图的后端镜像。张数都跟着查询键走：位置、颜色、安全模式和用的是哪一批色卡都在键里，
// 换了其中一样就是另一份答案。图库内容变了时重读；后台补色不重读，补完由 useWorkspaceColors 换一批色卡。

const OPTIONS = { topics: ["workspace"], topicThrottleMs: 400, stale: isLensChanged } as const;

/** 数哪里：范围与查找条件，`paletteVersion` 是用到哪一批色卡为止。 */
export type ColorPlace = Omit<WorkspaceQuery, "colors">;

export const colorCountsKey = (place: ColorPlace, filters: readonly ColorFilter[], safe: boolean) =>
  JSON.stringify([place, filters, safe]);

/** 每组条件各有几张，顺序同键里的条件。 */
export const colorCountsMirror = createBackendMirror<string, ColorCounts>({
  ...OPTIONS,
  read: (key) => {
    const [place, filters, safe] = JSON.parse(key) as [ColorPlace, ColorFilter[], boolean];
    return colorCounts(place, filters, safe);
  },
});

export const colorSpreadKey = (place: ColorPlace, safe: boolean) => JSON.stringify([place, safe]);

/** 90 格色相与十级黑白灰各有几张：色谱上面的山。 */
export const colorSpreadMirror = createBackendMirror<string, ColorSpread>({
  ...OPTIONS,
  read: (key) => {
    const [place, safe] = JSON.parse(key) as [ColorPlace, boolean];
    return colorSpread(place, safe);
  },
});

export const colorPreviewKey = (place: ColorPlace, color: Rgb, tolerance: ColorTolerance, safe: boolean) =>
  JSON.stringify([place, color, tolerance, safe]);

/** 看图取色：同色的共几张，和最接近的五张。 */
export const colorPreviewMirror = createBackendMirror<string, ColorPreview>({
  ...OPTIONS,
  read: (key) => {
    const [place, color, tolerance, safe] = JSON.parse(key) as [ColorPlace, Rgb, ColorTolerance, boolean];
    return colorPreview(place, color, tolerance, safe);
  },
});

export const paletteCoverageKey = (place: ColorPlace, safe: boolean) => JSON.stringify([place, safe]);

/** 一个位置里有几张算好了颜色、几张还没有。总按最新的一批数。 */
export const paletteCoverageMirror = createBackendMirror<string, PaletteCoverage>({
  ...OPTIONS,
  read: async (key) => {
    const [place, safe] = JSON.parse(key) as [ColorPlace, boolean];
    return (await colorCounts(place, [], safe)).palettes;
  },
});

export type PaletteFillKey = "safe" | "all";
export const paletteFillKey = (safe: boolean): PaletteFillKey => (safe ? "safe" : "all");

/** 后台补色到哪一步了。只告诉画师进度和有没有新算好的，不动墙上的结果。 */
export const paletteFillMirror = createBackendMirror<PaletteFillKey, PaletteFillStatus>({
  topics: ["palette-fill"],
  stale: isLensChanged,
  read: (key) => paletteFillStatus(key === "safe"),
});
