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
} from "./types";

/**
 * 创建绑定到 `.wall-exit-layer`（宿主 `.wall-host` 内 `.wall` 的兄弟节点）的离场演出控制器。
 * 空闲时保证零子节点、零 rAF 循环、零滚动监听器。
 */
export function createExitFx(layer: HTMLElement, host: HTMLElement = layer.parentElement ?? layer): ExitFxController {
  const track = document.createElement("div");
  track.className = "wall-exit-track";
  track.setAttribute("aria-hidden", "true");
  for (const node of [layer, track]) {
    node.inert = true;
    node.setAttribute("inert", "");
  }
  const fades = new Map<string, ActiveFade>();
  const neighbors = new NeighborPullManager();
  let scrollEl: HTMLElement | null = null;
  let scrollBase = 0;
  let raf = 0;
  let closed = false;

  const syncScroll = (top: number) => {
    track.style.transform = top === scrollBase ? "" : `translate3d(0, ${scrollBase - top}px, 0)`;
  };
  const onScroll = () => syncScroll(scrollEl!.scrollTop);
  const attach = (el: HTMLElement | null, top = 0) => {
    if (scrollEl !== el) {
      scrollEl?.removeEventListener("scroll", onScroll);
      scrollEl = el;
      scrollBase = top;
      el?.addEventListener("scroll", onScroll, { passive: true });
      if (el) layer.append(track);
      else track.remove();
    }
    syncScroll(top);
    return top - scrollBase;
  };
  const cleanupIfIdle = () => {
    if (!peel.size && !fades.size) attach(null);
    if (!peel.size && !neighbors.size && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  const tick = (now: number) => {
    raf = 0;
    if (closed) return;
    const { width, height } = host.getBoundingClientRect();
    const drawing = peel.render(now, width, height, scrollEl?.scrollTop ?? 0);
    if (neighbors.step(now) || drawing) raf = requestAnimationFrame(tick);
    else cleanupIfIdle();
  };

  const peel = new PeelGlRenderer(() => {
    // WebGL 上下文丢失：立即中止邻居拉扯，并将所有进行中的 Peel 卡片降级为 `--t-pop` 淡出微缩。
    neighbors.clear();
    const drained = peel.drainSnapshotsForFallback();
    if (scrollEl && !closed) {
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
    play({ ids, intent, scroller, viewerOpen, trigger, scheduleReflow }) {
      if (closed || !ids.length || !scroller) return;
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
      const offset = attach(scroller, scrollTop);
      const now = performance.now();
      const params = { layer, theme, hostWidth: hostRect.width, startedAt: now, baseScrollTop: scrollTop, trigger };
      const startedPeels = [];
      const batch: Fade[] = [];
      for (const card of cards) {
        fades.get(card.id)?.cancel();
        if (intent !== "trash" || peel.size >= MAX_PEEL_CONCURRENT) {
          batch.push({ card, offset });
          continue;
        }
        const snapshot = rasterize(card);
        if (peel.addCard({ ...params, snapshot })) {
          startedPeels.push({ ...snapshot, startedAt: now });
          if (snapshot.badges.length) batch.push({ card: snapshot, offset, badgesOnly: true });
        } else batch.push({ card: snapshot, offset });
      }
      if (batch.length) fadeBatch(track, batch, fades, cleanupIfIdle);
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
        if (!raf) raf = requestAnimationFrame(tick);
      } else {
        cleanupIfIdle();
      }
    },

    cancel(ids) {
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
      if (closed) return;
      closed = true;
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
