// 图片墙删除离场控制器（#181）：编排透明离场层、同步快照、并发上限 3、WebGL2 Peel、
// 淡出降级、延迟 FLIP 空位收拢、邻居拉扯回弹、滚动同步与立即中止释放。
import { reducedNow } from "../../ui/reducedMotion";
import { tokenEasing, tokenMs } from "../core";
import { resolveExitTheme } from "./colors";
import { disposeFadeExit, mountBadgeExits, startFadeExit, type ActiveFade } from "./fade";
import { NeighborPullManager } from "./neighbors";
import { PeelGlRenderer } from "./peelGl";
import { captureRemovalSnapshots, collectNeighborCandidates } from "./snapshot";
import {
  MAX_PEEL_CONCURRENT,
  PEEL_REFLOW_DELAY_MS,
  PEEL_REFLOW_DURATION_MS,
  PEEL_REFLOW_EXPIRES_MS,
  type ExitFxController,
  type ExitPlayOptions,
} from "./types";

type ActiveBadgeGroup = {
  id: string;
  els: HTMLElement[];
  animations: Animation[];
  timer: number;
};

function exitReflowDurationMs(): number {
  const ms = tokenMs("--t-exit-settle");
  return ms > 0 ? ms : PEEL_REFLOW_DURATION_MS;
}

/**
 * 创建绑定到 `.wall-exit-layer`（宿主 `.wall-host` 内 `.wall` 的兄弟节点）的离场演出控制器。
 * 空闲时保证零子节点、零 rAF 循环、零滚动监听器。
 */
export function createExitFx(layer: HTMLElement, host: HTMLElement = layer.parentElement ?? layer): ExitFxController {
  layer.inert = true;
  layer.setAttribute("inert", "");
  const fades = new Map<string, ActiveFade>();
  const badgeGroups = new Map<string, ActiveBadgeGroup>();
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
      scrollBase = scroller.scrollTop;
      scrollEl = scroller;
      scroller.addEventListener("scroll", onScroll, { passive: true });
    } else if (scrollEl !== scroller) {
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
    if (peel.size === 0 && fades.size === 0 && badgeGroups.size === 0) {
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

  const clearBadgeGroup = (id: string) => {
    const group = badgeGroups.get(id);
    if (!group) return;
    badgeGroups.delete(id);
    clearTimeout(group.timer);
    for (const anim of group.animations) anim.cancel();
    for (const el of group.els) el.remove();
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

  const launchFade = (activeTrack: HTMLElement, snapshot: Parameters<typeof startFadeExit>[1], offsetY = 0) => {
    const prev = fades.get(snapshot.id);
    if (prev) {
      disposeFadeExit(prev);
      fades.delete(snapshot.id);
    }
    const entry = startFadeExit(
      activeTrack,
      snapshot,
      (finished) => {
        if (fades.get(finished.id) === finished) {
          fades.delete(finished.id);
        }
        cleanupIfIdle();
      },
      offsetY,
    );
    fades.set(snapshot.id, entry);
  };

  const peel = new PeelGlRenderer(() => {
    // WebGL 上下文丢失：立即中止邻居拉扯，并将所有进行中的 Peel 卡片降级为 `--t-pop` 淡出微缩。
    neighbors.clear();
    const drained = peel.drainSnapshotsForFallback();
    if (!drained.length || lifecycle === "closed") {
      cleanupIfIdle();
      return;
    }
    const fallbackTrack = scrollEl ? ensureTrack(scrollEl) : track;
    if (!fallbackTrack) {
      for (const item of drained) {
        item.snapshot.canvas.width = 0;
        item.snapshot.canvas.height = 0;
      }
      cleanupIfIdle();
      return;
    }
    for (const { snapshot, baseScrollTop } of drained) {
      clearBadgeGroup(snapshot.id);
      launchFade(fallbackTrack, { ...snapshot, badges: [] }, baseScrollTop - scrollBase);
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
      const snapshots = captureRemovalSnapshots(scroller, host, ids, theme);
      if (!snapshots.length) return;

      const now = performance.now();
      const hostRect = host.getBoundingClientRect();
      const activeTrack = ensureTrack(scroller);
      const scrollTop = scroller.scrollTop;
      // 复用 track 已被 translateY(-(scrollTop - scrollBase)) 平移，新快照需补偿该偏移避免二次叠加。
      const trackOffsetY = scrollTop - scrollBase;
      const startedPeels: { id: string; x: number; y: number; width: number; height: number; startedAt: number }[] = [];

      for (const snapshot of snapshots) {
        const allowPeel = intent === "trash" && peel.size < MAX_PEEL_CONCURRENT;
        if (allowPeel) {
          const added = peel.addCard({
            layer,
            snapshot,
            theme,
            hostWidth: hostRect.width,
            startedAt: now,
            baseScrollTop: scrollTop,
            trigger,
          });
          if (added) {
            startedPeels.push({
              id: snapshot.id,
              x: snapshot.x,
              y: snapshot.y,
              width: snapshot.width,
              height: snapshot.height,
              startedAt: now,
            });
            clearBadgeGroup(snapshot.id);
            if (snapshot.badges.length) {
              const run = mountBadgeExits(
                activeTrack,
                snapshot.badges,
                true,
                () => {
                  badgeGroups.delete(snapshot.id);
                  cleanupIfIdle();
                },
                trackOffsetY,
              );
              badgeGroups.set(snapshot.id, { id: snapshot.id, ...run });
            }
            continue;
          }
        }
        // 超出并发上限 3、`intent === "purge"`、或 WebGL2 不可用 / 纹理受限：优雅降级为淡出微缩。
        launchFade(activeTrack, snapshot, trackOffsetY);
      }

      if (startedPeels.length) {
        const candidates = collectNeighborCandidates(scroller, host, new Set(ids));
        neighbors.addBatch(startedPeels, candidates);
        // 复用 scheduleReflow：Peel 在 640 ms 后启动 transform-only 弹簧空位收拢。
        scheduleReflow?.({
          delay: PEEL_REFLOW_DELAY_MS,
          duration: exitReflowDurationMs(),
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
        const fade = fades.get(id);
        if (fade) {
          disposeFadeExit(fade);
          fades.delete(id);
        }
        clearBadgeGroup(id);
      }
      neighbors.cancelPeels(target);
      cleanupIfIdle();
    },

    cancelAll() {
      peel.clear();
      for (const fade of fades.values()) {
        disposeFadeExit(fade);
      }
      fades.clear();
      for (const id of [...badgeGroups.keys()]) {
        clearBadgeGroup(id);
      }
      neighbors.clear();
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (track) {
        track.remove();
        track = null;
      }
      detachScroll();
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
        activeFades: fades.size,
        activeNeighbors: neighbors.size,
        rafRunning: raf !== 0,
      };
    },
  };

  return controller;
}
