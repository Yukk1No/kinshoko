import { mockConvertFileSrc } from "@tauri-apps/api/mocks";
import { beforeEach, expect, it, vi } from "vitest";
import { loadImageSize } from "./imageSize";
import { forgetPageSizes, knownPageSizes, measurePageSizes, type PageSize } from "./pageSizes";
import { work } from "./PixivHome.fixtures";

vi.mock("./imageSize", () => ({ loadImageSize: vi.fn() }));
const read = vi.mocked(loadImageSize);
const size = { width: 800, height: 600 };
const cover = work("5").pages[0];
const stack = (preview: string) =>
  work("5", { pageCount: 2, pages: [cover, { ...cover, sourcePage: 1, preview: cover.preview + preview }] });

beforeEach(() => {
  mockConvertFileSrc("windows");
  forgetPageSizes();
  read.mockReset();
});

it("同一份预览只量一次，换了预览就单独量，先前的结果晚到不覆盖新尺寸", async () => {
  const slow = Promise.withResolvers<PageSize>();
  read.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(size);
  const first = measurePageSizes(stack("?a"));
  const same = measurePageSizes({ ...stack("?a"), title: "改名" });
  expect(read).toHaveBeenCalledTimes(1);
  const second = measurePageSizes(stack("?b"));
  expect(read).toHaveBeenCalledTimes(2);
  expect((await second)[1]).toEqual(size);
  const old = { width: 300, height: 400 };
  slow.resolve(old);
  expect((await first)[1]).toEqual(old);
  expect((await same)[1]).toEqual(old);
  expect(knownPageSizes(stack("?a"))).toBeNull();
  expect(knownPageSizes(stack("?b"))?.[1]).toEqual(size);
  expect(knownPageSizes({ ...stack("?b"), width: 123 })).toBeNull();
  expect(knownPageSizes({ ...stack("?b"), height: 456 })).toBeNull();
  await measurePageSizes({ ...stack("?b"), bookmarked: true });
  expect(read).toHaveBeenCalledTimes(2);
});

it("先前的失败不清掉还在量的新预览，失败时按封面排", async () => {
  const next = Promise.withResolvers<PageSize>();
  read.mockRejectedValueOnce(new Error("unavailable")).mockReturnValueOnce(next.promise);
  const first = measurePageSizes(stack("?a"));
  const second = measurePageSizes(stack("?b"));
  const fallback = await first;
  expect(fallback[1]).toEqual(fallback[0]);
  expect(knownPageSizes(stack("?a"))).toBeNull();
  const again = measurePageSizes(stack("?b"));
  next.resolve(size);
  expect((await second)[1]).toEqual(size);
  expect((await again)[1]).toEqual(size);
  expect(read).toHaveBeenCalledTimes(2);
});

it("量过的各页只认预览顺序与封面尺寸，不看原图地址、封面预览或标记", async () => {
  read.mockResolvedValue(size);
  const a = stack("?a").pages[1];
  const b = stack("?b").pages[1];
  const three = work("5", { pageCount: 3, pages: [cover, a, b] });
  await measurePageSizes(three);
  const updated = [{ ...cover, preview: "" }, { ...a, original: null }, b];
  await measurePageSizes({ ...three, pages: updated, followed: true });
  expect(read).toHaveBeenCalledTimes(2);
  expect(knownPageSizes({ ...three, pages: [cover, b, a] })).toBeNull();
});

it("超时的比例只用这一次，迟到的预览不能替换重试读到的尺寸", async () => {
  vi.useFakeTimers();
  try {
    const late = Promise.withResolvers<PageSize>();
    read.mockReturnValueOnce(late.promise).mockResolvedValueOnce(size);
    const item = stack("?a");
    const first = measurePageSizes(item);
    await vi.runAllTimersAsync();
    const fallback = await first;
    expect(fallback[1]).toEqual(fallback[0]);
    expect(knownPageSizes(item)).toBeNull();
    await measurePageSizes(item);
    late.resolve({ width: 20, height: 10 });
    await late.promise;
    expect(knownPageSizes(item)?.[1]).toEqual(size);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
