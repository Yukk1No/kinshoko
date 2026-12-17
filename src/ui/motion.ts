/**
 * 脚本里过渡的唯一来源（design/ui-system/scales.md「动效」）。样式里的时长与曲线在 src/styles/tokens.css；
 * 用 motion 写的过渡从这里取，不另写数值。减弱动效下由调用方换成 `{ duration: 0 }`（src/ui/reducedMotion.ts）。
 */
export { spring } from "./vendor/fluid/springs";

/** 单个 CSS 时长令牌，生产样式可将 260ms 写成 .26s。 */
export function tokenMs(name: string, style = getComputedStyle(document.documentElement)) {
  const raw = style.getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? (raw.endsWith("ms") ? value : value * 1000) : 0;
}

/** Arc Library 的三档弹簧：按钮与 dock 的形变、浮岛、悬浮栏、查看器飞入。 */
export const arcSpring = {
  snappy: { type: "spring" as const, visualDuration: 0.26, bounce: 0.12 },
  morph: { type: "spring" as const, visualDuration: 0.42, bounce: 0.16 },
  smooth: { type: "spring" as const, visualDuration: 0.4, bounce: 0 },
};
