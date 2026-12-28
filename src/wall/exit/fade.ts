import { tokenMs } from "../../ui/motion";
import { rasterize, type Source } from "./snapshot";
import { FADE_DURATION_FALLBACK_MS, type CardSnapshot } from "./types";

export type Fade = { card: CardSnapshot | Source; offset: number; badgesOnly?: boolean };

function face(card: Fade["card"], offset: number) {
  const el = document.createElement("div");
  el.className = "wall-exit-fade";
  el.dataset.exitId = card.id;
  el.dataset.exitKind = "fade";
  if (card.veiled) el.dataset.veiled = "true";
  el.style.cssText = `--exit-scale:0.96;left:${card.x}px;top:${card.y + offset}px;width:${card.width}px;height:${card.height}px;border-radius:${card.radius}px`;
  const img = "paint" in card && card.paint.img;
  if ("canvas" in card) el.append(card.canvas);
  else if (!card.veiled && img && img.complete && img.naturalWidth && img.src) {
    // 普通淡出沿用缩略图缓存，揭离、占位和遮蔽才需要高分辨率画布。
    el.style.backgroundColor = card.paint.cardCss;
    el.style.setProperty("corner-shape", card.paint.shape);
    el.append(img.cloneNode(false));
  } else el.append(rasterize(card).canvas);
  return el;
}

export type ActiveFade = { badgesOnly: boolean; cancel: () => void };

// 同一批次共用时长、挂载和释放。单独撤销只移走对应节点。
export function fadeBatch(track: HTMLElement, batch: Fade[], active: Map<string, ActiveFade>, idle: () => void) {
  const fragment = document.createDocumentFragment();
  const style = getComputedStyle(document.documentElement);
  const groups = Map.groupBy(batch, (item) => !!item.badgesOnly);
  for (const badgesOnly of [true, false]) {
    const group = groups.get(badgesOnly);
    if (!group) continue;
    const duration = badgesOnly
      ? tokenMs("--t-fast", style) || 120
      : tokenMs("--t-pop", style) || FADE_DURATION_FALLBACK_MS;
    const pending = new Set<() => void>();
    const timer = window.setTimeout(() => {
      for (const cancel of pending) cancel();
      idle();
    }, duration + 40);
    for (const { card, offset } of group) {
      active.get(card.id)?.cancel();
      const nodes = card.badges.map(({ clone, y }) => {
        clone.style.top = `${y + offset}px`;
        return clone;
      });
      if (!badgesOnly) nodes.unshift(face(card, offset));
      for (const node of nodes) node.style.animation = `wall-exit-shrink ${duration}ms var(--ease) forwards`;
      fragment.append(...nodes);
      const cancel = () => {
        pending.delete(cancel);
        if (!pending.size) clearTimeout(timer);
        active.delete(card.id);
        for (const node of nodes) {
          node.remove();
          const canvas = node.firstElementChild;
          if (canvas instanceof HTMLCanvasElement) canvas.width = canvas.height = 0;
        }
      };
      pending.add(cancel);
      active.set(card.id, { badgesOnly, cancel });
    }
  }
  track.append(fragment);
}
