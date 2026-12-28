// Peel 邻居呼应（#181）：揭离期向贴纸方向轻拉 `6px * k`（按 `1 / |d|` 衰减），
// `0.62s` 脱离瞬间弹性回弹 `exp(-7 * dt) * cos(26 * dt)`；
// 改用独立 CSS `translate` 属性同步作用于卡片与 `[data-wall-badge]` 角标，
// 与 `useWallReflow` 的 WAAPI `transform` 延迟 FLIP 动画天然正交叠加，结束彻底清零。
import { motionFrame } from "../../ui/motion";
import { wallBadges } from "../core";
import { peelScale } from "./geometry";
import { NEIGHBOR_PULL_PX, PEEL_RELEASE_MS, PEEL_TOTAL_MS, type NeighborCandidate } from "./types";

type Pull = { peelId: string; startedAt: number; x: number; y: number };

type TrackedNeighbor = NeighborCandidate & {
  nodes: HTMLElement[];
  influences: Pull[];
};

function translate(entry: TrackedNeighbor, value = "") {
  for (const node of entry.nodes) node.style.translate = value;
}

/** 揭离期与脱离回弹期的归一化时间包络（在 t = 0.62s 处连续为 1.0）。 */
export function neighborEnvelope(elapsedMs: number): number {
  if (elapsedMs <= 0 || elapsedMs >= PEEL_TOTAL_MS) return 0;
  if (elapsedMs < PEEL_RELEASE_MS) {
    const p = elapsedMs / PEEL_RELEASE_MS;
    return p * (1.6 - 0.6 * p);
  }
  const dt = (elapsedMs - PEEL_RELEASE_MS) / 1000;
  return Math.exp(-7 * dt) * Math.cos(26 * dt);
}

export class NeighborPullManager {
  private tracked = new Map<string, TrackedNeighbor>();

  private changed = false;
  private observer = new MutationObserver(() => {
    this.changed = true;
  });

  private remove(entry: TrackedNeighbor) {
    translate(entry);
    this.tracked.delete(entry.id);
    if (!this.tracked.size) this.observer.disconnect();
  }

  get size(): number {
    return this.tracked.size;
  }

  /** 为一组新启动的 Peel 贴纸登记受其拉扯的候选相邻卡片。 */
  addBatch(
    peels: readonly { id: string; x: number; y: number; width: number; height: number; startedAt: number }[],
    candidates: readonly NeighborCandidate[],
  ): void {
    for (const peel of peels) {
      const k = peelScale(peel.width, peel.height);
      const px = peel.x + peel.width / 2;
      const py = peel.y + peel.height / 2;
      // 约一个相邻格子中心距作为 `|d| = 1` 基准；超过 3.5 倍距离不产生可感知拉扯。
      const unit = Math.max(120, Math.hypot(peel.width, peel.height) * 0.65);

      for (const c of candidates) {
        const vx = px - c.cx;
        const vy = py - c.cy;
        const dist = Math.hypot(vx, vy);
        if (dist < 1 || dist > unit * 3.5) continue;
        const mag = (NEIGHBOR_PULL_PX * k) / Math.max(1, dist / unit);
        if (mag < 0.25) continue;
        const x = (vx / dist) * mag;
        const y = (vy / dist) * mag;
        let entry = this.tracked.get(c.id);
        if (!entry || entry.el !== c.el) {
          if (entry) translate(entry);
          entry = { ...c, nodes: [c.el, ...wallBadges(c.el)], influences: entry?.influences ?? [] };
          this.tracked.set(c.id, entry);
          if (c.el.parentElement) this.observer.observe(c.el.parentElement, { childList: true, subtree: true });
        }
        entry.prevLeft = c.prevLeft;
        entry.prevTop = c.prevTop;
        entry.influences.push({ peelId: peel.id, startedAt: peel.startedAt, x, y });
      }
    }
  }

  /** 逐帧更新所有有效邻居及兄弟角标的 `translate`；无动画硬重排、卸载或动效结束时立即清零移除。 */
  step(now: number): boolean {
    const changed = this.changed || this.observer.takeRecords().length;
    this.changed = false;
    motionFrame(
      this.tracked,
      (entry) => {
        const { el, influences } = entry;
        const { left, top } = el.style;
        const moved = left !== entry.prevLeft || top !== entry.prevTop;
        // A hard reflow ends the pull. A delayed FLIP keeps it.
        if (!el.isConnected || (moved && !el.getAnimations().some((a) => a.playState === "running" || a.pending)))
          influences.length = 0;
        entry.prevLeft = left;
        entry.prevTop = top;
        while (influences.length && now - influences[0].startedAt >= PEEL_TOTAL_MS) influences.shift();
      },
      (entry) => {
        if (!entry.influences.length) return this.remove(entry);
        if (changed) {
          translate(entry);
          entry.nodes = [entry.el, ...wallBadges(entry.el)];
        }
        let tx = 0;
        let ty = 0;
        for (const { x, y, startedAt } of entry.influences) {
          const amount = neighborEnvelope(now - startedAt);
          tx += x * amount;
          ty += y * amount;
        }
        const factor = Math.max(1, Math.hypot(tx, ty) / (NEIGHBOR_PULL_PX * 1.8));
        translate(entry, `${(tx / factor).toFixed(2)}px ${(ty / factor).toFixed(2)}px`);
      },
    );
    return this.tracked.size > 0;
  }

  /** 取消与指定 Peel id 关联的影响；无剩余影响的邻居及兄弟角标立即清零 `translate`。 */
  cancelPeels(peelIds: ReadonlySet<string>): void {
    for (const entry of this.tracked.values()) {
      entry.influences = entry.influences.filter((inf) => !peelIds.has(inf.peelId));
      if (!entry.influences.length) this.remove(entry);
    }
  }

  /** 立即清零全部邻居及兄弟角标的 `translate` 并释放引用。 */
  clear(): void {
    this.observer.disconnect();
    for (const entry of this.tracked.values()) translate(entry);
    this.tracked.clear();
  }
}
