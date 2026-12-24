// 切换安全模式时保留选择：已经画出来的图要当场收起，不等后端的回答。
import { expect, it } from "vitest";
import { render, waitFor } from "@testing-library/react";
import type { ContentRating } from "../bindings/ContentRating";
import type { ImageDetail } from "../bindings/ImageDetail";
import type { SelectionOverview } from "../bindings/SelectionOverview";
import { fakeBackend } from "../test/backend";
import { SelectionPanel } from "./SelectionPanel";

function detail(id: string, rating: ContentRating): ImageDetail {
  return {
    id,
    originalName: `${id}.png`,
    width: 10,
    height: 10,
    folders: [],
    note: { manual: null, sources: [] },
    deletedAt: null,
    collectedAt: 0,
    sourceLinks: [],
    versions: { previous: null, newer: [] },
    taggingFailure: null,
    rating: { imageId: id, suggested: null, manual: rating, effective: rating },
  };
}

const never = () => new Promise<never>(() => {});

function panel(ids: string[], safeMode: boolean) {
  return (
    <SelectionPanel
      libraryId="L1"
      selected={new Set(ids)}
      onClear={() => {}}
      reloadKey={0}
      onError={() => {}}
      safeMode={safeMode}
    />
  );
}

/** 选中一张时是尺寸与色卡，选中几张时是缩略图条。 */
const pictures = () => document.querySelectorAll(".insp-look, .insp-strip img").length;

/** 第一次读有回答，之后都不回答：看的是回答到之前的那一刻。 */
function backend(rating: ContentRating, overview: () => SelectionOverview | Promise<never>) {
  let reads = 0;
  fakeBackend.typed({
    image: ({ imageId }) => (reads++ === 0 ? detail(imageId, rating) : never()),
    catalog_image_tags: ({ imageId }) => ({ image: { imageId, tags: [], rejected: [] }, identities: [] }),
    selection_overview: overview,
  });
}

it("选中一张成人图时开安全模式：色卡当场收起", async () => {
  backend("explicit", never);
  const view = render(panel(["x"], false));
  await waitFor(() => expect(pictures()).toBeGreaterThan(0));
  view.rerender(panel(["x"], true));
  expect(pictures()).toBe(0);
});

it("选中一张普通图时开安全模式：色卡留着", async () => {
  backend("general", never);
  const view = render(panel(["a"], false));
  await waitFor(() => expect(pictures()).toBeGreaterThan(0));
  view.rerender(panel(["a"], true));
  expect(pictures()).toBeGreaterThan(0);
});

it("选中几张时开安全模式：有成人图，缩略图当场收起，张数还在", async () => {
  backend("general", () => ({ tags: [], folders: [], ratings: [{ rating: "explicit", count: 1 }] }));
  const view = render(panel(["a", "x"], false));
  await waitFor(() => expect(pictures()).toBe(2));
  await view.findByRole("combobox", { name: "内容分级" });
  view.rerender(panel(["a", "x"], true));
  expect(pictures()).toBe(0);
  expect(view.getByRole("heading", { level: 2, name: /2/ })).toBeTruthy();
});

it("还不知道分级就开安全模式：缩略图先收起；安全模式里新选的照常显示", async () => {
  backend("general", never);
  const view = render(panel(["a", "x"], false));
  expect(pictures()).toBe(2);
  view.rerender(panel(["a", "x"], true));
  expect(pictures()).toBe(0);
  view.rerender(panel(["a", "b"], true));
  expect(pictures()).toBe(2);
});
