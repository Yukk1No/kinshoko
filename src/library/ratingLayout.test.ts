import { expect, it } from "vitest";
import { fitRatingLayout } from "./ratingLayout";

it("窄栏让分级全组移到标题下，拉宽后恢复同行", () => {
  const table = document.createElement("dl");
  table.style.columnGap = "12px";
  const row = document.createElement("div");
  const title = document.createElement("dt");
  const track = document.createElement("div");
  track.className = "insp-rate";
  row.append(title, track);
  table.append(row);
  let width = 240;
  row.getBoundingClientRect = () => new DOMRect(0, 0, width, 36);
  title.getBoundingClientRect = () => new DOMRect(0, 0, 37, 36);
  track.getBoundingClientRect = () => new DOMRect(0, 0, track.style.inlineSize === "max-content" ? 214 : 72, 36);
  fitRatingLayout(row);
  expect(row.hasAttribute("data-stacked")).toBe(true);
  expect(track.style.inlineSize).toBe("");
  width = 180;
  fitRatingLayout(row);
  expect(row.hasAttribute("data-stacked")).toBe(false);
  width = 100;
  fitRatingLayout(row);
  expect(row.hasAttribute("data-stacked")).toBe(true);
  width = 280;
  fitRatingLayout(row);
  expect(row.hasAttribute("data-stacked")).toBe(false);
});
