// 找多宽。尺上画的框由这里算，和核心 `library/palette/grouped.rs` 是同一组数：框里有什么，就找到什么。
import type { ColorTolerance } from "../bindings/ColorTolerance";
import { clamp, lch } from "./oklab";

/** 三档的先后，也是分段控件的次序。 */
export const TOLERANCES = ["tight", "medium", "broad"] as const satisfies readonly ColorTolerance[];

const TOL: Record<ColorTolerance, { h: number; L: number; step: number }> = {
  tight: { h: 15, L: 0.09, step: 0 },
  medium: { h: 26, L: 0.17, step: 1 },
  broad: { h: 38, L: 1, step: 3 },
};

/** 鲜艳程度不到这么多，算黑白灰。 */
export const GREY = 0.03;
/** 不到这么多，算灰调。 */
export const MUTED = 0.066;
/** 灰调之间色相本来就挨得近，同一档放宽一点。 */
const MUTED_WIDER = 1.3;

export type Band = "grey" | "muted" | "vivid";

const bandAt = (C: number): Band => (C < GREY ? "grey" : C < MUTED ? "muted" : "vivid");
export const bandOf = (hex: string): Band => bandAt(lch(hex).C);

/** 黑白灰按十格明度算，和色卡里的明度尺一样：0 是最黑的一格，9 是最白的一格。 */
export const stepOf = (L: number) => clamp(Math.floor((116 * L - 16) / 10), 0, 9);

export type GreyReach = { band: "grey"; from: number; to: number; at: number };
export type HueReach = {
  band: "muted" | "vivid";
  h: number;
  L: number;
  C: number;
  /** 色相往两边各找这么多度。 */
  dh: number;
  dL: number;
  /** 不分深浅，也不分鲜艳还是灰调。 */
  both: boolean;
};
export type Reach = GreyReach | HueReach;

/** 一种颜色在某一档找到哪里。 */
export function reachOf(hex: string, tolerance: ColorTolerance): Reach {
  const { L, C, h } = lch(hex);
  const t = TOL[tolerance];
  const band = bandAt(C);
  if (band === "grey") {
    const at = stepOf(L);
    return { band, from: Math.max(0, at - t.step), to: Math.min(9, at + t.step), at };
  }
  return { band, h, L, C, dh: band === "muted" ? t.h * MUTED_WIDER : t.h, dL: t.L, both: tolerance === "broad" };
}
