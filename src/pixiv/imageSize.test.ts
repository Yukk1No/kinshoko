import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { work } from "./PixivCollect.fixtures";
import { forgetPageSizes, measurePageSizes } from "./pageSizes";

const images: HTMLImageElement[] = [];
beforeEach(() => {
  mockConvertFileSrc("windows");
  vi.useFakeTimers();
  vi.stubGlobal(
    "Image",
    class {
      constructor() {
        const image = document.createElement("img");
        images.push(image);
        return image;
      }
    },
  );
});
afterEach(async () => {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetPageSizes();
  images.length = 0;
});

function album(id: string) {
  return work(id, { pages: Array.from({ length: 8 }, (_, i) => work(id + i).pages[0]) });
}

it("detaches all timed-out images and lets the next batch use all six slots", async () => {
  const first = measurePageSizes(album("a"));
  expect(images).toHaveLength(6);
  await vi.advanceTimersByTimeAsync(4000);
  await first;
  for (const image of images) {
    expect(image.onload).toBeNull();
    expect(image.onerror).toBeNull();
    expect(image.hasAttribute("src")).toBe(false);
  }
  const next = measurePageSizes(album("b"));
  expect(images).toHaveLength(12);
  await vi.runAllTimersAsync();
  await next;
});

it("keeps a shared image until its final consumer leaves", async () => {
  const first = new AbortController();
  const last = new AbortController();
  const item = album("shared");
  const a = measurePageSizes(item, first.signal);
  const b = measurePageSizes(item, last.signal);
  first.abort();
  await vi.advanceTimersByTimeAsync(1);
  expect(images[0].onload).toBeTypeOf("function");
  last.abort();
  await vi.advanceTimersByTimeAsync(1);
  expect(images[0].onload).toBeNull();
  expect(images[0].onerror).toBeNull();
  await Promise.all([a, b]);
  expect(images).toHaveLength(6);
});

it("detaches unfinished retries by the shorter batch deadline", async () => {
  const item = album("retry");
  const first = measurePageSizes(item);
  await vi.runAllTimersAsync();
  await first;
  const retry = measurePageSizes(item);
  await vi.advanceTimersByTimeAsync(500);
  await retry;
  expect(images).toHaveLength(12);
  expect(images[6].onload).toBeNull();
  expect(images[6].onerror).toBeNull();
});
