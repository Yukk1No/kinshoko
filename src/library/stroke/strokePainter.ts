import type { Scene } from "./scene";

/** 记住最近画过的这么多幅。一幅在 2 倍屏上约 0.2 MB，记满是十几 MB。 */
export const KEPT = 64;
const kept = new Map<string, ImageBitmap>();

/** 画好了给位图，画不成给 null。位图归缓存管：当场画进画布，不要留着。 */
type Done = (bitmap: ImageBitmap | null) => void;
type Order = { key: string; scene: Scene; done: Done };

/** 等着画的，排在前面的先画。后台线程手里最多一幅，所以换了图，上一张还没开始的可以撤掉。 */
let waiting: Order[] = [];
let drawing: string | null = null;
let worker: Worker | null = null;

const keyOf = (scene: Scene) => JSON.stringify(scene);

function recall(key: string) {
  const bitmap = kept.get(key);
  if (bitmap) {
    // 用过的挪到最后，先丢最久没用的。
    kept.delete(key);
    kept.set(key, bitmap);
  }
  return bitmap;
}

function keep(key: string, bitmap: ImageBitmap) {
  kept.set(key, bitmap);
  if (kept.size <= KEPT) return;
  const [oldest, stale] = kept.entries().next().value!;
  kept.delete(oldest);
  stale.close();
}

/** 手里这幅有了结果：告诉还在等它的，再画下一幅。没有人等了，画好的也按它自己的键记着，不会画到别处。 */
function settle(bitmap: ImageBitmap | null) {
  const key = drawing!;
  drawing = null;
  if (bitmap) keep(key, bitmap);
  const asked = waiting.filter((order) => order.key === key);
  waiting = waiting.filter((order) => order.key !== key);
  for (const { done } of asked) done(bitmap);
  next();
}

function startWorker() {
  const started = new Worker(new URL("./stroke.worker.ts", import.meta.url), { type: "module" });
  started.onmessage = ({ data }: MessageEvent<ImageBitmap>) => settle(data);
  // 线程起不来或画的时候出错：这一幅算画不成，下一幅换一个新线程。
  started.onerror = () => {
    started.terminate();
    worker = null;
    settle(null);
  };
  return started;
}

function next() {
  if (drawing !== null || waiting.length === 0) return;
  const [{ key, scene }] = waiting;
  drawing = key;
  worker ??= startWorker();
  worker.postMessage(scene);
}

/**
 * 要一幅。画过的当场给；没画过的交给后台线程，`urgent` 的插到最前面。
 * 返回撤销：撤掉以后不再通知，还没开始画的也不画了。
 */
export function orderStroke(scene: Scene, urgent: boolean, done: Done): () => void {
  const key = keyOf(scene);
  const ready = recall(key);
  if (ready) {
    done(ready);
    return () => {};
  }
  const order = { key, scene, done };
  if (urgent) waiting.unshift(order);
  else waiting.push(order);
  next();
  return () => {
    waiting = waiting.filter((one) => one !== order);
  };
}
