import { expect, it } from "vitest";
import type { ColorFilter } from "../bindings/ColorFilter";
import type { PaletteFillStatus } from "../bindings/PaletteFillStatus";
import type { WorkspaceQuery } from "../bindings/WorkspaceQuery";
import { fakeBackend } from "../test/backend";
import {
  cancelPaletteFill,
  colorCounts,
  colorPreview,
  colorSpread,
  type Rgb,
  sameColorCounts,
  startPaletteFill,
} from "./colors";

const query: WorkspaceQuery = {
  scope: { kind: "all" },
  conditions: { conditions: [] },
  cursor: null,
  limit: 100,
  knownPlaceholders: [],
  stackSets: true,
  paletteVersion: 3,
};
const palettes = { ready: 9, pending: 2, version: 3 };

it("asks for every colour of an image in one request, in order", async () => {
  const asked: ColorFilter[][] = [];
  fakeBackend.typed({
    color_counts: ({ query: place, filters, safeMode }) => {
      expect([place, safeMode]).toEqual([query, true]);
      asked.push(filters);
      return { counts: filters.map((_, i) => i * 1000), palettes };
    },
  });
  const colors: Rgb[] = [
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
    [10, 11, 12],
    [13, 14, 15],
  ];
  const found = await sameColorCounts(query, colors, "tight", true);
  // 张数原样给出，“999+” 由界面写。
  expect(found).toEqual({ counts: [0, 1000, 2000, 3000, 4000], palettes });
  expect(asked).toEqual([colors.map((color) => ({ all: [color], any: [], tolerance: "tight" }))]);

  const together: ColorFilter = { all: [[1, 2, 3]], any: [[4, 5, 6]], tolerance: "broad" };
  await colorCounts(query, [together], true);
  expect(asked[1]).toEqual([together]);
});

it("shows five pictures for the eyedropper unless told otherwise", async () => {
  const limits: number[] = [];
  fakeBackend.typed({
    color_preview: ({ color, tolerance, limit }) => {
      expect([color, tolerance]).toEqual([[9, 8, 7], "medium"]);
      limits.push(limit);
      return { count: 0, cards: [], palettes };
    },
  });
  await colorPreview(query, [9, 8, 7], "medium", true);
  await colorPreview(query, [9, 8, 7], "medium", true, 3);
  expect(limits).toEqual([5, 3]);
});

it("starts and stops filling, and passes failures on by code", async () => {
  const status: PaletteFillStatus = { state: "running", filled: 0, failed: 0, remaining: 2, version: 3 };
  let cancelled = 0;
  fakeBackend.typed({
    palette_fill_start: () => status,
    palette_fill_cancel: () => {
      cancelled += 1;
      return null;
    },
    color_spread: () => {
      throw { code: "palettesUnavailable", detail: "" };
    },
  });
  await expect(startPaletteFill(query, true)).resolves.toEqual(status);
  await cancelPaletteFill();
  expect(cancelled).toBe(1);
  await expect(colorSpread(query, true)).rejects.toMatchObject({ code: "palettesUnavailable" });
});
