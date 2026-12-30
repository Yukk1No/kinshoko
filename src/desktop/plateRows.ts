import type { GroupMember } from "../bindings/GroupMember";

/** 图与图之间的空隙（CSS 像素），横竖相同。 */
export const PLATE_GAP = 8;
/** 一行里只有一张竖图时，图高不超过这个数，免得一张图占满整栏。 */
const MAX_HEIGHT = 184;
/** 一行最多几张。 */
const MAX_IN_ROW = 4;
/** 比这更瘦、更扁的图按这个比例留位，图整张画在里面：再瘦下去，移出按钮放不下。 */
const RATIO = { min: 0.4, max: 4 };

/** 转了四分之一圈（或四分之三圈）的钉图，宽高对调。 */
export const turned = (member: Pick<GroupMember, "placement">) => member.placement.rotation % 2 === 1;

/** 一张钉图看起来的宽高比：钉的是局部时按局部算，转过方向时宽高对调。 */
export function plateRatio({
  crop,
  sourceWidth,
  sourceHeight,
  placement,
}: Pick<GroupMember, "crop" | "sourceWidth" | "sourceHeight" | "placement">): number {
  const { width, height } = crop ?? { width: sourceWidth, height: sourceHeight };
  const ratio = width > 0 && height > 0 ? width / height : 1;
  return Math.min(RATIO.max, Math.max(RATIO.min, turned({ placement }) ? 1 / ratio : ratio));
}

/** 图越多，行越矮；侧栏窄时同比例减小。 */
export function plateTarget(count: number, inner: number): number {
  const base = inner > 190 ? 128 : 104;
  return count <= 7 ? base : count <= 16 ? base * 0.75 : base * 0.6;
}

export type PlateBox = { left: number; top: number; width: number; height: number };

/**
 * 把一组图按原比例排成左右齐边的几行：先后不变，不裁切。每行的高度由这行的图撑满 `inner` 算出；
 * 断行取各行高度最接近 `target` 的那种（动态规划，逐张看前面最多 4 张）。
 */
export function plateBoxes(
  ratios: readonly number[],
  inner: number,
  target: number,
): { boxes: PlateBox[]; height: number } {
  const best = [{ cost: 0, from: 0, height: 0 }];
  for (let end = 1; end <= ratios.length; end++) {
    let pick = { cost: Number.POSITIVE_INFINITY, from: end - 1, height: target };
    for (let from = Math.max(0, end - MAX_IN_ROW); from < end; from++) {
      const total = ratios.slice(from, end).reduce((sum, ratio) => sum + ratio, 0);
      const full = Math.max(1, inner - PLATE_GAP * (end - from - 1)) / total;
      const cost = best[from]!.cost + Math.log(full / target) ** 2;
      if (cost < pick.cost) pick = { cost, from, height: Math.min(MAX_HEIGHT, full) };
    }
    best.push(pick);
  }
  const rows: { from: number; end: number; height: number }[] = [];
  for (let end = ratios.length; end > 0; end = best[end]!.from) {
    rows.push({ from: best[end]!.from, end, height: best[end]!.height });
  }
  const boxes: PlateBox[] = [];
  let top = 0;
  for (const row of rows.reverse()) {
    let left = 0;
    for (const ratio of ratios.slice(row.from, row.end)) {
      const width = ratio * row.height;
      boxes.push({ left, top, width, height: row.height });
      left += width + PLATE_GAP;
    }
    top += row.height + PLATE_GAP;
  }
  return { boxes, height: Math.max(0, top - PLATE_GAP) };
}
