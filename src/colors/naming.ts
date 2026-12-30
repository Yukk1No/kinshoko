// 颜色叫什么：常用色有自己的名字，别的按色相、深浅和鲜艳程度起。这里只给文案键，字在 `colors` 模块里。
import { lch } from "./oklab";
import { GREY, MUTED } from "./reach";

/** 常用色：左八种鲜艳，中间三种灰调，右边白和黑。点一下就找，再点一下去掉。 */
export const PRESETS = [
  { name: "sakura", hex: "#f0a3b8", part: 0 },
  { name: "vermilion", hex: "#d2453a", part: 0 },
  { name: "skin", hex: "#f3c2a4", part: 0 },
  { name: "warmYellow", hex: "#f3b53f", part: 0 },
  { name: "grass", hex: "#7ea55a", part: 0 },
  { name: "cyan", hex: "#48aeb8", part: 0 },
  { name: "sky", hex: "#78bbec", part: 0 },
  { name: "blue", hex: "#3661ad", part: 0 },
  { name: "dustyPink", hex: "#c9a3a7", part: 1 },
  { name: "greyPurple", hex: "#94859f", part: 1 },
  { name: "coolGrey", hex: "#8492ad", part: 1 },
  { name: "paperWhite", hex: "#faf8f3", part: 2 },
  { name: "inkBlack", hex: "#17161d", part: 2 },
] as const;

type Hue = "pink" | "red" | "orange" | "yellow" | "lime" | "green" | "cyan" | "blue" | "purple";
type Shade = "" | "light" | "dark";
type MutedHue = Exclude<Hue, "red" | "orange" | "yellow" | "lime">;

export type ColorName =
  | (typeof PRESETS)[number]["name"]
  | "greyWhite"
  | "lightGrey"
  | "grey"
  | "darkGrey"
  | "greyBlack"
  | "lightDustyRed"
  | "beige"
  | "darkBrown"
  | "greyBrown"
  | "lightBrown"
  | "brown"
  | "ochre"
  | "magenta"
  | `${Shade}Muted${Capitalize<MutedHue>}`
  | `${Shade}Hue${Capitalize<Hue>}`;

/** 色相到这个角度为止叫什么；转过 326 度又回到粉。 */
const HUES: readonly (readonly [to: number, name: Hue])[] = [
  [14, "pink"],
  [40, "red"],
  [72, "orange"],
  [102, "yellow"],
  [128, "lime"],
  [168, "green"],
  [222, "cyan"],
  [284, "blue"],
  [326, "purple"],
  [361, "pink"],
];

const upper = <T extends string>(word: T) => (word[0].toUpperCase() + word.slice(1)) as Capitalize<T>;

export function colorName(hex: string): ColorName {
  const own = PRESETS.find((preset) => preset.hex === hex);
  if (own) return own.name;
  const { L, C, h } = lch(hex);
  if (C < GREY)
    return L > 0.95 ? "greyWhite" : L > 0.78 ? "lightGrey" : L > 0.45 ? "grey" : L > 0.26 ? "darkGrey" : "greyBlack";
  const hue = HUES.find(([to]) => h < to)![1];
  if (C < MUTED) {
    if (hue === "red" || hue === "orange" || hue === "yellow")
      return L > 0.78 ? (hue === "red" ? "lightDustyRed" : "beige") : L < 0.42 ? "darkBrown" : "greyBrown";
    const shade: Shade = L > 0.8 ? "light" : L < 0.42 ? "dark" : "";
    return `${shade}Muted${upper(hue === "lime" ? "green" : hue)}`;
  }
  if (hue === "orange" && L < 0.7) return L > 0.62 ? "lightBrown" : L < 0.42 ? "darkBrown" : "brown";
  if (hue === "yellow" && L < 0.66) return "ochre";
  if (hue === "pink" && L < 0.6) return "magenta";
  const shade: Shade = L > 0.82 ? "light" : L < 0.42 ? "dark" : "";
  return `${shade}Hue${upper(hue)}`;
}
