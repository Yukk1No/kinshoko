// 详情色卡：平时只有颜料；指着一段，底下才写“找同色”。点颜料只复制色号，点这句话只按这种颜色找，两样互不牵连。
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { useMemo, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { ImageLook } from "../library/ImageLook";
import { fakeBackend } from "../test/backend";
import { pixelsOf, stubOffscreenImages } from "../test/offscreenImage";
import { ColorFindContext } from "./colorFind";
import { colorReplies, countOf } from "./colors.fixtures";
import { type ColorSearch, colorFilter, NO_COLORS, toggleColor } from "./colorSearch";
import { toRgb } from "./oklab";
import type { ColorSource } from "./useColorCounts";

const detail = (id: string): ImageDetail => ({
  id,
  originalName: "a.png",
  width: 2480,
  height: 3508,
  folders: [],
  note: { manual: null, sources: [] },
  deletedAt: null,
  collectedAt: 0,
  sourceLinks: [],
  versions: { previous: null, newer: [] },
  taggingFailure: null,
  rating: { imageId: id, suggested: null, manual: null, effective: null },
});
const FIVE = pixelsOf(
  [[56, 72, 106], 50],
  [[138, 107, 90], 20],
  [[196, 71, 58], 15],
  [[111, 154, 91], 10],
  [[16, 200, 220], 5],
);
const HEXES = ["#38486a", "#8a6b5a", "#c4473a", "#6f9a5b", "#10c8dc"];

const source = (scope: WorkspaceQuery["scope"]): ColorSource => ({
  here: { scope, conditions: { conditions: [] }, cursor: null, limit: 1, knownPlaceholders: [], stackSets: false },
  safe: false,
  version: 4,
  ready: true,
  adopt: () => {},
  onError: () => {},
});

let written: string[];
/** 颜色按图记着，每个用例换一张。 */
let opened = 0;
let search: ColorSearch;
let backend: ReturnType<typeof fakeBackend>;
beforeEach(() => {
  mockConvertFileSrc("windows");
  written = [];
  opened++;
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: { writeText: async (text: string) => void written.push(text) },
  });
  // 颜料下面的一行要知道每段多宽。
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 280 });
  backend = fakeBackend(colorReplies);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Card({ scope }: { scope: WorkspaceQuery["scope"] }) {
  const [now, setNow] = useState(NO_COLORS);
  search = now;
  const find = useMemo(
    () => ({
      search: now,
      toggle: (hex: string) => setNow((s) => toggleColor(s, hex)!),
      source: source(scope),
      narrowed: scope.kind !== "all" || now.list.length > 0,
      findEverywhere: () => {},
    }),
    [now, scope],
  );
  return (
    <ColorFindContext value={find}>
      <ImageLook libraryId="L1" detail={detail(`a${opened}`)} />
    </ColorFindContext>
  );
}
const ALL = { kind: "all" } as const;
const FOLDER = { kind: "library", libraryId: "L1", scope: { kind: "unfiled" } } as unknown as WorkspaceQuery["scope"];

async function card(scope: WorkspaceQuery["scope"] = ALL) {
  const images = stubOffscreenImages(FIVE);
  render(<Card scope={scope} />);
  await images.load(0);
  // 主色读完了，后面的画布不真画。
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  await waitFor(() => expect(row()[0].getAttribute("aria-label")).toMatch(/\d/));
}
const row = () => [...document.querySelectorAll<HTMLElement>(".find-row > button")];
const paint = (i: number) => within(screen.getByRole("group", { name: "这张图的颜色" })).getAllByRole("button")[i];
/** 底下此刻写着的那一句；平时一句也没有。 */
const line = () => {
  const shown = document.querySelectorAll(".find-row > button[data-shown] .find-label");
  expect(shown.length).toBeLessThanOrEqual(1);
  return shown[0] ? [...shown[0].querySelectorAll("span, b")].map((part) => part.textContent).join(" ") : null;
};
const inked = () => row().map((b) => b.getAttribute("aria-pressed") === "true");
const reading = () => document.querySelector(".insp-reading")!.textContent!;
const alone = (hex: string) => countOf({ all: [toRgb(hex)], any: [], tolerance: "medium" });
const hover = async (i: number) => {
  fireEvent.pointerEnter(row()[i]);
  await act(() => new Promise<void>((done) => setTimeout(done, 20)));
};

describe("点颜料与点找同色", () => {
  it("点颜料只复制，正在找的颜色不变", async () => {
    await card();
    await act(async () => {
      fireEvent.click(paint(2));
    });
    expect(written).toEqual(["#C4473A"]);
    expect(reading()).toMatch(/已复制\s*#C4473A/);
    expect(search.list).toEqual([]);
    fireEvent.click(row()[0]);
    fireEvent.click(paint(1));
    await waitFor(() => expect(written).toEqual(["#C4473A", "#8A6B5A"]));
    expect(search.list.map((c) => c.hex)).toEqual([HEXES[0]]);
  });

  it("点找同色只找，不动剪贴板；连着点叠加，再点一次取消", async () => {
    await card();
    fireEvent.click(row()[0]);
    fireEvent.click(row()[3]);
    expect(search.list.map((c) => c.hex)).toEqual([HEXES[0], HEXES[3]]);
    expect(inked()).toEqual([true, false, false, true, false]);
    fireEvent.click(row()[0]);
    expect(search.list.map((c) => c.hex)).toEqual([HEXES[3]]);
    expect(written).toEqual([]);
  });
});

describe("张数", () => {
  it("五种颜色一次问完，数的是整个图库", async () => {
    await card(FOLDER);
    const calls = backend.calls("color_counts").filter((c) => (c.args.filters as unknown[]).length === 5);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toMatchObject({
      query: { scope: { kind: "all" }, paletteVersion: 4 },
      filters: HEXES.map((hex) => ({ all: [toRgb(hex)], any: [], tolerance: "medium" })),
    });
  });

  it("路过颜料时一千张起写 999+，指到那句话上写准确的，读屏也念准确的", async () => {
    const counts = [1284, 999, 1000, 16, 0];
    backend.on("color_counts", ({ filters }: { filters: ColorFilter[] }) => ({
      counts: filters.map((f) => counts[HEXES.findIndex((hex) => toRgb(hex).join() === f.all[0]?.join())]),
      palettes: { ready: 1, pending: 0, version: 4 },
    }));
    await card();
    const said = HEXES.map((_, i) => {
      fireEvent.pointerEnter(paint(i));
      const text = line();
      fireEvent.pointerLeave(paint(i));
      return text;
    });
    expect(said).toEqual(["找同色 999+ 张", "找同色 999 张", "找同色 999+ 张", "找同色 16 张", "找同色 0 张"]);
    await hover(0);
    expect(line()).toBe("找同色 1,284 张");
    expect(row()[2].getAttribute("aria-label")).toContain("1,000");
  });

  it("预告叠加后有几张，选中的只写同色张数，点下去的条件就是预告的那组；尺寸行不动", async () => {
    await card();
    await hover(0);
    expect(line()).toBe(`找同色 ${alone(HEXES[0])} 张`);
    fireEvent.click(row()[0]);
    await waitFor(() => expect(line()).toBe(`同色 ${alone(HEXES[0])} 张`));
    fireEvent.pointerLeave(row()[0]);
    await hover(3);
    await waitFor(() => expect(line()).toMatch(/叠加后 \d+ 张/));
    expect(reading()).toBe("");
    const promised = Number(/叠加后 (\d+) 张/.exec(line()!)![1]);
    fireEvent.click(row()[3]);
    expect(countOf(colorFilter(search.list, search.tolerance)!)).toBe(promised);
  });

  it("在文件夹里时另写当前有几张", async () => {
    await card(FOLDER);
    await hover(1);
    await waitFor(() => expect(line()).toContain(`当前 ${alone(HEXES[1])} 张`));
  });
});

describe("什么时候写字", () => {
  it("平时一个字也没有；指着一段只写那一段的，离开就收走，选中的只留墨", async () => {
    await card();
    expect(line()).toBeNull();
    fireEvent.pointerEnter(paint(2));
    expect(line()).toMatch(/^找同色/);
    expect(document.querySelector("[data-shown]")).toBe(row()[2]);
    expect(reading()).toContain("#C4473A");
    fireEvent.pointerLeave(paint(2));
    expect(line()).toBeNull();
    fireEvent.pointerEnter(row()[2]);
    fireEvent.click(row()[2]);
    fireEvent.pointerLeave(row()[2]);
    expect(line()).toBeNull();
    expect(inked()).toEqual([false, false, true, false, false]);
  });

  it("用键盘走到时同样写出来", async () => {
    await card();
    act(() => row()[4].focus());
    expect(line()).toMatch(/^找同色/);
    act(() => row()[4].blur());
    expect(line()).toBeNull();
  });
});

it("看明度时墨和字都让给明度尺", async () => {
  await card();
  const stroke = document.querySelector(".insp-stroke")!;
  expect(stroke.hasAttribute("data-values")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: /明度/ }));
  expect(document.querySelector(".insp-stroke")!.hasAttribute("data-values")).toBe(true);
  // 样式按这个次序藏起它们，位置留着（真排版在 scripts/colorSearch.rendered.test.mjs 里量）。
  expect(document.querySelector(".insp-stroke[data-values] + .find-row")).not.toBeNull();
});
