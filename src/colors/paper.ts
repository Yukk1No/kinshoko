import { toHex } from "./oklab";

/** 一块颜料底下是什么纸：样式把 `--ground` 写在它的 color 上，画布用不了令牌，读它的计算值。 */
export function paperOf(el: Element): string {
  const { color } = getComputedStyle(el);
  const values = (color.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).slice(0, 3).map(Number);
  if (values.length < 3) return "#ffffff";
  return toHex(color.startsWith("color(") ? values.map((v) => v * 255) : values);
}
