// 卸载前同步采集可见卡片与角标快照，按 2x / DPR 绘制离屏 2D 画布（含精确圆角与安全模式遮蔽）。
import { visibleWallItem } from "../core";
import { parseBorderRadius, parseCornerExponent, traceCornerPath } from "./geometry";
import {
  MAX_EXIT_GHOSTS,
  type BadgeSnapshot,
  type CardSnapshot,
  type ExitTheme,
  type NeighborCandidate,
} from "./types";

const THUMB_SELECTOR = ":scope > img, :scope > .stack-cover > img";
const STACK_COVER_SELECTOR = ":scope > .stack-cover";
const PLACEHOLDER_SELECTOR = ":scope > .card-placeholder, :scope > .stack-cover > .card-placeholder";
const FOCUSABLE_SELECTOR =
  "a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable]";

/** 计算 `object-fit: contain` 在目标盒内的精确绘制矩形。 */
function containRect(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): { x: number; y: number; w: number; h: number } {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return { x: 0, y: 0, w: dstW, h: dstH };
  const scale = Math.min(dstW / srcW, dstH / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

/** 采集一张卡片角上看得见的标记（`.card-count` / `.card-sources` / `.card-check`）。 */
function captureCardBadges(scroller: HTMLElement, id: string, hostRect: DOMRect): BadgeSnapshot[] {
  const badges: BadgeSnapshot[] = [];
  for (const node of scroller.querySelectorAll<HTMLElement>("[data-wall-control]")) {
    if (node.dataset.wallControl !== id) continue;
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
    clone.style.left = `${rect.left - hostRect.left}px`;
    clone.style.top = `${rect.top - hostRect.top}px`;
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;
    clone.style.margin = "0";
    clone.style.transform = "none";
    badges.push({
      clone,
      x: rect.left - hostRect.left,
      y: rect.top - hostRect.top,
      width: rect.width,
      height: rect.height,
      baseTransform: "none",
    });
  }
  return badges;
}

/**
 * 将卡片真实画面按 `max(2, devicePixelRatio)` 绘到离屏 2D 画布：
 * - 首帧严格遵循真实卡片尺寸、精确圆角（含 `superellipse`）与 `--card` 底色；
 * - 安全模式被遮蔽卡片（`data-veiled="true"`）必须先施加 14px 模糊再叠加 92% `--veil`，绝不露出原图；
 * - 缩略图尚未解码完成或 `drawImage` 异常时安全保留 `--card` 底色（非遮蔽态尽量回退占位图），绝不抛错。
 */
export function renderCardSnapshotCanvas({
  width,
  height,
  radius,
  cornerExponent,
  cardCss,
  veilCss,
  img,
  veiled,
  placeholderUrl,
}: {
  width: number;
  height: number;
  radius: number;
  cornerExponent: number;
  cardCss: string;
  veilCss: string;
  img: HTMLImageElement | null;
  veiled: boolean;
  placeholderUrl: string | null;
}): HTMLCanvasElement {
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

  const imgReady = !!(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
  if (imgReady && img) {
    const fit = containRect(img.naturalWidth, img.naturalHeight, width, height);
    try {
      if (veiled) {
        ctx.save();
        // Canvas 2D filter 作用于 backing-store 位图像素而不受 ctx.scale(dpr, dpr) 缩放，需乘 dpr 保持 CSS 14px 模糊。
        ctx.filter = `blur(${14 * dpr}px)`;
        ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
        ctx.restore();
      } else {
        ctx.drawImage(img, fit.x, fit.y, fit.w, fit.h);
      }
    } catch {
      // 忽略失败：缩略图绘制异常或受限时保留中性灰底色，由外层安全降级。
    }
  } else if (!veiled && placeholderUrl) {
    // 非遮蔽卡片尚未解码完主缩略图时，尝试同步绘制已就绪的 data: 占位图。
    const ph = new Image();
    ph.src = placeholderUrl;
    if (ph.complete && ph.naturalWidth > 0) {
      try {
        ctx.save();
        ctx.filter = `blur(${12 * dpr}px)`;
        ctx.drawImage(ph, -width * 0.075, -height * 0.075, width * 1.15, height * 1.15);
        ctx.restore();
      } catch {
        // 忽略失败：占位图绘制异常时保留卡片中性灰底色。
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
  const ph = el.querySelector<HTMLElement>(PLACEHOLDER_SELECTOR);
  if (!ph) return null;
  const bg = ph.style.backgroundImage;
  const match = /url\(["']?(data:[^"')]+)["']?\)/.exec(bg);
  return match ? match[1] : null;
}

/**
 * 同步采集一批待移走卡片的可见快照（最多 `MAX_EXIT_GHOSTS = 40` 张；屏外项与超出上限项跳过）。
 */
export function captureRemovalSnapshots(
  scroller: HTMLElement,
  host: HTMLElement,
  ids: readonly string[],
  theme: ExitTheme,
): CardSnapshot[] {
  const hostRect = host.getBoundingClientRect();
  const snapshots: CardSnapshot[] = [];

  for (const id of ids) {
    if (snapshots.length >= MAX_EXIT_GHOSTS) break;
    const found = visibleWallItem(scroller, id);
    if (!found) continue;
    const { el } = found;
    // 一摞取封面矩形与封面圆角，普通卡取卡本身。
    const cover = el.querySelector<HTMLElement>(STACK_COVER_SELECTOR);
    const faceEl = cover ?? el;
    const rect = faceEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const cs = getComputedStyle(faceEl);
    const radius = parseBorderRadius(cs.borderRadius, rect.width, rect.height);
    const cornerExponent = parseCornerExponent(cs.getPropertyValue("corner-shape"));
    const bgColor = cs.backgroundColor;
    const cardCss = bgColor && bgColor !== "rgba(0, 0, 0, 0)" && bgColor !== "transparent" ? bgColor : theme.cardCss;
    const veiled = el.dataset.veiled === "true";
    const img = el.querySelector<HTMLImageElement>(THUMB_SELECTOR);
    const placeholderUrl = veiled ? null : extractPlaceholderUrl(el);

    const canvas = renderCardSnapshotCanvas({
      width: rect.width,
      height: rect.height,
      radius,
      cornerExponent,
      cardCss,
      veilCss: theme.veilCss,
      img,
      veiled,
      placeholderUrl,
    });

    snapshots.push({
      id,
      x: rect.left - hostRect.left,
      y: rect.top - hostRect.top,
      width: rect.width,
      height: rect.height,
      radius,
      cornerExponent,
      veiled,
      canvas,
      badges: captureCardBadges(scroller, id, hostRect),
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
): NeighborCandidate[] {
  const hostRect = host.getBoundingClientRect();
  const viewRect = scroller.getBoundingClientRect();
  const candidates: NeighborCandidate[] = [];

  for (const node of scroller.querySelectorAll<HTMLElement>("[data-wall-item]")) {
    const id = node.dataset.wallItem;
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
