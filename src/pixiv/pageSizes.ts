import type { PixivWork } from "../bindings/PixivWork";
import { pixivImageSrc } from "../ipc/pixivBrowse";
import { loadImageSize } from "./imageSize";

/** 一页的像素尺寸（只用它的比例排托盘）。 */
export type PageSize = { width: number; height: number };

/** 量一件作品最多等多久；到时还没量出的页按第一页的比例排。页很多的漫画也不会让张数按钮一直转圈。 */
const MEASURE_MS = 4000;
/** 同时读几张预览图。 */
const PARALLEL = 6;

/** 同一份图集重开只短等缺页，避免坏图每次都耗尽首次测量预算。 */
const RETRY_MS = 500;
const MAX_WORKS = 128;

type Measurement = {
  key: string;
  byPreview: Map<string, PageSize>;
  complete?: PageSize[];
  pending?: Promise<PageSize[]>;
};

/** 每件作品只保留最近一次请求里的预览地址。旧任务只写自己的记录，不能覆盖新请求。 */
const measurements = new Map<string, Measurement>();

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
  return entry?.complete && entry.key === pageSizeKey(work) ? entry.complete : null;
}

/** 只缓存实测值。未量出的页在这次打开时借封面比例，下次仍能补测。 */
export function measurePageSizes(work: PixivWork): Promise<PageSize[]> {
  const key = pageSizeKey(work);
  const previous = measurements.get(work.id);
  if (previous?.key === key) {
    if (previous.complete) return Promise.resolve(previous.complete);
    if (previous.pending) return previous.pending;
  }

  const previews = work.pages.slice(1).map((page) => page.preview);
  const byPreview = new Map<string, PageSize>();
  const missing: string[] = [];
  for (const preview of new Set(previews)) {
    const size = previous?.byPreview.get(preview);
    if (size) byPreview.set(preview, size);
    else missing.push(preview);
  }

  const entry: Measurement = { key, byPreview };
  measurements.delete(work.id);
  measurements.set(work.id, entry);
  if (measurements.size > MAX_WORKS) measurements.delete(measurements.keys().next().value!);

  const first = cover(work);
  const budget = previous?.key === key || byPreview.size > 0 ? RETRY_MS : MEASURE_MS;
  entry.pending = measure(missing, byPreview, budget)
    .then(() => {
      const sizes = [first, ...previews.map((preview) => byPreview.get(preview) ?? first)];
      if (missing.every((preview) => byPreview.has(preview))) entry.complete = sizes;
      return sizes;
    })
    .finally(() => {
      entry.pending = undefined;
    });
  return entry.pending;
}

async function measure(missing: string[], byPreview: Map<string, PageSize>, budget: number) {
  if (!missing.length) return;
  let next = 0;
  let late = false;
  const worker = async () => {
    while (!late && next < missing.length) {
      const preview = missing[next++];
      const src = pixivImageSrc(preview);
      // 忽略失败：读不出的页按第一页的比例排。
      const size = src ? await loadImageSize(src).catch(() => null) : null;
      if (!late && size && size.width > 0 && size.height > 0) byPreview.set(preview, size);
    }
  };
  const workers = Promise.all(Array.from({ length: Math.min(PARALLEL, missing.length) }, worker));
  let timer = 0;
  const deadline = new Promise<void>((done) => {
    timer = window.setTimeout(() => {
      late = true;
      done();
    }, budget);
  });
  try {
    await Promise.race([workers, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/** 单测之间清掉量好的尺寸。 */
export function forgetPageSizes() {
  measurements.clear();
}
