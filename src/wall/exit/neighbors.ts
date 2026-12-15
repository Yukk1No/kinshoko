// Peel 邻居呼应（#181）：揭离期向贴纸方向轻拉 `6px * k`（按 `1 / |d|` 衰减），
// `0.62s` 脱离瞬间弹性回弹 `exp(-7 * dt) * cos(26 * dt)`；仅改 `transform`，结束彻底清零。
import { peelScale } from "./geometry";
import { NEIGHBOR_PULL_PX, PEEL_RELEASE_MS, PEEL_TOTAL_MS, type NeighborCandidate } from "./types";

type NeighborInfluence = {
  peelId: string;
  startedAt: number;
  /** 最大拉扯位移向量（CSS px，指向贴纸中心，已含 `6px * k / |d|`）。 */
  pullX: number;
  pullY: number;
};

type TrackedNeighbor = {
  id: string;
  el: HTMLElement;
  prevLeft: string;
  prevTop: string;
  /** 在首个动画帧校验该卡是否确实未重排（布局位置不变且无 FLIP 动画）。 */
  verified: boolean;
  influences: NeighborInfluence[];
};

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

  get size(): number {
    return this.tracked.size;
  }

  /** 为一组新启动的 Peel 贴纸登记受其拉扯的候选相邻卡片。 */
  addBatch(
    peels: readonly { id: string; x: number; y: number; width: number; height: number; startedAt: number }[],
    candidates: readonly NeighborCandidate[],
  ): void {
    if (!peels.length || !candidates.length) return;
    for (const peel of peels) {
      const k = peelScale(peel.width, peel.height);
      const px = peel.x + peel.width / 2;
      const py = peel.y + peel.height / 2;
      // 约一个相邻格子中心距作为 `|d| = 1` 基准；超过 3.5 倍距离不产生可感知拉扯。
      const unit = Math.max(120, Math.hypot(peel.width, peel.height) * 0.65);
      const maxDist = unit * 3.5;

      for (const c of candidates) {
        const vx = px - c.cx;
        const vy = py - c.cy;
        const dist = Math.hypot(vx, vy);
        if (dist < 1 || dist > maxDist) continue;
        const dNorm = Math.max(1, dist / unit);
        const mag = (NEIGHBOR_PULL_PX * k) / dNorm;
        if (mag < 0.25) continue;

        let entry = this.tracked.get(c.id);
        if (!entry) {
          entry = {
            id: c.id,
            el: c.el,
            prevLeft: c.prevLeft,
            prevTop: c.prevTop,
            verified: false,
            influences: [],
          };
          this.tracked.set(c.id, entry);
        }
        entry.influences.push({
          peelId: peel.id,
          startedAt: peel.startedAt,
          pullX: (vx / dist) * mag,
          pullY: (vy / dist) * mag,
        });
      }
    }
  }

  /** 逐帧更新所有未重排邻居的 `transform`；若卡片发生重排、卸载或动效结束，立即清零移除。 */
  step(now: number): boolean {
    for (const [id, entry] of this.tracked) {
      if (!entry.el.isConnected) {
        this.tracked.delete(id);
        continue;
      }
      // 仅对未重排的卡片施加拉扯：若布局坐标变了或正运行 FLIP 动画，立即跳过并不触碰其 transform。
      const moved = entry.el.style.left !== entry.prevLeft || entry.el.style.top !== entry.prevTop;
      const hasFlip =
        typeof entry.el.getAnimations === "function" &&
        entry.el.getAnimations().some((anim) => anim.playState === "running" || anim.pending);
      if (moved || hasFlip) {
        if (entry.verified) entry.el.style.transform = "";
        this.tracked.delete(id);
        continue;
      }
      entry.verified = true;

      let tx = 0;
      let ty = 0;
      let alive = 0;
      for (const inf of entry.influences) {
        const elapsed = now - inf.startedAt;
        if (elapsed >= PEEL_TOTAL_MS) continue;
        alive++;
        const env = neighborEnvelope(elapsed);
        tx += inf.pullX * env;
        ty += inf.pullY * env;
      }

      if (alive === 0) {
        entry.el.style.transform = "";
        this.tracked.delete(id);
      } else {
        // 多张并发 Peel 叠加时柔和封顶，避免拉扯过度。
        const len = Math.hypot(tx, ty);
        const cap = NEIGHBOR_PULL_PX * 1.8;
        if (len > cap) {
          tx = (tx / len) * cap;
          ty = (ty / len) * cap;
        }
        entry.el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`;
      }
    }
    return this.tracked.size > 0;
  }

  /** 取消与指定 Peel id 关联的影响；无剩余影响的邻居立即清零 `transform`。 */
  cancelPeels(peelIds: ReadonlySet<string>): void {
    for (const [id, entry] of this.tracked) {
      entry.influences = entry.influences.filter((inf) => !peelIds.has(inf.peelId));
      if (!entry.influences.length) {
        if (entry.el.isConnected && entry.verified) entry.el.style.transform = "";
        this.tracked.delete(id);
      }
    }
  }

  /** 立即清零全部邻居 `transform` 并释放引用。 */
  clear(): void {
    for (const entry of this.tracked.values()) {
      if (entry.el.isConnected && entry.verified) {
        entry.el.style.transform = "";
      }
    }
    this.tracked.clear();
  }
}
