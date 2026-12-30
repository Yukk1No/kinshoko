import { intersects } from "../core/motion";
import { clamp, parseBorderRadius, parseCornerExponent, traceCornerPath } from "./geometry";
import { MAX_EXIT_GHOSTS, type CardSnapshot, type ExitTheme, type NeighborCandidate } from "./types";

type Picture = { img: HTMLImageElement | null; placeholderUrl: string | null };
type Paint = Omit<CardSnapshot, "id" | "x" | "y" | "canvas" | "badges"> &
  Picture & { cardCss: string; veilCss: string };
export type Source = Omit<CardSnapshot, "canvas"> & Paint & { shape: string };

export function renderCardSnapshotCanvas(p: Paint) {
  const { width, height, img, veiled, placeholderUrl } = p;
  const dpr = clamp(window.devicePixelRatio, 2, 3);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.scale(dpr, dpr);
  traceCornerPath(ctx, 0, 0, width, height, p.radius, p.cornerExponent);
  ctx.clip();
  ctx.fillStyle = p.cardCss;
  ctx.fillRect(0, 0, width, height);

  const ready = img?.complete && img.naturalWidth && img.naturalHeight;
  const source = ready ? img : !veiled && placeholderUrl ? Object.assign(new Image(), { src: placeholderUrl }) : null;
  if (source?.complete && source.naturalWidth) {
    const scale = Math.min(width / source.naturalWidth, height / source.naturalHeight);
    const w = ready ? source.naturalWidth * scale : width * 1.15;
    const h = ready ? source.naturalHeight * scale : height * 1.15;
    try {
      // Canvas filters use backing pixels even after scale().
      if (veiled || !ready) ctx.filter = `blur(${(veiled ? 14 : 12) * dpr}px)`;
      ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
    } catch {
      // 忽略失败：缩略图受限或解码失败时保留不透明底色，仍按需叠加安全遮罩。
    }
    ctx.filter = "none";
  }
  if (veiled) {
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = p.veilCss;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}

const focusable = "a[href],area[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable]";
function badges(nodes: HTMLElement[], host: DOMRect, offset: number) {
  return nodes.flatMap((node) => {
    const cs = getComputedStyle(node);
    if (cs.visibility === "hidden" || parseFloat(cs.opacity) <= 0.01) return [];
    const { left, top, width, height } = node.getBoundingClientRect();
    if (!width || !height) return [];
    const clone = node.cloneNode(true) as HTMLElement;
    clone.classList.add("wall-exit-badge");
    // Preserve container-query visibility outside the original card.
    [...node.children].forEach((child, i) => {
      if (getComputedStyle(child).display === "none") (clone.children[i] as HTMLElement).style.display = "none";
    });
    clone.ariaHidden = "true";
    for (const el of [clone, ...clone.querySelectorAll<HTMLElement>(focusable)]) el.tabIndex = -1;
    clone.style.cssText += `left:${left - host.left}px;top:${top - host.top + offset}px;width:${width}px;height:${height}px;margin:0;transform:none`;
    return [clone];
  });
}

// One mounted-window scan, preserving deletion order for the three Peel slots.
type View = { host: DOMRect; theme: ExitTheme; offset: number };
export function readWall(scroller: HTMLElement, ids: readonly string[], { host, theme, offset }: View) {
  const view = scroller.getBoundingClientRect();
  const relative = ({ left, top, width, height }: DOMRect) => ({
    x: left - host.left,
    y: top - host.top,
    width,
    height,
  });
  const nodes = scroller.querySelectorAll<HTMLElement>("[data-wall-item], [data-wall-control]");
  const controls = Map.groupBy(nodes, (node) => node.dataset.wallControl);
  const items = new Map((controls.get(undefined) ?? []).map((el) => [el.dataset.wallItem!, el]));
  const cards: Source[] = [];
  for (const id of ids) {
    const el = items.get(id);
    items.delete(id);
    if (!el || cards.length === MAX_EXIT_GHOSTS) continue;
    const face = el.querySelector<HTMLElement>(":scope > .stack-cover") ?? el;
    const rect = face.getBoundingClientRect();
    if (!intersects(rect, view)) continue;
    const box = relative(rect);
    const cs = getComputedStyle(face);
    const shape = cs.getPropertyValue("corner-shape");
    const bg = cs.backgroundColor;
    const img = face.querySelector<HTMLImageElement>(":scope > img");
    const veiled = el.dataset.veiled === "true";
    const ready = veiled || (img?.complete && img.naturalWidth);
    const placeholder = ready ? null : face.querySelector<HTMLElement>(":scope > .card-placeholder");
    const paint = { img, shape, veiled, veilCss: theme.veilCss };
    cards.push({
      id,
      ...box,
      ...paint,
      radius: parseBorderRadius(cs.borderRadius, box.width, box.height),
      cornerExponent: parseCornerExponent(shape),
      cardCss: bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent" ? bg : theme.cardCss,
      placeholderUrl: placeholder?.style.backgroundImage.match(/url\(["']?(data:[^"')]+)["']?\)/)?.[1] ?? null,
      badges: badges(controls.get(id) ?? [], host, offset),
    });
  }
  function candidates() {
    const near: NeighborCandidate[] = [];
    for (const [id, el] of items) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < view.top - 120 || r.top > view.bottom + 120) continue;
      const { x, y, width, height } = relative(r);
      const cx = x + width / 2;
      const cy = y + height / 2;
      near.push({ id, el, cx, cy, prevLeft: el.style.left, prevTop: el.style.top });
    }
    return near;
  }
  return { cards, candidates };
}
