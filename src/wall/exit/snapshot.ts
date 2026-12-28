import { intersects } from "../core/motion";
// 卸载前同步采集可见卡片与角标快照，按 2x / DPR 绘制离屏 2D 画布（含精确圆角与安全模式遮蔽）。
import { parseBorderRadius, parseCornerExponent, traceCornerPath } from "./geometry";
import {
  MAX_EXIT_GHOSTS,
  type BadgeSnapshot,
  type CardSnapshot,
  type ExitTheme,
  type NeighborCandidate,
} from "./types";

const FOCUSABLE_SELECTOR =
  "a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]";

/** 计算 `object-fit: contain` 在目标盒内的精确绘制矩形。 */
function containRect(img: HTMLImageElement, width: number, height: number) {
  const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

/** 采集一张卡片角上看得见的标记（`.card-count` / `.card-sources` / `.card-check`）。 */
function captureCardBadges(nodes: HTMLElement[], hostRect: DOMRect): BadgeSnapshot[] {
  const badges: BadgeSnapshot[] = [];
  for (const node of nodes) {
    const cs = getComputedStyle(node);
    if (cs.visibility === "hidden" || Number.parseFloat(cs.opacity) <= 0.01) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const clone = node.cloneNode(true) as HTMLElement;
    clone.classList.add("wall-exit-badge");
    // 封面小时收起的图标或文字靠尺寸容器藏着，离场层里没有这个容器：照现在的样子去掉。
    [...node.children].forEach((child, i) => {
      if (getComputedStyle(child).display === "none") (clone.children[i] as HTMLElement).style.display = "none";
    });
    clone.setAttribute("aria-hidden", "true");
    // 克隆角标仍为原生 button 等可聚焦节点，必须显式移出键盘 Tab 顺序。
    clone.tabIndex = -1;
    for (const focusable of clone.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
      focusable.tabIndex = -1;
    }
    const x = rect.left - hostRect.left;
    const y = rect.top - hostRect.top;
    const { width, height } = rect;
    clone.style.cssText += `left:${x}px;top:${y}px;width:${width}px;height:${height}px;margin:0;transform:none`;
    badges.push({ clone, x, y, width, height, baseTransform: "none" });
  }
  return badges;
}

/**
 * 将卡片真实画面按 `max(2, devicePixelRatio)` 绘到离屏 2D 画布：
 * - 首帧严格遵循真实卡片尺寸、精确圆角（含 `superellipse`）与 `--card` 底色；
 * - 安全模式被遮蔽卡片（`data-veiled="true"`）必须先施加 14px 模糊再叠加 92% `--veil`，绝不露出原图；
 * - 缩略图尚未解码完成或 `drawImage` 异常时安全保留 `--card` 底色（非遮蔽态尽量回退占位图），绝不抛错。
 */
type Paint = Pick<CardSnapshot, "width" | "height" | "radius" | "cornerExponent" | "veiled"> & {
  cardCss: string;
  veilCss: string;
  img: HTMLImageElement | null;
  placeholderUrl: string | null;
};

export function renderCardSnapshotCanvas(paint: Paint): HTMLCanvasElement {
  const { width, height, radius, cornerExponent, cardCss, veilCss, img, veiled, placeholderUrl } = paint;
  const dpr = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.save();
  ctx.scale(dpr, dpr);
  traceCornerPath(ctx, 0, 0, width, height, radius, cornerExponent);
  ctx.clip();

  // 卡片中性灰底色（`--card`）
  ctx.fillStyle = cardCss;
  ctx.fillRect(0, 0, width, height);

  const ready = img && img.complete && img.naturalWidth && img.naturalHeight;
  const source = ready ? img : !veiled && placeholderUrl ? new Image() : null;
  if (source) {
    if (!ready) source.src = placeholderUrl!;
    if (source.complete && source.naturalWidth) {
      const fit = ready
        ? containRect(source, width, height)
        : { x: -width * 0.075, y: -height * 0.075, w: width * 1.15, h: height * 1.15 };
      ctx.save();
      try {
        // Canvas filters operate in backing-store pixels even under ctx.scale.
        if (veiled || !ready) ctx.filter = `blur(${(veiled ? 14 : 12) * dpr}px)`;
        ctx.drawImage(source, fit.x, fit.y, fit.w, fit.h);
      } catch {
        // 忽略失败：缩略图受限或解码失败时保留中性底色，仍叠加安全遮罩。
      } finally {
        ctx.restore();
      }
    }
  }

  if (veiled) {
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = veilCss;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  ctx.restore();
  return canvas;
}

function extractPlaceholderUrl(el: HTMLElement): string | null {
  const bg = el.querySelector<HTMLElement>(":scope > .card-placeholder")?.style.backgroundImage ?? "";
  const match = /url\(["']?(data:[^"')]+)["']?\)/.exec(bg);
  return match ? match[1] : null;
}

// 一次遍历挂载窗口，删除列表可以包含任意多未挂载的格子。
export function indexWall(scroller: HTMLElement, host: HTMLElement) {
  const items = new Map<string, HTMLElement>();
  const controls = new Map<string, HTMLElement[]>();
  for (const el of scroller.querySelectorAll<HTMLElement>("[data-wall-item], [data-wall-control]")) {
    const { wallItem, wallControl } = el.dataset;
    if (wallItem) items.set(wallItem, el);
    if (wallControl) {
      const group = controls.get(wallControl) ?? [];
      group.push(el);
      controls.set(wallControl, group);
    }
  }
  return { items, controls, hostRect: host.getBoundingClientRect(), view: scroller.getBoundingClientRect() };
}

export type Source = Omit<CardSnapshot, "canvas"> & { paint: Omit<Paint, keyof CardSnapshot> & { shape: string } };

export function rasterize({ paint, ...card }: Source): CardSnapshot {
  return { ...card, canvas: renderCardSnapshotCanvas({ ...card, ...paint }) };
}

export function captureRemovalSnapshots(
  scroller: HTMLElement,
  host: HTMLElement,
  ids: readonly string[],
  theme: ExitTheme,
) {
  return readCards(indexWall(scroller, host), ids, theme).map(rasterize);
}

export function readCards(
  { items, controls, hostRect, view }: ReturnType<typeof indexWall>,
  ids: readonly string[],
  theme: ExitTheme,
) {
  const snapshots: Source[] = [];
  for (const id of ids) {
    if (snapshots.length >= MAX_EXIT_GHOSTS) break;
    const el = items.get(id);
    if (!el) continue;
    const faceEl = el.querySelector<HTMLElement>(":scope > .stack-cover") ?? el;
    const rect = faceEl.getBoundingClientRect();
    if (!intersects(rect, view)) continue;
    const cs = getComputedStyle(faceEl);
    const radius = parseBorderRadius(cs.borderRadius, rect.width, rect.height);
    const shape = cs.getPropertyValue("corner-shape");
    const cornerExponent = parseCornerExponent(shape);
    const bgColor = cs.backgroundColor;
    const cardCss = bgColor && bgColor !== "rgba(0, 0, 0, 0)" && bgColor !== "transparent" ? bgColor : theme.cardCss;
    const veiled = el.dataset.veiled === "true";
    const img = faceEl.querySelector<HTMLImageElement>(":scope > img");
    const placeholderUrl = veiled || (img?.complete && img.naturalWidth) ? null : extractPlaceholderUrl(faceEl);
    snapshots.push({
      id,
      x: rect.left - hostRect.left,
      y: rect.top - hostRect.top,
      width: rect.width,
      height: rect.height,
      radius,
      cornerExponent,
      veiled,
      paint: { img, shape, cardCss, veilCss: theme.veilCss, placeholderUrl },
      badges: captureCardBadges(controls.get(id) ?? [], hostRect),
    });
  }

  return snapshots;
}

/**
 * 卸载前同步收集视口内不在被删集合里的相邻卡片候选，供 Peel 揭离期拉扯未重排邻居。
 */
export function collectNeighborCandidates(
  scroller: HTMLElement,
  host: HTMLElement,
  removingIds: ReadonlySet<string>,
  index = indexWall(scroller, host),
): NeighborCandidate[] {
  const { hostRect, view: viewRect, items } = index;
  const candidates: NeighborCandidate[] = [];

  for (const [id, node] of items) {
    if (!id || removingIds.has(id)) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.bottom < viewRect.top - 120 || rect.top > viewRect.bottom + 120) continue;
    candidates.push({
      id,
      el: node,
      cx: rect.left - hostRect.left + rect.width / 2,
      cy: rect.top - hostRect.top + rect.height / 2,
      prevLeft: node.style.left,
      prevTop: node.style.top,
    });
  }

  return candidates;
}
