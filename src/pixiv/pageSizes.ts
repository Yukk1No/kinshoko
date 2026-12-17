import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { loadImageSize } from "./imageSize";

/** 一页的像素尺寸（只用它的比例排托盘）。 */
export type PageSize = { width: number; height: number };

/** 量一件作品最多等多久；到时还没量出的页按第一页的比例排。页很多的漫画也不会让张数按钮一直转圈。 */
const MEASURE_MS = 4000;
/** 同时读几张预览图。 */
const PARALLEL = 6;

/** 每件作品只留最近请求的一份，正在量或已经量好。 */
const measurements = new Map<string, { key: string; value: PageSize[] | Promise<PageSize[]> }>();

function cover(work: PixivWork): PageSize {
  return { width: Math.max(1, work.width), height: Math.max(1, work.height) };
}

/** 第一页用作品给的尺寸，后续页按顺序读预览图；标题、已收状态等不影响测量。 */
export function pageSizeKey(work: PixivWork): string {
  return JSON.stringify([cover(work), ...work.pages.slice(1).map((page) => page.preview)]);
}

/**
 * 已经量好的各页尺寸（#734）。pixiv 只给第一页的尺寸，其余各页要读预览图才知道；没量过时为 null。
 */
export function knownPageSizes(work: PixivWork): PageSize[] | null {
  const entry = measurements.get(work.id);
  return entry && Array.isArray(entry.value) && entry.key === pageSizeKey(work) ? entry.value : null;
}

/**
 * 量出作品各页的尺寸：第一页用 pixiv 给的尺寸，其余读预览图的像素大小。托盘按这些尺寸一次排好，打开后不再改。
 * 读不出的页、整件作品量了 4 秒还没量到的页按第一页的比例排；这样的结果不记下，下次打开托盘时再量。
 */
export function measurePageSizes(work: PixivWork): Promise<PageSize[]> {
  const key = pageSizeKey(work);
  const entry = measurements.get(work.id);
  if (entry?.key === key) return Promise.resolve(entry.value);
  const job = measure(work)
    .then(({ sizes, complete }) => {
      // 旧请求只答复自己的调用方，不覆盖也不清除后来开始的测量。
      if (complete && measurements.get(work.id)?.value === job) measurements.set(work.id, { key, value: sizes });
      return sizes;
    })
    .finally(() => {
      if (measurements.get(work.id)?.value === job) measurements.delete(work.id);
    });
  measurements.set(work.id, { key, value: job });
  return job;
}

async function measure(work: PixivWork) {
  const first = cover(work);
  const sizes: (PageSize | null)[] = work.pages.map((_, page) => (page === 0 ? first : null));
  let next = 1;
  let late = false;
  const worker = async () => {
    while (!late && next < work.pages.length) {
      const page = next++;
      const src = pixivImageSrc(work.pages[page].preview);
      // 忽略失败：读不出的页按第一页的比例排。
      const size = src ? await loadImageSize(src).catch(() => null) : null;
      if (!late) sizes[page] = size && size.width > 0 && size.height > 0 ? size : null;
    }
  };
  const workers = Promise.all(Array.from({ length: Math.min(PARALLEL, work.pages.length - 1) }, worker));
  let timer = 0;
  const deadline = new Promise<void>((done) => {
    timer = window.setTimeout(() => {
      late = true;
      done();
    }, MEASURE_MS);
  });
  await Promise.race([workers, deadline]);
  clearTimeout(timer);
  return { sizes: sizes.map((size) => size ?? first), complete: sizes.every((size) => size !== null) };
}

/** 单测之间清掉量好的尺寸。 */
export function forgetPageSizes() {
  measurements.clear();
}
