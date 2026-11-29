import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { loadImageSize } from "./imageSize";

/** 一页的像素尺寸（只用它的比例排托盘）。 */
export type PageSize = { width: number; height: number };

/** 量一件作品最多等多久；到时还没量出的页按第一页的比例排。页很多的漫画也不会让张数按钮一直转圈。 */
const MEASURE_MS = 4000;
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
 * 读不出的页、整件作品量了 4 秒还没量到的页按第一页的比例排；这样的结果不记下，下次打开托盘时再量。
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
  const all = sizes.every((size) => size !== null);
  const result = sizes.map((size) => size ?? first);
  if (all) known.set(work.id, result);
  return result;
}

/** 单测之间清掉量好的尺寸。 */
export function forgetPageSizes() {
  known.clear();
  pending.clear();
}
