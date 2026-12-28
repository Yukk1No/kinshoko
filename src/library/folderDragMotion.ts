// 文件夹拖动后的落定动画：移动提交后，让各行从刚才在屏幕上的位置弹到新位置。
import { animateSafe, afterMotion } from "../ui/motion";
import { reducedNow } from "../ui/reducedMotion";
import { readRows } from "./folderDragRows";

/** 弹簧曲线，写成 CSS 的 linear()。damping 越小回弹越多：0.78 几乎不过冲，0.6 是一个小的“啵”。 */
export function spring(damping: number) {
  const decay = 5.3; // 到终点时余量 0.5%
  const wd = (decay / damping) * Math.sqrt(1 - damping * damping);
  const points = Array.from({ length: 33 }, (_, i) => {
    const t = i / 32;
    return (1 - Math.exp(-decay * t) * (Math.cos(wd * t) + (decay / wd) * Math.sin(wd * t))).toFixed(4);
  });
  points[32] = "1";
  return `linear(${points.join(", ")})`;
}
export const SETTLE = spring(0.78);
export const SETTLE_MS = 280; // 行让开、合上、弹回
const LAND = spring(0.7);
const LAND_MS = 360; // 松手后落到新位置

export type Place = { top: number; left: number; scale: number };

/**
 * 跑一次移动，再让每一行从移动前在屏幕上的位置（from，按文件夹 id）弹到新位置；移动后焦点落在挪过去的文件夹上。
 * cleanup 在目录重画之后、量新位置之前调用：拖动留下的 transform 在这时拿掉。
 */
export async function moveAndSettle(
  nav: Element,
  folderId: string,
  run: () => Promise<unknown>,
  from: Map<string, Place>,
  cleanup: () => void = () => {},
) {
  // 等目录按新的顺序重画：挪动一答应，读屏的那一句、张数就会先变，放进折起的文件夹时它也先展开、多出几行，
  // 那些都不算；挪的那一行自己换了上级、层级或在同级里的位置才算。
  const before = placeOf(nav, folderId);
  const { promise: changed, resolve } = Promise.withResolvers<void>();
  const observer = new MutationObserver(() => {
    if (placeOf(nav, folderId) !== before) finish();
  });
  const finish = afterMotion(800, () => {
    observer.disconnect();
    resolve();
  });
  observer.observe(nav, { childList: true, subtree: true, attributeFilter: ["data-depth", "data-parent-folder"] });
  try {
    await run();
  } catch {
    // 忽略失败：移动命令的调用方已提示错误，这里只清理拖动现场。
    finish();
    cleanup();
    return;
  }
  await changed;
  // 放进刚展开的文件夹时，子文件夹那一块要再画一帧才出来。
  await new Promise((done) => requestAnimationFrame(done));
  cleanup();
  const rows = reducedNow() ? [] : readRows(nav);
  const at = rows.findIndex((row) => row.id === folderId);
  const button =
    rows[at]?.button ?? folderButtons(nav).find((el) => el.dataset.folderId === folderId && !el.closest("[inert]"));
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ block: "nearest" });
  if (at < 0) return;
  for (const [index, row] of rows.entries()) {
    const was = from.get(row.id);
    if (!was) continue;
    const dx = was.left - row.left;
    const dy = was.top - row.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && was.scale === 1) continue;
    // 离落点越远的行越晚出发，像水波一样散出去。
    const mine = row.id === folderId;
    const delay = Math.min(Math.abs(index - at), 8) * 16;
    const start = `translate(${dx}px, ${dy}px) scale(${was.scale})`;
    // Let the effect own the stacking order, including on interruption.
    const frames = [start, "none"].map((transform) => (mine ? { transform, zIndex: 2 } : { transform }));
    animateSafe(row.el, frames, { duration: LAND_MS, easing: LAND, delay, fill: "backwards" });
  }
}

const folderButtons = (nav: Element) => [...nav.querySelectorAll<HTMLButtonElement>("button[data-folder-id]")];

/** 只比较同级顺序，不量屏幕，也不为每次目录变化构造整组兄弟。 */
function placeOf(nav: Element, folderId: string) {
  const rows = folderButtons(nav);
  const me = rows.find((b) => b.dataset.folderId === folderId);
  if (!me) return;
  const { depth = "", parentFolder = "" } = me.dataset;
  let index = 0;
  for (const row of rows) {
    if (row === me) break;
    if ((row.dataset.depth ?? "") === depth && (row.dataset.parentFolder ?? "") === parentFolder) index++;
  }
  return `${parentFolder}/${depth}/${index}`;
}

/** 各行此刻在屏幕上的位置，给 {@link moveAndSettle} 用。 */
export function placesNow(nav: Element): Map<string, Place> {
  if (reducedNow()) return new Map();
  return new Map(readRows(nav).map((row) => [row.id, { top: row.top, left: row.left, scale: 1 }]));
}
