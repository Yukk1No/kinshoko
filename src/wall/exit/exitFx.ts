// 图片墙删除离场控制器（#181）：编排透明离场层、同步快照、并发上限 3、WebGL2 Peel、
// 淡出降级、延迟 FLIP 空位收拢、邻居拉扯回弹、滚动同步与立即中止释放。
import { reducedNow } from "../../ui/reducedMotion";
import { tokenEasing, tokenMs } from "../core";
import { resolveExitTheme } from "./colors";
import { fadeBatch, type Fade, type ActiveFade } from "./fade";
import { NeighborPullManager } from "./neighbors";
import { PeelGlRenderer } from "./peelGl";
import { indexWall, readCards, rasterize, collectNeighborCandidates } from "./snapshot";
import {
  MAX_PEEL_CONCURRENT,
  PEEL_REFLOW_DELAY_MS,
  PEEL_REFLOW_DURATION_MS,
  PEEL_REFLOW_EXPIRES_MS,
  type ExitFxController,
  type ExitPlayOptions,
} from "./types";

/**
 * 创建绑定到 `.wall-exit-layer`（宿主 `.wall-host` 内 `.wall` 的兄弟节点）的离场演出控制器。
 * 空闲时保证零子节点、零 rAF 循环、零滚动监听器。
 */
export function createExitFx(layer: HTMLElement, host: HTMLElement = layer.parentElement ?? layer): ExitFxController {
  layer.inert = true;
  layer.setAttribute("inert", "");
  const fades = new Map<string, ActiveFade>();
  const neighbors = new NeighborPullManager();
  let track: HTMLDivElement | null = null;
  let scrollEl: HTMLElement | null = null;
  let scrollBase = 0;
  let raf = 0;
  let lifecycle: "open" | "closed" = "open";

  const onScroll = () => {
    if (!track || !scrollEl) return;
    const delta = scrollEl.scrollTop - scrollBase;
    track.style.transform = delta === 0 ? "" : `translate3d(0, ${-delta}px, 0)`;
  };

  const detachScroll = () => {
    if (scrollEl) {
      scrollEl.removeEventListener("scroll", onScroll);
      scrollEl = null;
    }
    scrollBase = 0;
  };

  const ensureTrack = (scroller: HTMLElement): HTMLDivElement => {
    if (!track) {
      track = document.createElement("div");
      track.className = "wall-exit-track";
      track.setAttribute("aria-hidden", "true");
      track.inert = true;
      track.setAttribute("inert", "");
      layer.appendChild(track);
    }
    if (scrollEl !== scroller) {
      detachScroll();
      scrollBase = scroller.scrollTop;
      scrollEl = scroller;
      track.style.transform = "";
      scroller.addEventListener("scroll", onScroll, { passive: true });
    } else {
      onScroll();
    }
    return track;
  };

  const cleanupIfIdle = () => {
    if (peel.size === 0 && fades.size === 0) {
      if (track) {
        track.remove();
        track = null;
      }
      detachScroll();
    }
    if (peel.size === 0 && neighbors.size === 0 && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  const startLoop = () => {
    if (raf || lifecycle === "closed") return;
    const tick = (now: number) => {
      raf = 0;
      if (lifecycle === "closed") return;
      const hostRect = host.getBoundingClientRect();
      const scrollTop = scrollEl?.scrollTop ?? 0;
      const glAlive = peel.render(now, hostRect.width, hostRect.height, scrollTop);
      const neighborAlive = neighbors.step(now);
      if (glAlive || neighborAlive) {
        raf = requestAnimationFrame(tick);
      } else {
        cleanupIfIdle();
      }
    };
    raf = requestAnimationFrame(tick);
  };

  const peel = new PeelGlRenderer(() => {
    // WebGL 上下文丢失：立即中止邻居拉扯，并将所有进行中的 Peel 卡片降级为 `--t-pop` 淡出微缩。
    neighbors.clear();
    const drained = peel.drainSnapshotsForFallback();
    if (track && lifecycle === "open") {
      fadeBatch(
        track,
        drained.map(({ snapshot, baseScrollTop }) => ({
          card: { ...snapshot, badges: [] },
          offset: baseScrollTop - scrollBase,
        })),
        fades,
        cleanupIfIdle,
      );
    } else {
      for (const { snapshot } of drained) snapshot.canvas.width = snapshot.canvas.height = 0;
    }
    cleanupIfIdle();
  });

  const onVisibilityChange = () => {
    if (document.hidden) controller.cancelAll();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  const controller: ExitFxController = {
    play({ ids, intent, scroller, viewerOpen = false, trigger = null, scheduleReflow }: ExitPlayOptions) {
      if (lifecycle === "closed" || !ids.length || !scroller) return;
      if (intent === "restore" || viewerOpen || reducedNow()) return;

      const theme = resolveExitTheme(host);
      const index = indexWall(scroller, host);
      const cards = readCards(index, ids, theme);
      if (!cards.length) return;
      const { hostRect } = index;
      const candidates =
        intent === "trash" && peel.size < MAX_PEEL_CONCURRENT
          ? collectNeighborCandidates(scroller, host, new Set(ids), index)
          : [];
      const scrollTop = scroller.scrollTop;
      const activeTrack = ensureTrack(scroller);
      const offset = scrollTop - scrollBase;
      const now = performance.now();
      const startedPeels = [];
      const batch: Fade[] = [];
      for (const card of cards) {
        fades.get(card.id)?.cancel();
        if (intent !== "trash" || peel.size >= MAX_PEEL_CONCURRENT) {
          batch.push({ card, offset });
          continue;
        }
        const snapshot = rasterize(card);
        if (
          peel.addCard({
            layer,
            snapshot,
            theme,
            hostWidth: hostRect.width,
            startedAt: now,
            baseScrollTop: scrollTop,
            trigger,
          })
        ) {
          startedPeels.push({ ...snapshot, startedAt: now });
          if (snapshot.badges.length) batch.push({ card: snapshot, offset, badgesOnly: true });
        } else batch.push({ card: snapshot, offset });
      }
      fadeBatch(activeTrack, batch, fades, cleanupIfIdle);
      if (startedPeels.length) {
        neighbors.addBatch(startedPeels, candidates);
        // 复用 scheduleReflow：Peel 在 640 ms 后启动 transform-only 弹簧空位收拢。
        scheduleReflow?.({
          delay: PEEL_REFLOW_DELAY_MS,
          duration: tokenMs("--t-exit-settle") || PEEL_REFLOW_DURATION_MS,
          easing: tokenEasing("--spring-exit-settle"),
          fill: "backwards",
          expiresIn: PEEL_REFLOW_EXPIRES_MS,
        });
        // 同步绘制 t = 0 首帧，保证卡片卸载瞬间与真实卡片像素无缝衔接。
        peel.render(now, hostRect.width, hostRect.height, scrollTop);
        startLoop();
      } else {
        cleanupIfIdle();
      }
    },

    cancel(ids) {
      if (!ids.length) return;
      const target = new Set(ids);
      for (const id of target) {
        peel.removeCard(id);
        fades.get(id)?.cancel();
      }
      neighbors.cancelPeels(target);
      cleanupIfIdle();
    },

    cancelAll() {
      peel.clear();
      for (const fade of fades.values()) fade.cancel();
      neighbors.clear();
      cleanupIfIdle();
    },

    dispose() {
      if (lifecycle === "closed") return;
      lifecycle = "closed";
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.cancelAll();
      peel.dispose();
    },

    stats() {
      return {
        activePeels: peel.size,
        activeFades: [...fades.values()].filter((f) => !f.badgesOnly).length,
        activeNeighbors: neighbors.size,
        rafRunning: raf !== 0,
      };
    },
  };

  return controller;
}
