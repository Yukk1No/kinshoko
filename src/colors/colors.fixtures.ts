// 按颜色找图的测试共用：会数颜色的假后端，和 jsdom 里没有的排版与画布。
import { act, fireEvent, screen } from "@testing-library/react";
import { vi } from "vitest";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { PaletteCoverage } from "../bindings/PaletteCoverage";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { PRESETS } from "./naming";
import { toRgb } from "./oklab";
import { TOLERANCES } from "./reach";

/** 随便编的一套张数，只看条件本身：同一组条件不管从哪条命令问，都是同一个数。 */
export function countOf({ all, any, tolerance }: ColorFilter): number {
  const sum = [...all, ...any].flat().reduce((total, v, i) => total + v * (i + 3), 0);
  return 11 + ((sum + any.length * 5) % 60) + TOLERANCES.indexOf(tolerance) * 71;
}

export const presetHex = (name: string) => PRESETS.find((p) => p.name === name)!.hex;
export const rgb = (name: string) => toRgb(presetHex(name));

/** 色卡算到哪里：`version` 是最新的一批；问的时候带了批号就照那一批答。 */
export const palettes = { ready: 200, pending: 0, version: 4 };
export const coverage = (query: Pick<WorkspaceQuery, "paletteVersion">): PaletteCoverage => ({
  ...palettes,
  version: query.paletteVersion ?? palettes.version,
});

type Placed = { query: WorkspaceQuery };
/** 五条读颜色的命令，和开始补色。 */
export const colorReplies = {
  color_counts: ({ query, filters }: Placed & { filters: ColorFilter[] }) => ({
    counts: filters.map(countOf),
    palettes: coverage(query),
  }),
  color_spread: ({ query }: Placed) => ({
    hues: Array.from({ length: 90 }, (_, i) => i % 13),
    greys: [3, 1, 0, 2, 5, 8, 1, 0, 2, 9],
    palettes: coverage(query),
  }),
  color_preview: ({ query, color, tolerance }: Placed & { color: [number, number, number]; tolerance: never }) => ({
    count: countOf({ all: [color], any: [], tolerance }),
    cards: [],
    palettes: coverage(query),
  }),
  palette_fill_start: () => fill("running"),
  palette_fill_status: () => fill(palettes.pending ? "running" : "idle"),
};
const fill = (state: "running" | "idle") => ({
  state,
  filled: 0,
  failed: 0,
  remaining: palettes.pending,
  version: palettes.version,
});

/** 尺子各部分在 jsdom 里的位置：两条尺并排，山、鲜艳、灰调三行。 */
const HUE = { left: 0, width: 720 };
const GREY = { left: 740, width: 200 };
const ROWS: Record<string, [top: number, height: number]> = {
  ridge: [2, 26],
  vivid: [32, 44],
  muted: [84, 42],
  steps: [32, 94],
};
const sideOf = (el: Element) => (el.classList.contains("hue") ? HUE : el.classList.contains("grey") ? GREY : null);

/** 补上排版、画布与指针捕获。`main` 是图片页主区多宽。用完要 `vi.restoreAllMocks()` 与 `vi.unstubAllGlobals()`。 */
export function stubRulerLayout(main = 1000) {
  const get = (name: "clientWidth" | "clientHeight" | "offsetTop" | "offsetHeight", of: (el: HTMLElement) => number) =>
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return of(this);
      },
    });
  const row = (el: HTMLElement) => (el.tagName === "I" ? ROWS[el.className] : undefined);
  get("clientWidth", (el) => sideOf(el)?.width ?? main);
  get("clientHeight", (el) => (sideOf(el) ? 134 : 800));
  get("offsetTop", (el) => row(el)?.[0] ?? 0);
  get("offsetHeight", (el) => row(el)?.[1] ?? 0);
  const rect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const side = sideOf(this);
    return side ? new DOMRect(side.left, 0, side.width, 134) : rect.call(this);
  });
  HTMLElement.prototype.setPointerCapture = () => {};
  // 颜料画成什么样在 paint.test.ts 里直接看像素，这里不画。
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
}

const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
export const ruler = () => document.querySelector<HTMLElement>(".ruler")!;
/** 尺上的一点，按整条尺算。`grey` 从纸墨那一条的左边算起。 */
export const at = (x: number, y: number, side: "hue" | "grey" = "hue") => ({
  clientX: (side === "grey" ? GREY.left : 0) + x,
  clientY: y,
  button: 0,
  pointerId: 1,
});
export const tip = () => document.querySelector(".ruler-tip")?.textContent ?? "";
/** 指针停下来，等张数写上。 */
export async function rest() {
  await wait(90);
  await wait(0);
}
export const preset = (name: string) => document.querySelector<HTMLElement>(`.preset[data-hex="${presetHex(name)}"]`)!;
export async function hoverPreset(name: string) {
  fireEvent.pointerMove(preset(name));
  await rest();
  return tip();
}
export async function openPanel() {
  fireEvent.click(await screen.findByRole("button", { name: "按颜色找" }));
  return screen.findByRole("region", { name: "按颜色找" });
}
