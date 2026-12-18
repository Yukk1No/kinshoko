/**
 * 自绘滚动条的换算（design/ui-system/scroll-area.md）。只算数，不碰 DOM：
 * `client` 是视口高（clientHeight），`content` 是内容高（scrollHeight），`track` 是轨道长。
 */

/** 滑块最长占轨道的比例：内容只比视口高一点时，滑块不至于像一整块。 */
export const THUMB_CAP = 0.4;
/** 滑块最短的长度（px）。 */
export const THUMB_FLOOR = 32;
/** 点轨道一次翻过视口的比例。 */
export const PAGE_SHARE = 0.9;
/** 长度缓动的速率：每帧 len += (target − len) × (1 − e^(−RATE·dt))。 */
const EASE_RATE = 14;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

type Box = { client: number; content: number; track: number };

/** 滑块长度：看得见的比例乘以轨道，最长 40%、最短 32 px，不超过轨道；不溢出时为 0。 */
export function thumbLength({ client, content, track }: Box): number {
  if (content <= client || track <= 0) return 0;
  const share = (client / content) * track;
  return Math.min(track, Math.max(THUMB_FLOOR, Math.min(share, track * THUMB_CAP)));
}

/** 滑块离轨道顶端的距离。 */
export function thumbOffset({ scroll, client, content, track, length }: Box & { scroll: number; length: number }) {
  const range = content - client;
  if (range <= 0) return 0;
  return (track - length) * clamp(scroll / range, 0, 1);
}

/** 从 `from` 开始拖动滑块 `delta` px 后的滚动位置。 */
export function scrollForDrag({
  from,
  delta,
  client,
  content,
  track,
  length,
}: Box & { from: number; delta: number; length: number }) {
  const range = content - client;
  const room = track - length;
  if (range <= 0 || room <= 0) return clamp(from, 0, Math.max(range, 0));
  return clamp(from + (delta * range) / room, 0, range);
}

/** 点轨道翻一页后的滚动位置：`direction` 1 向下、−1 向上。 */
export function pageTarget({
  scroll,
  client,
  content,
  direction,
}: {
  scroll: number;
  client: number;
  content: number;
  direction: 1 | -1;
}) {
  return clamp(scroll + direction * client * PAGE_SHARE, 0, Math.max(content - client, 0));
}

/** 长度向目标缓动一帧（`dt` 秒）；差不到半像素就到位。 */
export function easeLength(length: number, target: number, dt: number) {
  const next = length + (target - length) * (1 - Math.exp(-EASE_RATE * dt));
  return Math.abs(target - next) < 0.5 ? target : next;
}
