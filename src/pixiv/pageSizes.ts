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
const BATCH_SETTLED = Symbol("batch settled");
const MAX_WORKS = 128;

type Measurement = {
  key: string;
  byPreview: Map<string, PageSize>;
  complete?: PageSize[];
  finished?: boolean;
  pending?: { result: Promise<PageSize[]>; join: (signal?: AbortSignal) => void };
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

/** 原图和查看器单独量出的预览各保留最近 256 张。 */
export function imageCache() {
  const images = new Map<string, PageSize>();
  return (key: string, size = images.get(key)) => {
    if (size) {
      images.delete(key);
      images.set(key, size);
      if (images.size > 256) images.delete(images.keys().next().value!);
    }
    return size;
  };
}

let viewed = imageCache();
export const previewKey = (id: string, preview: string) => JSON.stringify([id, preview]);

/** 查看器只查当前页，不在每次渲染序列化整件作品。 */
export function knownPreview(id: string, preview: string) {
  return measurements.get(id)?.byPreview.get(preview) ?? viewed(previewKey(id, preview));
}

type Probe = PromiseWithResolvers<PageSize | null> & {
  preview: string;
  wanted: Set<() => boolean>;
};
const pending = new Map<string, Probe>();
const queue = new Set<Probe>();
const urgent = new Set<Probe>();
let running = 0;

// 槽位跟随探测结果释放，超时后迟到的 Image 回调不能再次释放。查看器当前页优先于排队的托盘页。
function pump() {
  while (running < PARALLEL && queue.size) {
    const probe = (urgent.size ? urgent : queue).values().next().value!;
    urgent.delete(probe);
    queue.delete(probe);
    const src = pixivImageSrc(probe.preview);
    if (!src || ![...probe.wanted].some((wanted) => wanted())) {
      probe.resolve(null);
      continue;
    }
    running++;
    const controller = new AbortController();
    const timer = window.setTimeout(() => probe.resolve(null), MEASURE_MS);
    void probe.promise.then(() => {
      window.clearTimeout(timer);
      controller.abort();
      running--;
      pump();
    });
    void loadImageSize(src, controller.signal)
      // 忽略失败：这次按封面比例排，重开时只补测缺页。
      .catch(() => null)
      .then((size) => probe.resolve(size && size.width > 0 && size.height > 0 ? size : null));
  }
}

export async function measurePreview(id: string, preview: string, signal: AbortSignal, batch = false) {
  if (signal.aborted) return null;
  const wanted = () => !signal.aborted;
  const key = previewKey(id, preview);
  let probe = pending.get(key);
  if (!probe) {
    probe = { ...Promise.withResolvers<PageSize | null>(), preview, wanted: new Set() };
    pending.set(key, probe);
    queue.add(probe);
  }
  probe.wanted.add(wanted);
  if (!batch && queue.has(probe)) urgent.add(probe);
  const release = () => {
    probe.wanted.delete(wanted);
    if (probe.wanted.size || pending.get(key) !== probe) return;
    pending.delete(key);
    urgent.delete(probe);
    // Only a manual dismissal can reuse an in-flight result from this turn.
    if (queue.delete(probe) || signal.reason === BATCH_SETTLED) probe.resolve(null);
    else if (signal.aborted) window.setTimeout(probe.resolve, 0, null);
  };
  signal.addEventListener("abort", release, { once: true });
  if (!batch) pump();
  const size = await probe.promise;
  signal.removeEventListener("abort", release);
  release();
  if (!batch && size && wanted()) viewed(key, size);
  return size;
}

/** 同一件共享测量。最后一位离开时释放探测，已量好的页仍可复用。 */
export function measurePageSizes(work: PixivWork, signal?: AbortSignal): Promise<PageSize[]> {
  if (signal?.aborted) return Promise.resolve(work.pages.map(() => cover(work)));
  const key = pageSizeKey(work);
  const previous = measurements.get(work.id);
  if (previous?.key === key) {
    if (previous.complete) return Promise.resolve(previous.complete);
    if (previous.pending) {
      previous.pending.join(signal);
      return previous.pending.result;
    }
  }
  const previews = work.pages.slice(1).map((page) => page.preview);
  const byPreview = new Map<string, PageSize>();
  const consumers = new Set<AbortSignal | undefined>();
  const controller = new AbortController();
  const deadline = Promise.withResolvers<void>();
  const join = (consumer?: AbortSignal) => {
    if (consumers.has(consumer)) return;
    consumers.add(consumer);
    consumer?.addEventListener(
      "abort",
      () => {
        consumers.delete(consumer);
        if (consumers.size) return;
        entry.pending = undefined;
        controller.abort();
      },
      { once: true, signal: controller.signal },
    );
  };
  const entry: Measurement = { key, byPreview };
  join(signal);
  measurements.delete(work.id);
  measurements.set(work.id, entry);
  if (measurements.size > MAX_WORKS) measurements.delete(measurements.keys().next().value!);

  let settled = false;
  const jobs = [...new Set(previews)].map(async (preview) => {
    const known = previous?.byPreview.get(preview) ?? viewed(previewKey(work.id, preview));
    const size = known ?? (await measurePreview(work.id, preview, controller.signal, true));
    if (size && !settled) byPreview.set(preview, size);
  });
  const first = cover(work);
  const budget = (previous?.key === key && previous.finished) || byPreview.size > 0 ? RETRY_MS : MEASURE_MS;
  const timer = window.setTimeout(deadline.resolve, budget);
  const result = Promise.race([Promise.all(jobs), deadline.promise]).then(() => {
    window.clearTimeout(timer);
    settled = true;
    entry.finished = !controller.signal.aborted;
    controller.abort(BATCH_SETTLED);
    consumers.clear();
    entry.pending = undefined;
    const sizes = [first, ...previews.map((preview) => byPreview.get(preview) ?? first)];
    if (previews.every((preview) => byPreview.has(preview))) entry.complete = sizes;
    return sizes;
  });
  // 先挂批次截止时间，再发首轮，避免同一时刻单页超时又派发下一轮。
  entry.pending = { result, join };
  pump();
  return result;
}

/** 单测之间清掉量好的尺寸。 */
export function forgetPageSizes() {
  measurements.clear();
  viewed = imageCache();
}
