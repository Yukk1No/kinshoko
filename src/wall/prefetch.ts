// 图片墙的挂载范围与缩略图预取（#102 故事17，#109）。

export { MOUNT_CHUNK, mountWindow, prefetchOrder, type MountWindow } from "./core/mountWindow";

/** 浏览器里预取一张缩略图：异步解码，不在主线程同步解码。 */
export function decodeThumbnail(url: string): Promise<unknown> {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  return image.decode();
}

/**
 * 预取队列：同时最多 concurrency 张；want() 用新的有序清单替换还没开始的请求；
 * 记得最近取过的 remember 个地址，不重复取。
 */
export function createPrefetcher(
  o: { load?: (url: string) => Promise<unknown>; concurrency?: number; remember?: number } = {},
) {
  const load = o.load ?? decodeThumbnail;
  const concurrency = o.concurrency ?? 4;
  const remember = o.remember ?? 1500;
  const done = new Set<string>();
  const running = new Set<string>();
  let queue: string[] = [];
  let disposed = false;
  let pausedWhile: (() => boolean) | null = null;
  const pump = () => {
    if (pausedWhile?.()) return;
    while (!disposed && running.size < concurrency && queue.length) {
      const url = queue.shift()!;
      if (done.has(url) || running.has(url)) continue;
      running.add(url);
      const settle = () => {
        running.delete(url);
        done.add(url);
        if (done.size > remember) done.delete(done.values().next().value!);
        pump();
      };
      load(url).then(settle, settle);
    }
  };
  return {
    pauseWhile(active: () => boolean) {
      pausedWhile = active;
      return () => {
        if (pausedWhile !== active) return;
        pausedWhile = null;
        pump();
      };
    },
    want(urls: readonly string[]) {
      if (disposed) return;
      queue = urls.filter((url) => !done.has(url) && !running.has(url));
      pump();
    },
    dispose() {
      disposed = true;
      queue = [];
    },
  };
}
