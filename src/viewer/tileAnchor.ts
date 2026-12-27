// 查看器开合的起落点：一格缩略图此刻在哪、长什么样（#1103）。
import { visibleWallItem } from "../wall/core";

export type FlightRect = { x: number; y: number; width: number; height: number };

/** 一格缩略图此刻的样子：飞出从这里起飞，飞回落到这里。 */
export type TileAnchor = {
  /** 这一格的元素：飞行期间查看器层给它挂 `data-flying`，让飞行元素代替它。 */
  el: HTMLElement;
  /** 窗口坐标。 */
  rect: FlightRect;
  /** 这一格显示着的缩略图地址；一摞取封面那张，不取下面的纸。 */
  thumbUrl: string;
  /** 缩略图此刻是遮着的样子（安全模式下的成人内容）：飞行元素同样遮着。 */
  veiled: boolean;
  radius: string;
};

/** 给一个格子 id，回答它此刻的样子；不在视口里、不在墙上或正在离开时回答 null，查看器改为淡入淡出。 */
export type LocateTile = (id: string) => TileAnchor | null;

// 墙卡、一摞的封面（#418）、MediaCardFrame 的内容层。纸上的页可能是遮着的成人内容，所以不取任意 img。
const THUMB = ":scope > img, :scope > .stack-cover > img, :scope > .k-media-card-content > img";

const geometry = new Set([
  "transform",
  "translate",
  "scale",
  "rotate",
  "left",
  "top",
  "right",
  "bottom",
  "width",
  "height",
]);

function moving(el: HTMLElement) {
  return el
    .getAnimations()
    .some(
      ({ playState, pending, effect }) =>
        (pending || playState === "running") &&
        effect instanceof KeyframeEffect &&
        effect.getKeyframes().some((frame) => Object.keys(frame).some((key) => geometry.has(key))),
    );
}

export function tileAnchor(el: HTMLElement, rect: DOMRect | FlightRect): TileAnchor | null {
  if (moving(el)) return null;
  const img = el.querySelector<HTMLImageElement>(THUMB);
  // Both walls inset the cover inside a stack. The artwork itself is centred with object-fit: contain.
  const cover = el.classList.contains("is-stack") ? img?.parentElement : null;
  if (cover && moving(cover)) return null;
  const box = cover?.getBoundingClientRect() ?? rect;
  const veiled = el.dataset.veiled === "true";
  let { width, height } = box;
  if (!veiled) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return null;
    const fit = Math.min(width / img.naturalWidth, height / img.naturalHeight);
    width = img.naturalWidth * fit;
    height = img.naturalHeight * fit;
  }
  return {
    el,
    rect: { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height },
    thumbUrl: img?.currentSrc || img?.getAttribute("src") || "",
    veiled,
    radius: getComputedStyle(cover ?? el).borderRadius || "0px",
  };
}

/**
 * 建在共用墙（`wall/core`）上的页面的格子位置：按 `data-wall-item` 找格子，至少一部分在墙的视口里才算。
 * 交给封印或释放的影子（正在离开、正在到达）的格子不算。
 */
export function wallTiles(root: () => ParentNode | null | undefined): LocateTile {
  return (id) => {
    const found = visibleWallItem(root(), id);
    if (!found || found.el.dataset.leaving === "true" || found.el.classList.contains("is-arriving")) return null;
    const anchor = tileAnchor(found.el, found.rect);
    if (!anchor) return null;
    const { x, y, width, height } = anchor.rect;
    return width > 0 && height > 0 && [x, y, width, height].every(Number.isFinite) ? anchor : null;
  };
}
