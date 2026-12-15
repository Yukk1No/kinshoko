import { type RefObject, useLayoutEffect, useState } from "react";

/**
 * 订阅页右下角的图片大小浮岛怎样避让居中的罗盘 Dock（订阅页补充件 §5.4，按复核报告纠正门槛）。Dock 永远居中，
 * 不左移、不上抬；让位的是浮岛：放得下展开的滑条就展开，放不下就收成 40 px 圆钮，连圆钮都放不下就藏起，
 * 改在账号面板里调（Ctrl + 滚轮照旧）。
 *
 * 放得下 = Dock 右缘 + 8 ≤ 浮岛左缘。展开的滑条宽 214（与图片墙 WallFloats 的 SLIDER 相同），离右边 24；
 * 圆钮宽 40，离右边 16。主区窄于 600 时展开的滑条一定碰到 Dock（600 是图片大小浮岛收窄的宽度），只看圆钮。
 *
 * 巡航 Dock 宽 321：展开 ≥ 813，圆钮 449–812，其余收进账号面板；看一位画师时多一格返回，宽 376：展开 ≥ 868，圆钮 504–867；
 * 紧凑 Dock 宽 239（主区 < 400）：圆钮 ≥ 367。
 */
export type DensityTier = "slider" | "knob" | "menu";

export const DENSITY_ROOM = {
  slider: 214,
  sliderRight: 24,
  knob: 40,
  knobRight: 16,
  gap: 8,
  /** 主区窄于它时滑条收窄、离右边改 16（buttons-and-dock.md「图片大小浮岛」）。 */
  narrow: 600,
} as const;

/** 右下角那一组的样子：图片大小的档位，和打标圆钮（#175）在那一组里（`row`）、升到 Dock 上方（`raised`）还是没有。 */
export type CornerFit = { tier: DensityTier; badge: "row" | "raised" | null };

/**
 * 可用右界（`rightBound`，默认主区右缘）：详情面板浮在主区上时取它的左缘，那一组整体往左让开它。
 * 没有打标圆钮时就是原来的三档。
 */
export function densityTier({
  mainWidth,
  dockWidth,
  rightBound = mainWidth,
}: {
  mainWidth: number;
  dockWidth: number;
  rightBound?: number;
}): DensityTier {
  return cornerFit({ mainWidth, dockWidth, rightBound, badge: false }).tier;
}

/**
 * 有打标圆钮时它排在图片大小左边、隔 8 px，一起让位：先试圆钮 + 展开的滑条，再试圆钮 + 收起的圆钮，
 * 再只留打标圆钮（图片大小收进账号面板）；连它也放不下时，打标圆钮升到 Dock 上方、离右边与圆钮档相同。
 * 门槛全由实测宽度算出：巡航 Dock 321、没有浮起的详情面板时依次从主区 909、545、449 起放得下。
 */
export function cornerFit({
  mainWidth,
  dockWidth,
  rightBound = mainWidth,
  badge,
}: {
  mainWidth: number;
  dockWidth: number;
  rightBound?: number;
  badge: boolean;
}): CornerFit {
  const { slider, sliderRight, knob, knobRight, gap, narrow } = DENSITY_ROOM;
  const dockRight = (mainWidth + dockWidth) / 2;
  const fits = (right: number, width: number) => dockRight + gap <= rightBound - right - width;
  const lead = badge ? knob + gap : 0;
  const row = badge ? ("row" as const) : null;
  if (mainWidth >= narrow && fits(sliderRight, lead + slider)) return { tier: "slider", badge: row };
  if (fits(knobRight, lead + knob)) return { tier: "knob", badge: row };
  if (!badge) return { tier: "menu", badge: null };
  return { tier: "menu", badge: fits(knobRight, knob) ? "row" : "raised" };
}

/** 浮起的详情面板盖住主区右边多宽（px），右下角那一组要往左让开这么多；没有浮起时为 0。 */
export function usePanelOverlap(
  root: RefObject<HTMLElement | null>,
  host: HTMLElement | null | undefined,
  panel: HTMLElement | null,
): number {
  const [overlap, setOverlap] = useState(0);
  useLayoutEffect(() => {
    const el = host ?? root.current?.parentElement ?? null;
    if (!el || !panel) {
      setOverlap(0);
      return;
    }
    const measure = () =>
      setOverlap(Math.max(0, Math.round(el.getBoundingClientRect().right - panel.getBoundingClientRect().left)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [root, host, panel]);
  return overlap;
}
