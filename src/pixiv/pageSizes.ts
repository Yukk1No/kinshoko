import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { loadImageSize } from "./imageSize";

/** 一页的像素尺寸（只用它的比例排托盘）。 */
export type PageSize = { width: number; height: number };

/** 等一页预览图的最长时间；过了就按第一页的比例排这一页。 */
const MEASURE_MS = 8000;
/** 同时读几张预览图。 */
const PARALLEL = 6;

const known = new Map<string, PageSize[]>();
const pending = new Map<string, Promise<PageSize[]>>();

function cover(work: PixivWork): PageSize {
  return { width: Math.max(1, work.width), height: Math.max(1, work.height) };
}

/**
 * 已经量好的各页尺寸（#734）。pixiv 只给第一页的尺寸，其余各页要读预览图才知道；没量过时为 null。
 */
export function knownPageSizes(work: PixivWork): PageSize[] | null {
  return known.get(work.id) ?? null;
}

/**
 * 量出作品各页的尺寸：第一页用 pixiv 给的尺寸，其余读预览图的像素大小。托盘按这些尺寸一次排好，打开后不再改。
 * 读不出或超时的页按第一页的比例排；这样的结果不记下，下次打开托盘时再量。
 */
export function measurePageSizes(work: PixivWork): Promise<PageSize[]> {
  const done = known.get(work.id);
  if (done) return Promise.resolve(done);
  const running = pending.get(work.id);
  if (running) return running;
  const job = measure(work).finally(() => pending.delete(work.id));
  pending.set(work.id, job);
  return job;
}

async function measure(work: PixivWork): Promise<PageSize[]> {
  const first = cover(work);
  const sizes: (PageSize | null)[] = work.pages.map((_, page) => (page === 0 ? first : null));
  let next = 1;
  const worker = async () => {
    while (next < work.pages.length) {
      const page = next++;
      const src = pixivImageSrc(work.pages[page].preview);
      sizes[page] = src ? await withTimeout(loadImageSize(src)) : null;
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, work.pages.length - 1) }, worker));
  const all = sizes.every((size) => size !== null);
  const result = sizes.map((size) => size ?? first);
  if (all) known.set(work.id, result);
  return result;
}

function withTimeout(size: Promise<PageSize | null>): Promise<PageSize | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), MEASURE_MS);
    size.then(
      (value) => {
        clearTimeout(timer);
        resolve(value && value.width > 0 && value.height > 0 ? value : null);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** 单测之间清掉量好的尺寸。 */
export function forgetPageSizes() {
  known.clear();
  pending.clear();
}
