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

export function densityTier({ mainWidth, dockWidth }: { mainWidth: number; dockWidth: number }): DensityTier {
  const { slider, sliderRight, knob, knobRight, gap, narrow } = DENSITY_ROOM;
  const dockRight = (mainWidth + dockWidth) / 2;
  if (mainWidth >= narrow && dockRight + gap <= mainWidth - sliderRight - slider) return "slider";
  if (dockRight + gap <= mainWidth - knobRight - knob) return "knob";
  return "menu";
}
