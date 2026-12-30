import { reducedNow } from "../../ui/reducedMotion";
import { tokenEasing, tokenMs } from "../core";
import { resolveExitTheme } from "./colors";
import { fadeBatch, type Fade } from "./fade";
import { NeighborPullManager } from "./neighbors";
import { PeelGlRenderer } from "./peelGl";
import { readWall, renderCardSnapshotCanvas } from "./snapshot";
import * as exit from "./types";

export function createExitFx(layer: HTMLElement, host = layer.parentElement ?? layer) {
  const track = Object.assign(document.createElement("div"), { className: "wall-exit-track", ariaHidden: "true" });
  layer.inert = track.inert = true;
  for (const node of [layer, track]) node.setAttribute("inert", "");
  const fades = new Map<string, () => void>();
  const neighbors = new NeighborPullManager();
  let scroll: HTMLElement | null = null;
  let base = 0;
  let raf = 0;

  function sync() {
    const dy = base - scroll!.scrollTop;
    track.style.transform = dy ? `translate3d(0, ${dy}px, 0)` : "";
  }
  function idle() {
    if (peel.size) return;
    cancelAnimationFrame(raf);
    raf = 0;
    if (fades.size) return;
    scroll?.removeEventListener("scroll", sync);
    scroll = null;
    track.remove();
  }
  function tick(now: number) {
    if (!scroll) return;
    const { width, height } = host.getBoundingClientRect();
    const drawing = peel.render(now, width, height, scroll.scrollTop);
    raf = neighbors.step(now) || drawing ? requestAnimationFrame(tick) : 0;
    if (!raf) idle();
  }
  const peel = new PeelGlRenderer((cards) => {
    neighbors.clear();
    const batch = cards.map(({ snapshot, baseScrollTop }) => ({ card: snapshot, offset: baseScrollTop - base }));
    fadeBatch(track, batch, fades, idle);
    idle();
  });
  let hint: exit.ExitTriggerHint | null = null;
  function cancel(ids?: readonly string[]) {
    if (!ids) hint = null;
    peel.clear(ids);
    for (const id of ids ?? fades.keys()) fades.get(id)?.();
    neighbors.cancelPeels(ids && new Set(ids));
    idle();
  }
  const cancelAll = () => cancel();
  host.addEventListener(
    "pointerdown",
    (e) => {
      const rect = host.getBoundingClientRect();
      hint = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    },
    { capture: true, passive: true, signal: peel.events.signal },
  );
  document.addEventListener("visibilitychange", () => document.hidden && cancelAll(), peel.events);
  return {
    play({ ids, intent, scroller, viewerOpen, trigger = hint, scheduleReflow }: exit.ExitPlayOptions) {
      hint = null;
      if (peel.events.signal.aborted || !ids.length || !scroller || intent === "restore" || viewerOpen || reducedNow())
        return;
      const theme = resolveExitTheme(host);
      const rect = host.getBoundingClientRect();
      const baseScrollTop = scroller.scrollTop;
      const offset = scroller === scroll ? baseScrollTop - base : 0;
      const { cards, candidates } = readWall(scroller, ids, { host: rect, theme, offset });
      if (!cards.length) return;
      const enabled = intent === "trash" && peel.size < exit.MAX_PEEL_CONCURRENT && peel.ensureContext();
      const near = enabled ? candidates() : [];
      const startedAt = performance.now();
      const params = { layer, theme, hostWidth: rect.width, startedAt, baseScrollTop, trigger };
      if (scroller !== scroll) {
        scroll?.removeEventListener("scroll", sync);
        scroll = scroller;
        base = baseScrollTop;
        scroll.addEventListener("scroll", sync, { passive: true });
        layer.append(track);
      }
      sync();
      const started = [];
      const batch: Fade[] = [];
      for (const source of cards) {
        if (enabled && peel.size < exit.MAX_PEEL_CONCURRENT) {
          const { img, badges, ...card } = source;
          // GPU ownership ends at the canvas. Never retain a detached source image or its React tree.
          const snapshot = { ...card, badges: [], canvas: renderCardSnapshotCanvas(source) };
          if (peel.addCard({ ...params, snapshot })) {
            started.push({ ...card, startedAt });
            if (badges.length) batch.push({ card: source, offset, badgesOnly: true });
            else fades.get(card.id)?.();
          } else batch.push({ card: { ...snapshot, badges }, offset });
        } else batch.push({ card: source, offset });
      }
      fadeBatch(track, batch, fades, idle);
      if (!started.length) return;
      neighbors.addBatch(started, near);
      scheduleReflow?.({
        delay: exit.PEEL_REFLOW_DELAY_MS,
        duration: tokenMs("--t-exit-settle") || exit.PEEL_REFLOW_DURATION_MS,
        easing: tokenEasing("--spring-exit-settle"),
        fill: "backwards",
        expiresIn: exit.PEEL_REFLOW_EXPIRES_MS,
      });
      peel.render(startedAt, rect.width, rect.height, baseScrollTop);
      raf ||= requestAnimationFrame(tick);
    },
    cancel,
    cancelAll,
    dispose() {
      peel.dispose();
      cancelAll();
    },
    stats() {
      const activeFades = track.querySelectorAll(".wall-exit-fade").length;
      return { activePeels: peel.size, activeFades, activeNeighbors: neighbors.size, rafRunning: !!raf };
    },
  };
}
