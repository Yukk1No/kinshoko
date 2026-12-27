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

it("60 页漫画只补测两张坏图，重开缩短等待，迟到的尺寸不改变已排好的托盘", async () => {
  vi.useFakeTimers();
  try {
    const pages = Array.from({ length: 60 }, (_, sourcePage) => ({
      ...cover,
      sourcePage,
      preview: `${cover.preview}?p=${sourcePage}`,
    }));
    const item = work("5", { pageCount: pages.length, pages });
    read.mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce(null).mockResolvedValue(size);
    const first = await measurePageSizes(item);
    expect(read).toHaveBeenCalledTimes(59);
    expect(first[1]).toEqual(first[0]);
    expect(first[59]).toEqual(size);
    expect(knownPageSizes(item)).toBeNull();

    const late = Promise.withResolvers<PageSize>();
    read.mockClear().mockResolvedValueOnce(size).mockReturnValueOnce(late.promise);
    const retry = measurePageSizes(item);
    expect(read).toHaveBeenCalledTimes(2);
    const start = Date.now();
    await vi.runAllTimersAsync();
    const second = await retry;
    expect(Date.now() - start).toBeLessThanOrEqual(1000);
    expect(second[1]).toEqual(size);
    expect(second[2]).toEqual(second[0]);
    expect(second[59]).toEqual(size);
    late.resolve({ width: 20, height: 30 });
    await late.promise;
    expect(second[2]).toEqual(second[0]);
    expect(knownPageSizes(item)).toBeNull();

    await measurePageSizes(item);
    expect(read).toHaveBeenCalledTimes(3);
    expect(knownPageSizes(item)?.[2]).toEqual(size);
  } finally {
    vi.useRealTimers();
  }
});

it("同作换序仍按预览地址复用，换图只测新地址，不跨作品借用", async () => {
  const a = stack("?a").pages[1];
  const b = stack("?b").pages[1];
  const c = stack("?c").pages[1];
  const item = work("5", { pageCount: 3, pages: [cover, a, b] });
  const tall = { width: 300, height: 900 };
  read.mockResolvedValueOnce(tall).mockResolvedValue(size);
  await measurePageSizes(item);
  const changed = { ...item, pages: [cover, c, a] };
  expect((await measurePageSizes(changed)).slice(1)).toEqual([size, tall]);
  expect(read).toHaveBeenCalledTimes(3);
  await measurePageSizes({ ...changed, id: "6" });
  expect(read).toHaveBeenCalledTimes(5);
});

it("缓存淘汰较早的作品，完整与部分成功的记录都受限", async () => {
  const item = stack("?a");
  read.mockResolvedValue(size);
  await measurePageSizes(item);
  const partial = { ...item, pageCount: 3, pages: [...item.pages, stack("?b").pages[1]] };
  for (let i = 0; i < 128; i++) {
    read.mockResolvedValueOnce(size).mockResolvedValueOnce(null);
    await measurePageSizes({ ...partial, id: `other-${i}` });
  }
  expect(knownPageSizes(item)).toBeNull();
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
    const start = Date.now();
    const first = measurePageSizes(item);
    await vi.runAllTimersAsync();
    expect(Date.now() - start).toBe(4000);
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
