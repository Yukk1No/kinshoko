import { tokenMs } from "../../ui/motion";
import { renderCardSnapshotCanvas, type Source } from "./snapshot";
import { FADE_DURATION_FALLBACK_MS, type CardSnapshot } from "./types";

type Card = CardSnapshot | Source;
export type Fade = { card: Card; offset: number; badgesOnly?: boolean };

function face(card: Card, offset: number) {
  const el = document.createElement("div");
  el.className = "wall-exit-fade";
  el.dataset.exitId = card.id;
  if (card.veiled) el.dataset.veiled = "true";
  el.style.cssText = `--exit-scale:0.96;left:${card.x}px;top:${card.y + offset}px;width:${card.width}px;height:${card.height}px;border-radius:${card.radius}px`;
  if ("canvas" in card) el.append(card.canvas);
  else if (!card.veiled && card.img?.complete && card.img.naturalWidth && card.img.src) {
    el.style.backgroundColor = card.cardCss;
    el.style.setProperty("corner-shape", card.shape);
    el.append(card.img.cloneNode(false));
  } else el.append(renderCardSnapshotCanvas(card));
  return el;
}

// Share a timer per duration, but keep undo and canvas ownership per card.
export function fadeBatch(track: HTMLElement, batch: Fade[], active: Map<string, () => void>, idle: () => void) {
  if (!batch.length) return;
  const fragment: HTMLElement[] = [];
  const style = getComputedStyle(document.documentElement);
  for (const [badgesOnly, group] of Map.groupBy(batch, (item) => !!item.badgesOnly)) {
    const duration =
      tokenMs(badgesOnly ? "--t-fast" : "--t-pop", style) || (badgesOnly ? 120 : FADE_DURATION_FALLBACK_MS);
    const pending = new Set<() => void>();
    const timer = window.setTimeout(() => {
      for (const cancel of pending) cancel();
      idle();
    }, duration + 40);
    for (const { card, offset } of group) {
      const { id, badges } = card;
      const nodes = badgesOnly ? badges : [face(card, offset), ...badges];
      for (const node of nodes) node.style.animation = `wall-exit-shrink ${duration}ms var(--ease) forwards`;
      fragment.push(...nodes);
      const canvas = nodes[0].firstElementChild;
      const cancel = () => {
        pending.delete(cancel);
        if (!pending.size) clearTimeout(timer);
        active.delete(id);
        for (const node of nodes) node.remove();
        if (canvas instanceof HTMLCanvasElement) canvas.width = canvas.height = 0;
      };
      active.get(id)?.();
      pending.add(cancel);
      active.set(id, cancel);
    }
  }
  track.append(...fragment);
}
