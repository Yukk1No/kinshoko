import { intersects } from "../wall/core/motion";

export type FlightRect = { x: number; y: number; width: number; height: number };
export type TileAnchor = { el: HTMLElement; rect: FlightRect; thumbUrl: string; veiled: boolean; radius: string };
export type LocateTile = (id: string) => TileAnchor | null;

// 墙卡、一摞的封面（#418）、MediaCardFrame 的内容层。纸上的页可能是遮着的成人内容，所以不取任意 img。
const THUMB = ":scope > img, :scope > .stack-cover > img, :scope > .k-media-card-content > img";

const geometry = new Set("transform translate scale rotate left top right bottom width height".split(" "));
function moving(el: HTMLElement) {
  return el.getAnimations().some(({ playState, pending, effect }) => {
    if ((!pending && playState !== "running") || !(effect instanceof KeyframeEffect)) return false;
    return effect.getKeyframes().some((frame) => Object.keys(frame).some((key) => geometry.has(key)));
  });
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
  const x = box.x + (box.width - width) / 2;
  const y = box.y + (box.height - height) / 2;
  if (!(width > 0 && height > 0 && [x, y, width, height].every(Number.isFinite))) return null;
  const thumbUrl = img?.currentSrc || img?.getAttribute("src") || "";
  const radius = getComputedStyle(cover ?? el).borderRadius || "0px";
  return { el, rect: { x, y, width, height }, thumbUrl, veiled, radius };
}

// Index one mounted window, never its geometry. Recycled nodes can change identity without detaching.
export function wallTiles(root: () => ParentNode | null | undefined): LocateTile {
  const index = new Map<string, WeakRef<HTMLElement>>();
  return (id) => {
    const wall = root();
    if (!wall) return null;
    let el = index.get(id)?.deref();
    if (!el || el.dataset.wallItem !== id || !wall.contains(el)) {
      index.clear();
      for (const node of wall.querySelectorAll<HTMLElement>("[data-wall-item]")) {
        const key = node.dataset.wallItem!;
        if (!index.has(key)) index.set(key, new WeakRef(node));
      }
      el = index.get(id)?.deref();
    }
    if (!el || el.dataset.leaving === "true" || el.classList.contains("is-arriving")) return null;
    const view = el.closest("[data-wall-scroller]")?.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return view && intersects(rect, view) ? tileAnchor(el, rect) : null;
  };
}
