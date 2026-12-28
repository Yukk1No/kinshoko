/** sRGB 的一个通道（0 到 1）换成线性的光量。 */
export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** 相对亮度，0 到 1。 */
export function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => toLinear(Number.parseInt(hex.slice(at, at + 2), 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 人眼看到的明度（CIE L*），0 是黑，100 是白；50 看着正好在中间。不同色相的颜色可以直接比明暗。 */
export function lightness(hex: string) {
  const y = luminance(hex);
  return y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
}

/** 和这种颜色一样亮的灰。 */
export function grayOf(hex: string) {
  const y = luminance(hex);
  const v = y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055;
  const channel = Math.round(v * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${channel.repeat(3)}`;
}
